#include "Modules.h"

#include "Controller.h"
#include "Log.h"
#include "Presets.h"
#include "js/Bindings.h"
#include "js/RustMethods.h"
#include "modules/history/HistoryBindings.h"

#include <algorithm>
#include <cmath>
#include <list>
#include <map>

namespace soundor::vst3::modules
{
    namespace bind = js::bind;
    namespace hist = soundor::history;
    using bind::ContextState;

    namespace
    {
        jsi::Value freeze(ContextState& ctx, jsi::Value value)
        {
            if (! value.isObject())
                return value;
            auto object = value.getObject(ctx.rt);
            auto names = object.getPropertyNames(ctx.rt);
            for (std::size_t i = 0; i < names.size(ctx.rt); ++i)
            {
                auto child = object.getProperty(ctx.rt, names.getValueAtIndex(ctx.rt, i).getString(ctx.rt));
                if (child.isObject())
                    static_cast<void>(freeze(ctx, std::move(child)));
            }
            auto constructor = ctx.rt.global().getPropertyAsObject(ctx.rt, "Object");
            return constructor.getPropertyAsFunction(ctx.rt, "freeze").call(ctx.rt, object);
        }

        // Sets a property whose name is data. ObjectBuilder is for names that
        // outlive the context: it caches them by address.
        void setNamed(ContextState& ctx, jsi::Object& object, const std::string& name, const jsi::Value& value)
        {
            object.setProperty(ctx.rt, jsi::PropNameID::forUtf8(ctx.rt, name), value);
        }

        // JSON data as a deep-frozen JavaScript value.
        jsi::Value frozenJson(ContextState& ctx, const json::Value& value)
        {
            if (value.isNull())
                return jsi::Value::null();
            if (value.isBoolean())
                return { value.asBoolean() };
            if (value.isNumber())
                return { value.asNumber() };
            if (value.isString())
                return bind::write(ctx, value.asString());
            if (value.isArray())
            {
                const auto& items = value.asArray();
                jsi::Array array(ctx.rt, items.size());
                for (std::size_t i = 0; i < items.size(); ++i)
                    array.setValueAtIndex(ctx.rt, i, frozenJson(ctx, items[i]));
                return freeze(ctx, std::move(array));
            }
            jsi::Object object(ctx.rt);
            for (const auto& [name, item] : value.asObject())
                setNamed(ctx, object, name, frozenJson(ctx, item));
            return freeze(ctx, std::move(object));
        }

        // Strings without NUL or lone surrogates, and resource limits, as the
        // generated bindings check them before converting. `budget` counts the
        // values: each takes a byte or more of what can be saved.
        void validateInput(ContextState& ctx, const jsi::Value& value, std::size_t depth, std::size_t& budget)
        {
            if (depth > 64 || budget == 0)
                bind::throwRangeError(ctx, "state value exceeds resource limits");
            --budget;
            if (value.isString())
            {
                const auto text = value.getString(ctx.rt).utf16(ctx.rt);
                for (std::size_t i = 0; i < text.size(); ++i)
                {
                    const auto c = text[i];
                    if (c == 0 || (c >= 0xdc00 && c <= 0xdfff))
                        bind::throwTypeError(ctx, "invalid Unicode state string");
                    if (c >= 0xd800 && c <= 0xdbff)
                    {
                        ++i;
                        if (i >= text.size() || text[i] < 0xdc00 || text[i] > 0xdfff)
                            bind::throwTypeError(ctx, "invalid Unicode state string");
                    }
                }
            }
            else if (value.isObject())
            {
                const auto object = value.getObject(ctx.rt);
                if (object.isArray(ctx.rt) && object.getArray(ctx.rt).size(ctx.rt) > maxCollectionLength)
                    bind::throwRangeError(ctx, "state array exceeds resource limits");
                const auto names = object.getPropertyNames(ctx.rt);
                if (names.size(ctx.rt) > maxCollectionLength)
                    bind::throwRangeError(ctx, "state object exceeds resource limits");
                for (std::size_t i = 0; i < names.size(ctx.rt); ++i)
                    validateInput(ctx, object.getProperty(ctx.rt, names.getValueAtIndex(ctx.rt, i).getString(ctx.rt)),
                                  depth + 1, budget);
            }
        }

        // ── soundor:state ────────────────────────────────────────────────────

        const char stateKey = 0;

        struct StateListener
        {
            std::string field; // "" for onRestored
            bool active = true;
        };

        struct StateBinding
        {
            explicit StateBinding(Controller& owner) : controller(owner), session(owner.store().connect()) {}
            ~StateBinding() { controller.store().disconnect(session); }
            StateBinding(const StateBinding&) = delete;
            StateBinding& operator=(const StateBinding&) = delete;
            StateBinding(StateBinding&&) = delete;
            StateBinding& operator=(StateBinding&&) = delete;

            Controller& controller;
            StateStore::Session session;
            std::list<StateListener> listeners;
            std::map<std::string, std::string> cached; // field → JSON of the retained value
            std::map<std::string, char> cacheKeys;     // field → key of the retained value
            std::uint64_t report = 0;                  // the restore whose report is retained
            char reportKey = 0;
        };

        StateBinding& stateBinding(ContextState& ctx)
        {
            return *bind::contextData<StateBinding>(ctx, &stateKey);
        }

        json::Value toJson(ContextState& ctx, const StateSchema& schema, const json::Value& type,
                           const jsi::Value& value, const bind::Path& path);

        // Calls `each(name, value)` for an object's properties.
        template <typename Each>
        void eachProperty(ContextState& ctx, const jsi::Object& object, Each each)
        {
            const auto names = object.getPropertyNames(ctx.rt);
            for (std::size_t i = 0; i < names.size(ctx.rt); ++i)
            {
                const auto name = names.getValueAtIndex(ctx.rt, i).getString(ctx.rt);
                each(name.utf8(ctx.rt), object.getProperty(ctx.rt, name));
            }
        }

        // A `preset` value's members but its state: objects, strings,
        // numbers, booleans and null. StateSchema says what may be where.
        json::Value plainJson(ContextState& ctx, const jsi::Value& value, const bind::Path& path)
        {
            if (value.isNull())
                return json::Value::null();
            if (value.isBool())
                return json::Value::boolean(value.getBool());
            if (value.isNumber() && std::isfinite(value.getNumber()))
                return json::Value::number(value.getNumber());
            if (value.isString())
                return json::Value::string(value.getString(ctx.rt).utf8(ctx.rt));
            const auto object = bind::expectObject(ctx, value, path);
            auto out = json::Value::object();
            eachProperty(ctx, object, [&](const std::string& name, const jsi::Value& member)
                         { out.set(name, plainJson(ctx, member, path.field(name.c_str()))); });
            return out;
        }

        json::Value presetToJson(ContextState& ctx, const StateSchema& schema, const jsi::Value& value,
                                 const bind::Path& path)
        {
            const auto object = bind::expectObject(ctx, value, path);
            auto out = json::Value::object();
            eachProperty(ctx, object,
                         [&](const std::string& name, const jsi::Value& member)
                         {
                             const auto at = path.field(name.c_str());
                             if (name != "state")
                                 return out.set(name, plainJson(ctx, member, at));
                             auto state = json::Value::object();
                             eachProperty(ctx, bind::expectObject(ctx, member, at),
                                          [&](const std::string& field, const jsi::Value& fieldValue)
                                          {
                                              const auto where = at.field(field.c_str());
                                              const auto index = schema.indexOf(field);
                                              if (! index)
                                                  bind::throwTypeError(ctx, where.toString()
                                                                                + ": not a state field presets carry");
                                              state.set(field, toJson(ctx, schema, schema.field(*index).type,
                                                                      fieldValue, where));
                                          });
                             out.set(name, std::move(state));
                         });
            return out;
        }

        // A JavaScript value of a state type as JSON (checked by StateSchema after).
        json::Value toJson(ContextState& ctx, const StateSchema& schema, const json::Value& type,
                           const jsi::Value& value, const bind::Path& path)
        {
            const auto kind = type.stringOr("kind");
            if (kind == "nullable")
                return value.isNull() ? json::Value::null() : toJson(ctx, schema, type.at("inner"), value, path);
            if (kind == "array")
            {
                const auto array = bind::expectArray(ctx, value, path);
                const auto length = array.size(ctx.rt);
                std::vector<json::Value> out;
                out.reserve(length);
                for (std::size_t i = 0; i < length; ++i)
                    out.push_back(
                        toJson(ctx, schema, type.at("element"), array.getValueAtIndex(ctx.rt, i), path.element(i)));
                return json::Value::array(std::move(out));
            }
            if (kind == "declared")
            {
                const auto* declaration = schema.declaredType(type.at("name").asString());
                if (declaration == nullptr)
                    bind::throwTypeError(ctx, path.toString() + ": unknown type");
                if (declaration->stringOr("kind") == "enum")
                {
                    std::vector<std::string_view> values;
                    for (const auto& option : declaration->at("values").asArray())
                        values.emplace_back(option.asString());
                    std::size_t index = 0;
                    bind::readEnum(ctx, value, path, values, index);
                    return json::Value::string(std::string(values[index]));
                }
                const auto object = bind::expectObject(ctx, value, path);
                const auto& fields = declaration->at("fields").asArray();
                if (object.getPropertyNames(ctx.rt).size(ctx.rt) != fields.size())
                    bind::throwTypeError(ctx, path.toString() + ": unexpected struct fields");
                std::vector<json::Value::Member> out;
                for (const auto& field : fields)
                {
                    const auto& name = field.at("name").asString();
                    out.emplace_back(name, toJson(ctx, schema, field.at("type"),
                                                  bind::property(ctx, object, name.c_str()), path.field(name.c_str())));
                }
                return json::Value::object(std::move(out));
            }
            if (kind == "preset")
                return presetToJson(ctx, schema, value, path);
            const auto& name = type.at("name").asString();
            if (name == "boolean")
            {
                bool out = false;
                bind::read(ctx, value, path, out);
                return json::Value::boolean(out);
            }
            if (name == "string")
            {
                std::string out;
                bind::read(ctx, value, path, out);
                return json::Value::string(std::move(out));
            }
            if (name == "int64")
            {
                std::int64_t out = 0;
                bind::read(ctx, value, path, out);
                return json::Value::string(std::to_string(out));
            }
            if (name == "uint64")
            {
                std::uint64_t out = 0;
                bind::read(ctx, value, path, out);
                return json::Value::string(std::to_string(out));
            }
            const auto readNumber = [&](auto out)
            {
                bind::read(ctx, value, path, out);
                return json::Value::number(static_cast<double>(out));
            };
            if (name == "float32")
                return readNumber(float {});
            if (name == "int8")
                return readNumber(std::int8_t {});
            if (name == "uint8")
                return readNumber(std::uint8_t {});
            if (name == "int16")
                return readNumber(std::int16_t {});
            if (name == "uint16")
                return readNumber(std::uint16_t {});
            if (name == "int32")
                return readNumber(std::int32_t {});
            if (name == "uint32")
                return readNumber(std::uint32_t {});
            double out = 0;
            bind::readFloat64(ctx, value, path, out);
            return json::Value::number(out);
        }

        jsi::Value presetFromJson(ContextState& ctx, const StateSchema& schema, const json::Value& value);

        // Canonical JSON of a state type as a JavaScript value.
        jsi::Value fromJson(ContextState& ctx, const StateSchema& schema, const json::Value& type,
                            const json::Value& value)
        {
            const auto kind = type.stringOr("kind");
            if (kind == "nullable")
                return value.isNull() ? jsi::Value::null() : fromJson(ctx, schema, type.at("inner"), value);
            if (kind == "array")
            {
                const auto& items = value.asArray();
                jsi::Array array(ctx.rt, items.size());
                for (std::size_t i = 0; i < items.size(); ++i)
                    array.setValueAtIndex(ctx.rt, i, fromJson(ctx, schema, type.at("element"), items[i]));
                return array;
            }
            if (kind == "declared")
            {
                const auto* declaration = schema.declaredType(type.at("name").asString());
                if (declaration != nullptr && declaration->stringOr("kind") == "struct")
                {
                    bind::ObjectBuilder object(ctx);
                    for (const auto& field : declaration->at("fields").asArray())
                    {
                        const auto& name = field.at("name").asString();
                        object.set(name.c_str(), fromJson(ctx, schema, field.at("type"), value.at(name)));
                    }
                    return object.release();
                }
                return bind::write(ctx, value.asString());
            }
            if (kind == "preset")
                return presetFromJson(ctx, schema, value);
            const auto& name = type.at("name").asString();
            if (name == "boolean")
                return { value.asBoolean() };
            if (name == "string")
                return bind::write(ctx, value.asString());
            if (name == "int64")
            {
                const auto integer = json::Value::numberText(value.asString()).asInt64();
                if (! integer)
                    throw std::invalid_argument("invalid int64 state");
                return bind::write(ctx, *integer);
            }
            if (name == "uint64")
            {
                const auto integer = json::Value::numberText(value.asString()).asUint64();
                if (! integer)
                    throw std::invalid_argument("invalid uint64 state");
                return bind::write(ctx, *integer);
            }
            return { value.asNumber() };
        }

        // A canonical `preset` value: its state's values by their types.
        jsi::Value presetFromJson(ContextState& ctx, const StateSchema& schema, const json::Value& value)
        {
            jsi::Object object(ctx.rt);
            for (const auto& [name, member] : value.asObject())
            {
                if (name != "state")
                {
                    setNamed(ctx, object, name, frozenJson(ctx, member));
                    continue;
                }
                jsi::Object state(ctx.rt);
                for (const auto& [field, json] : member.asObject())
                    if (const auto index = schema.indexOf(field))
                        setNamed(ctx, state, field, fromJson(ctx, schema, schema.field(*index).type, json));
                setNamed(ctx, object, name, jsi::Value(ctx.rt, state));
            }
            return object;
        }

        jsi::Value stateValue(ContextState& ctx, std::size_t field, const std::string& json)
        {
            auto& view = stateBinding(ctx);
            const auto& schema = view.controller.schema();
            const auto& name = schema.field(field).name;
            auto& key = view.cacheKeys[name];
            const auto cached = view.cached.find(name);
            if (cached == view.cached.end() || cached->second != json || bind::retainedValue(ctx, &key) == nullptr)
            {
                auto value = fromJson(ctx, schema, schema.field(field).type, parseStateJson(json));
                bind::retainValue(ctx, &key, freeze(ctx, std::move(value)));
                view.cached[name] = json;
            }
            return { ctx.rt, *bind::retainedValue(ctx, &key) };
        }

        // A restore's report (RestoreReport's JSON) as a frozen object, the
        // same one for every caller until the next restore.
        jsi::Value restoreReport(ContextState& ctx, std::uint64_t restore, const std::string& text)
        {
            auto& view = stateBinding(ctx);
            if (view.report != restore || bind::retainedValue(ctx, &view.reportKey) == nullptr)
            {
                bind::retainValue(ctx, &view.reportKey, frozenJson(ctx, parseStateJson(text)));
                view.report = restore;
            }
            return { ctx.rt, *bind::retainedValue(ctx, &view.reportKey) };
        }

        jsi::Value subscribeState(ContextState& ctx, std::string field, const jsi::Value* args, std::size_t count)
        {
            if (count != 1 || ! bind::isFunction(ctx, args[0]))
                bind::throwTypeError(ctx, "subscribe expects a function");
            auto& entry = stateBinding(ctx).listeners.emplace_back(StateListener { std::move(field), true });
            bind::retainValue(ctx, &entry, jsi::Value(ctx.rt, args[0]));
            return bind::closure(
                ctx, "unsubscribe", 0,
                [entry = &entry](ContextState& context, const jsi::Value&, const jsi::Value*, std::size_t)
                {
                    entry->active = false;
                    bind::retainValue(context, entry, jsi::Value::undefined());
                    return jsi::Value::undefined();
                });
        }

        jsi::Value stateField(ContextState& ctx, std::size_t field)
        {
            const auto& name = stateBinding(ctx).controller.schema().field(field).name;
            bind::ObjectBuilder object(ctx);
            object.set("get", bind::closure(ctx, "get", 0,
                                            [field](ContextState& c, const jsi::Value&, const jsi::Value*, std::size_t)
                                            {
                                                return bind::invoke(
                                                    c, "state.get",
                                                    [&]
                                                    {
                                                        auto& view = stateBinding(c);
                                                        const auto& n = view.controller.schema().field(field).name;
                                                        return stateValue(c, field, view.controller.store().get(n));
                                                    });
                                            }));
            object.set(
                "set",
                bind::closure(
                    ctx, "set", 1,
                    [field](ContextState& c, const jsi::Value&, const jsi::Value* args, std::size_t count)
                    {
                        return bind::invoke(
                            c, "state.set",
                            [&]
                            {
                                auto& view = stateBinding(c);
                                auto& store = view.controller.store();
                                return hist::invoke(
                                    c, store.historyManager(),
                                    [&]() -> jsi::Value
                                    {
                                        const auto& schema = view.controller.schema();
                                        const auto& n = schema.field(field).name;
                                        if (count < 1 || count > 2)
                                            bind::throwTypeError(c, "set expects a value and optional History options");
                                        const auto options = hist::readOptions(c, args, count, 1);
                                        auto resolved = jsi::Value(c.rt, args[0]);
                                        if (bind::isFunction(c, resolved))
                                        {
                                            auto current = stateValue(c, field, store.get(n));
                                            resolved = resolved.getObject(c.rt).getFunction(c.rt).call(c.rt, current);
                                        }
                                        if (resolved.isObject()
                                            && bind::isFunction(c, resolved.getObject(c.rt).getProperty(c.rt, "then")))
                                            bind::throwTypeError(
                                                c, "Setters require synchronous values, not promises or thenables");
                                        std::size_t budget = maxSnapshotBytes;
                                        validateInput(c, resolved, 0, budget);
                                        const std::string where = "state." + n;
                                        const bind::Path path { where.c_str() };
                                        const auto json = toJson(c, schema, schema.field(field).type, resolved, path);
                                        std::string canonical;
                                        try
                                        {
                                            canonical = schema.canonical(field, json);
                                        }
                                        catch (const std::invalid_argument& error)
                                        {
                                            bind::throwTypeError(c, error.what());
                                        }
                                        store.set(n, std::move(canonical), options);
                                        return jsi::Value::undefined();
                                    });
                            });
                    }));
            object.set("beginGesture",
                       bind::closure(
                           ctx, "beginGesture", 0,
                           [field](ContextState& c, const jsi::Value&, const jsi::Value* args, std::size_t count)
                           {
                               return bind::invoke(
                                   c, "state.beginGesture",
                                   [&]
                                   {
                                       auto& view = stateBinding(c);
                                       auto& store = view.controller.store();
                                       return hist::invoke(
                                           c, store.historyManager(),
                                           [&]() -> jsi::Value
                                           {
                                               if (count > 1)
                                                   bind::throwTypeError(
                                                       c, "beginGesture expects optional History options");
                                               store.beginGesture(view.controller.schema().field(field).name,
                                                                  view.session, hist::readOptions(c, args, count, 0));
                                               return jsi::Value::undefined();
                                           });
                                   });
                           }));
            object.set("endGesture",
                       bind::closure(ctx, "endGesture", 0,
                                     [field](ContextState& c, const jsi::Value&, const jsi::Value*, std::size_t count)
                                     {
                                         return bind::invoke(
                                             c, "state.endGesture",
                                             [&]
                                             {
                                                 auto& view = stateBinding(c);
                                                 auto& store = view.controller.store();
                                                 return hist::invoke(
                                                     c, store.historyManager(),
                                                     [&]() -> jsi::Value
                                                     {
                                                         bind::expectArgumentCount(c, "endGesture", count, 0);
                                                         store.endGesture(view.controller.schema().field(field).name,
                                                                          view.session);
                                                         return jsi::Value::undefined();
                                                     });
                                             });
                                     }));
            object.set(
                "subscribe",
                bind::closure(ctx, "subscribe", 1,
                              [name](ContextState& c, const jsi::Value&, const jsi::Value* args, std::size_t count) {
                                  return bind::invoke(c, "state.subscribe",
                                                      [&] { return subscribeState(c, name, args, count); });
                              }));
            return freeze(ctx, object.release());
        }

        // ── soundor:presets ──────────────────────────────────────────────────

        const char presetsKey = 0;

        struct PresetListener
        {
            bool active = true;
        };

        struct PresetsBinding
        {
            PresetsBinding(Presets& value, const StateSchema& stateSchema)
                : service(value),
                  schema(stateSchema),
                  delivered(value.snapshot()),
                  deliveredList(value.listRevision()),
                  deliveredAudition(value.auditionRevision())
            {
            }
            // The editor closed, or reloaded its UI: what it started ends.
            ~PresetsBinding()
            {
                try
                {
                    service.endAuditionOf(this);
                }
                catch (...) // NOLINT(bugprone-empty-catch): nobody is left to tell.
                {
                }
            }
            PresetsBinding(const PresetsBinding&) = delete;
            PresetsBinding& operator=(const PresetsBinding&) = delete;
            PresetsBinding(PresetsBinding&&) = delete;
            PresetsBinding& operator=(PresetsBinding&&) = delete;
            Presets& service;
            const StateSchema& schema;
            Presets::Selection delivered;
            std::uint64_t deliveredList;
            std::optional<Presets::Selection> cached;
            std::uint64_t cachedList = 0;
            std::uint64_t deliveredAudition;
            std::uint64_t cachedAudition = 0;
            std::list<PresetListener> listeners;
            std::list<PresetListener> auditionListeners;
            char snapshotKey = 0;
            char listKey = 0;
            char auditionKey = 0;
        };

        PresetsBinding& presetsBinding(ContextState& ctx)
        {
            return *bind::contextData<PresetsBinding>(ctx, &presetsKey);
        }

        jsi::Value presetList(ContextState& ctx)
        {
            auto& view = presetsBinding(ctx);
            view.service.refreshIfDue();
            const auto revision = view.service.listRevision();
            if (bind::retainedValue(ctx, &view.listKey) == nullptr || revision != view.cachedList)
            {
                bind::retainValue(ctx, &view.listKey, frozenJson(ctx, view.service.list()));
                view.cachedList = revision;
            }
            return { ctx.rt, *bind::retainedValue(ctx, &view.listKey) };
        }

        jsi::Value presetSnapshot(ContextState& ctx)
        {
            auto& view = presetsBinding(ctx);
            const auto next = view.service.snapshot();
            if (! view.cached || *view.cached != next)
            {
                bind::ObjectBuilder object(ctx);
                if (next.selected)
                {
                    bind::ObjectBuilder ref(ctx);
                    ref.set("source", bind::write(ctx, next.selected->source));
                    ref.set("id", bind::write(ctx, next.selected->id));
                    object.set("selected", freeze(ctx, ref.release()));
                    object.set("name", bind::write(ctx, next.name));
                }
                else
                {
                    object.set("selected", jsi::Value::null());
                    object.set("name", jsi::Value::null());
                }
                object.set("modified", jsi::Value(next.modified));
                object.set("missing", jsi::Value(next.missing));
                bind::retainValue(ctx, &view.snapshotKey, freeze(ctx, object.release()));
                view.cached = next;
            }
            return { ctx.rt, *bind::retainedValue(ctx, &view.snapshotKey) };
        }

        // `work`'s result as a settled promise: resolved with its value, or
        // rejected with a TypeError (std::invalid_argument) or an Error.
        template <typename Work>
        jsi::Value settled(ContextState& ctx, Work&& work)
        {
            auto promise = ctx.rt.global().getPropertyAsObject(ctx.rt, "Promise");
            const auto reject = [&](const char* type, const std::string& message)
            {
                auto error = ctx.rt.global()
                                 .getPropertyAsFunction(ctx.rt, type)
                                 .callAsConstructor(ctx.rt, bind::write(ctx, message));
                return promise.getPropertyAsFunction(ctx.rt, "reject").callWithThis(ctx.rt, promise, error);
            };
            try
            {
                jsi::Value value = work();
                return promise.getPropertyAsFunction(ctx.rt, "resolve").callWithThis(ctx.rt, promise, value);
            }
            catch (const jsi::JSError& error)
            {
                return promise.getPropertyAsFunction(ctx.rt, "reject")
                    .callWithThis(ctx.rt, promise, jsi::Value(ctx.rt, error.value()));
            }
            catch (const std::invalid_argument& error)
            {
                return reject("TypeError", error.what());
            }
            catch (const std::exception& error)
            {
                return reject("Error", error.what());
            }
        }

        jsi::Value refValue(ContextState& ctx, const PresetRef& ref)
        {
            bind::ObjectBuilder object(ctx);
            object.set("source", bind::write(ctx, ref.source));
            object.set("id", bind::write(ctx, ref.id));
            return freeze(ctx, object.release());
        }

        std::string stringArgument(ContextState& ctx, const jsi::Value& value, const char* message)
        {
            if (! value.isString())
                throw std::invalid_argument(message);
            return value.getString(ctx.rt).utf8(ctx.rt);
        }

        // An optional `{ name?, metadata? }` argument: metadata as JSON text.
        std::pair<std::optional<std::string>, std::optional<std::string>>
        detailsArgument(ContextState& ctx, const jsi::Value* args, std::size_t count, std::size_t index)
        {
            if (index >= count || args[index].isUndefined())
                return {};
            const auto& value = args[index];
            if (! value.isObject())
                throw std::invalid_argument("expected preset details: { name?, metadata? }");
            const auto object = value.getObject(ctx.rt);
            std::pair<std::optional<std::string>, std::optional<std::string>> out;
            const auto name = object.getProperty(ctx.rt, "name");
            if (! name.isUndefined())
                out.first = stringArgument(ctx, name, "A preset name is a nonempty string");
            const auto metadata = object.getProperty(ctx.rt, "metadata");
            if (! metadata.isUndefined())
            {
                auto json = ctx.rt.global().getPropertyAsObject(ctx.rt, "JSON");
                const auto text = json.getPropertyAsFunction(ctx.rt, "stringify").callWithThis(ctx.rt, json, metadata);
                out.second = text.isString() ? text.getString(ctx.rt).utf8(ctx.rt) : std::string("null");
            }
            return out;
        }

        // A preset ref argument: { source: 'factory' | 'user', id }.
        PresetRef presetRefArgument(ContextState& ctx, const jsi::Value& value)
        {
            const auto fail = [&]
            { bind::throwTypeError(ctx, "expected a preset ref: { source: 'factory' | 'user', id }"); };
            if (! value.isObject())
                fail();
            const auto object = value.getObject(ctx.rt);
            const auto source = object.getProperty(ctx.rt, "source");
            const auto id = object.getProperty(ctx.rt, "id");
            if (! source.isString() || ! id.isString())
                fail();
            PresetRef ref { source.getString(ctx.rt).utf8(ctx.rt), id.getString(ctx.rt).utf8(ctx.rt) };
            if ((ref.source != "factory" && ref.source != "user") || ref.id.empty())
                fail();
            return ref;
        }

        jsi::Value presetAudition(ContextState& ctx)
        {
            auto& view = presetsBinding(ctx);
            const auto& audition = view.service.audition();
            if (! audition)
                return jsi::Value::null();
            const auto revision = view.service.auditionRevision();
            if (bind::retainedValue(ctx, &view.auditionKey) == nullptr || revision != view.cachedAudition)
            {
                bind::ObjectBuilder object(ctx);
                object.set("ref", audition->ref ? refValue(ctx, *audition->ref) : jsi::Value::null());
                object.set("name", audition->name ? bind::write(ctx, *audition->name) : jsi::Value::null());
                object.set("value", freeze(ctx, presetFromJson(ctx, view.schema, audition->value)));
                bind::retainValue(ctx, &view.auditionKey, freeze(ctx, object.release()));
                view.cachedAudition = revision;
            }
            return { ctx.rt, *bind::retainedValue(ctx, &view.auditionKey) };
        }

        // audition.start()'s options: { name? }.
        std::optional<std::string> auditionName(ContextState& ctx, const jsi::Value* args, std::size_t count)
        {
            if (count < 2 || args[1].isUndefined())
                return std::nullopt;
            const auto fail = [&] { bind::throwTypeError(ctx, "expected audition options: { name?: string }"); };
            if (! args[1].isObject())
                fail();
            const auto options = args[1].getObject(ctx.rt);
            const auto names = options.getPropertyNames(ctx.rt);
            for (std::size_t i = 0; i < names.size(ctx.rt); ++i)
                if (names.getValueAtIndex(ctx.rt, i).getString(ctx.rt).utf8(ctx.rt) != "name")
                    fail();
            const auto name = options.getProperty(ctx.rt, "name");
            if (name.isUndefined())
                return std::nullopt;
            if (! name.isString())
                fail();
            return name.getString(ctx.rt).utf8(ctx.rt);
        }

        void startAudition(ContextState& ctx, const jsi::Value* args, std::size_t count)
        {
            if (count < 1 || count > 2)
                bind::throwTypeError(ctx, "start expects a preset ref, or a preset value and optional { name }");
            auto& view = presetsBinding(ctx);
            const bool isRef = args[0].isObject() && args[0].getObject(ctx.rt).hasProperty(ctx.rt, "source");
            if (isRef && count > 1 && ! args[1].isUndefined())
                bind::throwTypeError(ctx, "A preset is auditioned under its own name");
            try
            {
                if (isRef)
                {
                    view.service.startAudition(presetRefArgument(ctx, args[0]), &view);
                    return;
                }
                auto name = auditionName(ctx, args, count);
                std::size_t budget = maxSnapshotBytes;
                validateInput(ctx, args[0], 0, budget);
                const auto value = presetToJson(ctx, view.schema, args[0], bind::Path { "preset" });
                view.service.startAudition(value, std::move(name), &view);
            }
            catch (const std::invalid_argument& error)
            {
                bind::throwTypeError(ctx, error.what());
            }
        }

        // subscribe() of `listeners`: a function that unsubscribes.
        jsi::Value subscribePresets(ContextState& ctx, std::list<PresetListener>& listeners, const jsi::Value* args,
                                    std::size_t count)
        {
            if (count != 1 || ! bind::isFunction(ctx, args[0]))
                bind::throwTypeError(ctx, "subscribe expects a function");
            auto& listener = listeners.emplace_back();
            bind::retainValue(ctx, &listener, jsi::Value(ctx.rt, args[0]));
            return bind::closure(
                ctx, "unsubscribe", 0,
                [entry = &listener](ContextState& view, const jsi::Value&, const jsi::Value*, std::size_t)
                {
                    entry->active = false;
                    bind::retainValue(view, entry, jsi::Value::undefined());
                    return jsi::Value::undefined();
                });
        }

        void tellPresetListeners(ContextState& ctx, const std::list<PresetListener>& all, const char* failure)
        {
            std::vector<const PresetListener*> listeners;
            for (const auto& listener : all)
                if (listener.active)
                    listeners.push_back(&listener);
            for (const auto* listener : listeners)
            {
                const auto* value = bind::retainedValue(ctx, listener);
                if (listener->active && value != nullptr && bind::isFunction(ctx, *value))
                {
                    auto callback = value->getObject(ctx.rt).getFunction(ctx.rt);
                    bind::call(ctx, callback, jsi::Value::undefined(), {}, failure);
                }
            }
        }

        // `presets.audition`.
        jsi::Value auditionObject(ContextState& ctx)
        {
            bind::ObjectBuilder api(ctx);
            api.set("start",
                    bind::closure(ctx, "start", 1,
                                  [](ContextState& c, const jsi::Value&, const jsi::Value* args, std::size_t count)
                                  {
                                      return bind::invoke(c, "presets.audition.start",
                                                          [&]() -> jsi::Value
                                                          {
                                                              startAudition(c, args, count);
                                                              return jsi::Value::undefined();
                                                          });
                                  }));
            api.set("stop", bind::closure(ctx, "stop", 0,
                                          [](ContextState& c, const jsi::Value&, const jsi::Value*, std::size_t)
                                          {
                                              return bind::invoke(c, "presets.audition.stop",
                                                                  [&]() -> jsi::Value
                                                                  {
                                                                      presetsBinding(c).service.endAudition();
                                                                      return jsi::Value::undefined();
                                                                  });
                                          }));
            api.set("get", bind::closure(
                               ctx, "get", 0, [](ContextState& c, const jsi::Value&, const jsi::Value*, std::size_t)
                               { return bind::invoke(c, "presets.audition.get", [&] { return presetAudition(c); }); }));
            api.set("subscribe",
                    bind::closure(ctx, "subscribe", 1,
                                  [](ContextState& c, const jsi::Value&, const jsi::Value* args, std::size_t count)
                                  {
                                      return bind::invoke(c, "presets.audition.subscribe",
                                                          [&] {
                                                              return subscribePresets(
                                                                  c, presetsBinding(c).auditionListeners, args, count);
                                                          });
                                  }));
            return freeze(ctx, api.release());
        }

        // ── soundor:native ───────────────────────────────────────────────────

        const char controllerKey = 0;
        const char streamsKey = 0;
        const char nativeKey = 0;

        struct NativeBinding
        {
            // The descriptor's names, which outlive the context.
            std::vector<const char*> streams;
            bool methods = false;
            // Streams nothing feeds, when the processor is out of reach.
            std::unique_ptr<Streams> idle;
        };
    } // namespace

    void installState(js::Context& context, Controller& controller)
    {
        bind::setContextData(context, &stateKey, std::make_shared<StateBinding>(controller));
        js::registerNativeModule(
            context, "soundor:state",
            { [](ContextState& ctx, jsi::Object& exports)
              {
                  auto& view = stateBinding(ctx);
                  bind::ObjectBuilder fields(ctx);
                  const auto& schema = view.controller.schema();
                  for (std::size_t i = 0; i < schema.size(); ++i)
                      fields.set(schema.field(i).name.c_str(), stateField(ctx, i));
                  fields.set(
                      "onRestored",
                      bind::closure(ctx, "onRestored", 1,
                                    [](ContextState& c, const jsi::Value&, const jsi::Value* args, std::size_t count) {
                                        return bind::invoke(c, "state.onRestored",
                                                            [&] { return subscribeState(c, "", args, count); });
                                    }));
                  fields.set("lastRestore",
                             bind::closure(ctx, "lastRestore", 0,
                                           [](ContextState& c, const jsi::Value&, const jsi::Value*, std::size_t)
                                           {
                                               return bind::invoke(
                                                   c, "state.lastRestore",
                                                   [&]() -> jsi::Value
                                                   {
                                                       const auto [restore, report] =
                                                           stateBinding(c).controller.store().lastRestore();
                                                       if (restore == 0)
                                                           return jsi::Value::null();
                                                       return restoreReport(c, restore, report);
                                                   });
                                           }));
                  bind::setProperty(ctx, exports, "state", freeze(ctx, fields.release()));
              },
              {},
              {} });
    }

    void dispatchState(js::Context& context)
    {
        auto& ctx = js::stateOf(context);
        auto* view = bind::contextData<StateBinding>(ctx, &stateKey);
        if (view == nullptr || ctx.halted())
            return;
        const auto& schema = view->controller.schema();
        for (const auto& event : view->controller.store().drain(view->session))
        {
            const auto field = event.restored ? std::string() : event.field;
            std::vector<const StateListener*> entries;
            for (const auto& entry : view->listeners)
                if (entry.active && entry.field == field)
                    entries.push_back(&entry);
            // Nobody listens to the field: its value is not converted.
            if (entries.empty())
                continue;
            jsi::Value value = jsi::Value::undefined();
            if (event.restored)
                value = restoreReport(ctx, event.restore, event.value);
            else if (const auto index = schema.indexOf(field))
                value = stateValue(ctx, *index, event.value);
            for (const auto* entry : entries)
            {
                const auto* retained = bind::retainedValue(ctx, entry);
                if (! entry->active || retained == nullptr || ! bind::isFunction(ctx, *retained))
                    continue;
                auto function = retained->getObject(ctx.rt).getFunction(ctx.rt);
                const jsi::Value args[] = { jsi::Value(ctx.rt, value) };
                bind::call(ctx, function, jsi::Value::undefined(), std::span<const jsi::Value>(args),
                           "state subscriber failed");
            }
        }
    }

    void installPresets(js::Context& context, Presets& presets, const StateSchema& schema)
    {
        bind::setContextData(context, &presetsKey, std::make_shared<PresetsBinding>(presets, schema));
        js::registerNativeModule(
            context, "soundor:presets",
            { [](ContextState& ctx, jsi::Object& exports)
              {
                  bind::ObjectBuilder api(ctx);
                  api.set("list",
                          bind::closure(ctx, "list", 0,
                                        [](ContextState& c, const jsi::Value&, const jsi::Value*, std::size_t count)
                                        {
                                            return bind::invoke(c, "presets.list",
                                                                [&]
                                                                {
                                                                    bind::expectArgumentCount(c, "list", count, 0);
                                                                    return presetList(c);
                                                                });
                                        }));
                  api.set("load",
                          bind::closure(
                              ctx, "load", 1,
                              [](ContextState& c, const jsi::Value&, const jsi::Value* args, std::size_t count)
                              {
                                  return bind::invoke(
                                      c, "presets.load",
                                      [&]
                                      {
                                          auto& view = presetsBinding(c);
                                          return hist::invoke(
                                              c, view.service.historyManager(),
                                              [&]() -> jsi::Value
                                              {
                                                  if (count < 1 || count > 2)
                                                      bind::throwTypeError(c, "load expects a preset ref and optional "
                                                                              "History options");
                                                  const auto ref = presetRefArgument(c, args[0]);
                                                  const auto options = hist::readOptions(c, args, count, 1);
                                                  try
                                                  {
                                                      view.service.load(ref, options);
                                                  }
                                                  catch (const std::invalid_argument& error)
                                                  {
                                                      bind::throwTypeError(c, error.what());
                                                  }
                                                  return jsi::Value::undefined();
                                              });
                                      });
                              }));
                  api.set("capture",
                          bind::closure(ctx, "capture", 0,
                                        [](ContextState& c, const jsi::Value&, const jsi::Value*, std::size_t count)
                                        {
                                            return bind::invoke(
                                                c, "presets.capture",
                                                [&]
                                                {
                                                    bind::expectArgumentCount(c, "capture", count, 0);
                                                    const auto& view = presetsBinding(c);
                                                    return freeze(
                                                        c, presetFromJson(c, view.schema, view.service.capture()));
                                                });
                                        }));
                  api.set("read",
                          bind::closure(
                              ctx, "read", 1,
                              [](ContextState& c, const jsi::Value&, const jsi::Value* args, std::size_t count)
                              {
                                  return bind::invoke(c, "presets.read",
                                                      [&]() -> jsi::Value
                                                      {
                                                          if (count != 1)
                                                              bind::throwTypeError(c, "read expects a preset ref");
                                                          const auto ref = presetRefArgument(c, args[0]);
                                                          const auto& view = presetsBinding(c);
                                                          json::Value value;
                                                          try
                                                          {
                                                              value = view.service.read(ref);
                                                          }
                                                          catch (const std::invalid_argument& error)
                                                          {
                                                              bind::throwTypeError(c, error.what());
                                                          }
                                                          return freeze(c, presetFromJson(c, view.schema, value));
                                                      });
                              }));
                  api.set(
                      "apply",
                      bind::closure(ctx, "apply", 1,
                                    [](ContextState& c, const jsi::Value&, const jsi::Value* args, std::size_t count)
                                    {
                                        return bind::invoke(
                                            c, "presets.apply",
                                            [&]
                                            {
                                                auto& view = presetsBinding(c);
                                                return hist::invoke(
                                                    c, view.service.historyManager(),
                                                    [&]() -> jsi::Value
                                                    {
                                                        if (count < 1 || count > 2)
                                                            bind::throwTypeError(c, "apply expects a preset value and "
                                                                                    "optional History options");
                                                        const auto options = hist::readOptions(c, args, count, 1);
                                                        std::size_t budget = maxSnapshotBytes;
                                                        validateInput(c, args[0], 0, budget);
                                                        const auto value = presetToJson(c, view.schema, args[0],
                                                                                        bind::Path { "preset" });
                                                        try
                                                        {
                                                            view.service.apply(value, options);
                                                        }
                                                        catch (const std::invalid_argument& error)
                                                        {
                                                            bind::throwTypeError(c, error.what());
                                                        }
                                                        return jsi::Value::undefined();
                                                    });
                                            });
                                    }));
                  // The user presets' operations, which settle at once: the
                  // folder is written before they return.
                  const auto async = [&](const char* name, std::size_t arity, auto work)
                  {
                      api.set(name, bind::closure(ctx, name, static_cast<unsigned>(arity),
                                                  [work](ContextState& c, const jsi::Value&, const jsi::Value* args,
                                                         std::size_t count) {
                                                      return settled(
                                                          c, [&]() -> jsi::Value
                                                          { return work(c, presetsBinding(c).service, args, count); });
                                                  }));
                  };
                  async("save", 1,
                        [](ContextState& c, Presets& service, const jsi::Value* args, std::size_t count) -> jsi::Value
                        {
                            const auto [name, metadata] = detailsArgument(c, args, count, 0);
                            return refValue(c, service.save(name.value_or(std::string()), metadata));
                        });
                  async("overwrite", 2,
                        [](ContextState& c, Presets& service, const jsi::Value* args, std::size_t count) -> jsi::Value
                        {
                            if (count < 1)
                                throw std::invalid_argument("overwrite expects a preset ref");
                            const auto ref = presetRefArgument(c, args[0]);
                            const auto [name, metadata] = detailsArgument(c, args, count, 1);
                            return refValue(c, service.overwrite(ref, name, metadata));
                        });
                  async("rename", 2,
                        [](ContextState& c, Presets& service, const jsi::Value* args, std::size_t count) -> jsi::Value
                        {
                            if (count < 2)
                                throw std::invalid_argument("rename expects a preset ref and a name");
                            const auto ref = presetRefArgument(c, args[0]);
                            return refValue(
                                c,
                                service.rename(ref, stringArgument(c, args[1], "A preset name is a nonempty string")));
                        });
                  async("delete", 1,
                        [](ContextState& c, Presets& service, const jsi::Value* args, std::size_t count) -> jsi::Value
                        {
                            if (count < 1)
                                throw std::invalid_argument("delete expects a preset ref");
                            service.remove(presetRefArgument(c, args[0]));
                            return jsi::Value::undefined();
                        });
                  async("import", 1,
                        [](ContextState& c, Presets& service, const jsi::Value* args, std::size_t count) -> jsi::Value
                        {
                            if (count < 1)
                                throw std::invalid_argument("import expects a preset file's text");
                            return refValue(
                                c, service.import(stringArgument(c, args[0], "import expects a preset file's text")));
                        });
                  async("reveal", 0,
                        [](ContextState&, Presets& service, const jsi::Value*, std::size_t) -> jsi::Value
                        {
                            service.reveal();
                            return jsi::Value::undefined();
                        });
                  async("refresh", 0,
                        [](ContextState&, Presets& service, const jsi::Value*, std::size_t) -> jsi::Value
                        {
                            service.refresh();
                            return jsi::Value::undefined();
                        });
                  api.set("export",
                          bind::closure(
                              ctx, "export", 1,
                              [](ContextState& c, const jsi::Value&, const jsi::Value* args, std::size_t count)
                              {
                                  return bind::invoke(c, "presets.export",
                                                      [&]() -> jsi::Value
                                                      {
                                                          if (count != 1)
                                                              bind::throwTypeError(c, "export expects a preset ref");
                                                          const auto ref = presetRefArgument(c, args[0]);
                                                          Presets::Exported exported;
                                                          try
                                                          {
                                                              exported = presetsBinding(c).service.exportPreset(ref);
                                                          }
                                                          catch (const std::invalid_argument& error)
                                                          {
                                                              bind::throwTypeError(c, error.what());
                                                          }
                                                          bind::ObjectBuilder object(c);
                                                          object.set("fileName", bind::write(c, exported.fileName));
                                                          object.set("text", bind::write(c, exported.text));
                                                          return freeze(c, object.release());
                                                      });
                              }));
                  api.set("getSnapshot",
                          bind::closure(ctx, "getSnapshot", 0,
                                        [](ContextState& c, const jsi::Value&, const jsi::Value*, std::size_t count)
                                        {
                                            return bind::invoke(c, "presets.getSnapshot",
                                                                [&]
                                                                {
                                                                    bind::expectArgumentCount(c, "getSnapshot", count,
                                                                                              0);
                                                                    return presetSnapshot(c);
                                                                });
                                        }));
                  api.set(
                      "subscribe",
                      bind::closure(ctx, "subscribe", 1,
                                    [](ContextState& c, const jsi::Value&, const jsi::Value* args, std::size_t count)
                                    {
                                        return bind::invoke(
                                            c, "presets.subscribe", [&]
                                            { return subscribePresets(c, presetsBinding(c).listeners, args, count); });
                                    }));
                  api.set("audition", auditionObject(ctx));
                  bind::setProperty(ctx, exports, "presets", freeze(ctx, api.release()));
              },
              {},
              {} });
    }

    void dispatchPresets(js::Context& context)
    {
        auto& ctx = js::stateOf(context);
        auto* view = bind::contextData<PresetsBinding>(ctx, &presetsKey);
        if (view == nullptr || ctx.halted())
            return;
        // What another instance saved, renamed or deleted.
        view->service.refreshIfDue();
        const auto audition = view->service.auditionRevision();
        if (std::exchange(view->deliveredAudition, audition) != audition)
            tellPresetListeners(ctx, view->auditionListeners, "audition subscriber failed");
        if (std::none_of(view->listeners.begin(), view->listeners.end(),
                         [](const PresetListener& listener) { return listener.active; }))
            return;
        auto next = view->service.snapshot();
        const auto list = view->service.listRevision();
        if (next == view->delivered && list == view->deliveredList)
            return;
        view->delivered = std::move(next);
        view->deliveredList = list;
        tellPresetListeners(ctx, view->listeners, "preset subscriber failed");
    }

    void installNative(js::Context& context, Controller& controller)
    {
        const auto& plugin = controller.plugin();
        const auto& rust = controller.rustController();
        const bool methods = rust != nullptr && rust->present() && ! rust->contract().methods.empty();
        if (! methods && plugin.events.empty() && plugin.streams.empty())
            return;
        auto binding = std::make_shared<NativeBinding>();
        binding->methods = methods;
        bind::connectRustEvents(context, rust);
        for (const auto& stream : plugin.streams)
            binding->streams.push_back(stream.name.c_str());
        if (methods)
            bind::setRustController(context, &controllerKey, rust);
        if (! plugin.streams.empty())
        {
            const auto& link = controller.link();
            if (link != nullptr && link->streams != nullptr)
                bind::connectStreams(context, link->streams->cores(), &streamsKey);
            else
            {
                binding->idle = std::make_unique<Streams>(plugin);
                bind::connectStreams(context, binding->idle->cores(), &streamsKey);
            }
        }
        bind::setContextData(context, &nativeKey, binding);
        js::registerNativeModule(context, "soundor:native",
                                 { [](ContextState& ctx, jsi::Object& exports)
                                   {
                                       auto& view = *bind::contextData<NativeBinding>(ctx, &nativeKey);
                                       if (view.methods)
                                           bind::installRustMethods(ctx, exports, &controllerKey);
                                       bind::installRustEvents(ctx, exports);
                                       if (! view.streams.empty())
                                           bind::installStreams(ctx, exports, view.streams, &streamsKey);
                                   },
                                   {},
                                   {} });
    }
} // namespace soundor::vst3::modules
