#include "State.h"

#include "Log.h"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstring>
#include <limits>
#include <stdexcept>

namespace soundor::vst3
{
    namespace
    {
        [[noreturn]] void invalid(std::string_view path, const std::string& what)
        {
            throw std::invalid_argument(std::string(path) + ": " + what);
        }

        struct IntegerRange
        {
            std::string_view name;
            double min;
            double max;
        };

        constexpr IntegerRange integerRanges[] = {
            { "int8", -128.0, 127.0 },
            { "uint8", 0.0, 255.0 },
            { "int16", -32768.0, 32767.0 },
            { "uint16", 0.0, 65535.0 },
            { "int32", -2147483648.0, 2147483647.0 },
            { "uint32", 0.0, 4294967295.0 },
        };

        float toFloat32(double value)
        {
            constexpr double overflow = 3.4028235677973366e38;
            if (value >= overflow || value <= -overflow)
                throw std::invalid_argument("float32 out of range");
            return static_cast<float>(value);
        }

        bool within(StateSchema::Scope scope, const StateField& field)
        {
            return scope == StateSchema::Scope::All || field.lifetime == Lifetime::Persistent;
        }

        // RAII for a flag that is set for a scope.
        class Raised
        {
        public:
            explicit Raised(bool& target) : flag(target) { flag = true; }
            ~Raised() { flag = false; }
            Raised(const Raised&) = delete;
            Raised& operator=(const Raised&) = delete;
            Raised(Raised&&) = delete;
            Raised& operator=(Raised&&) = delete;

        private:
            bool& flag;
        };
    } // namespace

    // ── StateSchema ──────────────────────────────────────────────────────────

    StateSchema::StateSchema(const Plugin& plugin)
        : definition(plugin),
          fields(plugin.state),
          declared(plugin.stateTypes),
          audio(plugin.audioState),
          snapshotSize(plugin.audioStateSize)
    {
    }

    std::optional<std::size_t> StateSchema::indexOf(std::string_view name) const noexcept
    {
        for (std::size_t i = 0; i < fields.size(); ++i)
            if (fields[i].name == name)
                return i;
        return std::nullopt;
    }

    const json::Value* StateSchema::declaredType(std::string_view name) const noexcept
    {
        if (! declared.isArray())
            return nullptr;
        for (const auto& type : declared.asArray())
            if (type.stringOr("name") == name)
                return &type;
        return nullptr;
    }

    json::Value StateSchema::canonicalValue(const json::Value& type, const json::Value& value,
                                            std::string_view path) const
    {
        const auto kind = type.stringOr("kind");
        if (kind == "nullable")
            return value.isNull() ? json::Value::null() : canonicalValue(type.at("inner"), value, path);
        if (kind == "array")
        {
            if (! value.isArray())
                invalid(path, "expected an array");
            const auto& items = value.asArray();
            if (items.size() > maxCollectionLength)
                invalid(path, "array exceeds " + std::to_string(maxCollectionLength) + " elements");
            std::vector<json::Value> out;
            out.reserve(items.size());
            for (std::size_t i = 0; i < items.size(); ++i)
                out.push_back(
                    canonicalValue(type.at("element"), items[i], std::string(path) + "[" + std::to_string(i) + "]"));
            return json::Value::array(std::move(out));
        }
        if (kind == "declared")
        {
            const auto& name = type.at("name").asString();
            const auto* declaration = declaredType(name);
            if (declaration == nullptr)
                invalid(path, "unknown type " + name);
            if (declaration->stringOr("kind") == "enum")
            {
                if (! value.isString())
                    invalid(path, "expected one of " + name + "'s values");
                for (const auto& option : declaration->at("values").asArray())
                    if (option.asString() == value.asString())
                        return value;
                invalid(path, "\"" + value.asString() + "\" is not a value of " + name);
            }
            if (! value.isObject())
                invalid(path, "expected a " + name);
            const auto& declaredFields = declaration->at("fields").asArray();
            if (value.asObject().size() != declaredFields.size())
                invalid(path, "unexpected struct fields");
            std::vector<json::Value::Member> out;
            for (const auto& field : declaredFields)
            {
                const auto& fieldName = field.at("name").asString();
                const auto* member = value.find(fieldName);
                if (member == nullptr)
                    invalid(path, "missing state field: " + fieldName);
                out.emplace_back(fieldName,
                                 canonicalValue(field.at("type"), *member, std::string(path) + "." + fieldName));
            }
            return json::Value::object(std::move(out));
        }
        if (kind == "preset")
            return presetValue(value, path);
        if (kind != "primitive")
            invalid(path, "unsupported state type " + kind);
        const auto& name = type.at("name").asString();
        if (name == "boolean")
        {
            if (! value.isBoolean())
                invalid(path, "expected a boolean");
            return value;
        }
        if (name == "string")
        {
            if (! value.isString())
                invalid(path, "expected a string");
            if (value.asString().find('\0') != std::string::npos || ! json::validUtf8(value.asString()))
                invalid(path, "state strings must be valid Unicode without NUL");
            return value;
        }
        if (name == "int64" || name == "uint64")
        {
            if (! value.isString())
                invalid(path, "expected a decimal integer string");
            const auto& text = value.asString();
            if (name == "int64")
            {
                std::int64_t parsed = 0;
                const auto result = std::from_chars(text.data(), text.data() + text.size(), parsed);
                if (result.ec != std::errc {} || result.ptr != text.data() + text.size()
                    || std::to_string(parsed) != text)
                    invalid(path, "invalid int64");
            }
            else
            {
                std::uint64_t parsed = 0;
                const auto result = std::from_chars(text.data(), text.data() + text.size(), parsed);
                if (result.ec != std::errc {} || result.ptr != text.data() + text.size()
                    || std::to_string(parsed) != text)
                    invalid(path, "invalid uint64");
            }
            return value;
        }
        if (! value.isNumber())
            invalid(path, "expected a number");
        const double number = value.asNumber();
        if (! std::isfinite(number))
            invalid(path, "numbers must be finite");
        if (name == "float64")
            return json::Value::number(number == 0 ? 0 : number);
        if (name == "float32")
        {
            const float narrowed = toFloat32(number);
            return json::Value::number(narrowed == 0 ? 0.0 : static_cast<double>(narrowed));
        }
        for (const auto& range : integerRanges)
            if (range.name == name)
            {
                if (std::trunc(number) != number || number < range.min || number > range.max)
                    invalid(path, "expected an " + name);
                return json::Value::integer(static_cast<std::int64_t>(number));
            }
        invalid(path, "unknown primitive " + name);
    }

    json::Value StateSchema::fieldValue(const StateField& declaredField, const json::Value& value,
                                        std::string_view path) const
    {
        auto out = canonicalValue(declaredField.type, value, path);
        if (declaredField.maxLength && out.isArray() && out.asArray().size() > *declaredField.maxLength)
            invalid(path, "state array exceeds its maxLength");
        return out;
    }

    std::string StateSchema::canonical(std::size_t index, const json::Value& value) const
    {
        const auto& field = fields.at(index);
        const auto out = fieldValue(field, value, "state." + field.name);
        auto text = json::write(out);
        if (text.size() > maxSnapshotBytes)
            throw std::length_error("state exceeds 8 MiB");
        return text;
    }

    json::Value parseStateJson(std::string_view text)
    {
        // A value takes at least one byte, so the size bounds their number.
        return json::parse(text, { .values = maxSnapshotBytes, .bytes = maxSnapshotBytes });
    }

    std::string StateSchema::canonical(std::size_t index, std::string_view text) const
    {
        json::Value parsed;
        try
        {
            parsed = parseStateJson(text);
        }
        catch (const json::Error& error)
        {
            throw std::invalid_argument("state." + fields.at(index).name + ": " + error.what());
        }
        return canonical(index, parsed);
    }

    std::map<std::string, std::string> StateSchema::defaults(Scope scope) const
    {
        std::map<std::string, std::string> out;
        for (const auto& field : fields)
            if (within(scope, field))
                out.emplace(field.name, field.defaultJson);
        return out;
    }

    json::Value RestoreReport::toJson() const
    {
        std::vector<json::Value> values;
        values.reserve(replaced.size());
        for (const auto& entry : replaced)
            values.push_back(json::Value::object(
                { { "path", json::Value::string(entry.path) }, { "reason", json::Value::string(entry.reason) } }));
        std::vector<json::Value> paths;
        paths.reserve(ignored.size());
        for (const auto& path : ignored)
            paths.push_back(json::Value::string(path));
        std::vector<json::Value::Member> out {
            { "savedVersion", json::Value::unsignedInteger(savedVersion) },
            { "currentVersion", json::Value::unsignedInteger(currentVersion) },
            { "newer", json::Value::boolean(savedVersion > currentVersion) },
            { "migrated", json::Value::boolean(migrated) },
        };
        if (migrationError)
            out.emplace_back("migrationError", json::Value::string(*migrationError));
        out.emplace_back("preserved", json::Value::boolean(preserved));
        out.emplace_back("replaced", json::Value::array(std::move(values)));
        out.emplace_back("ignored", json::Value::array(std::move(paths)));
        return json::Value::object(std::move(out));
    }

    json::Value StateSchema::zero(const json::Value& type) const
    {
        const auto kind = type.stringOr("kind");
        if (kind == "nullable")
            return json::Value::null();
        if (kind == "array")
            return json::Value::array();
        if (kind == "declared")
        {
            const auto* declaration = declaredType(type.at("name").asString());
            if (declaration == nullptr)
                throw std::invalid_argument("unknown type " + type.at("name").asString());
            if (declaration->stringOr("kind") == "enum")
                return declaration->at("values").asArray().at(0);
            std::vector<json::Value::Member> out;
            for (const auto& field : declaration->at("fields").asArray())
                out.emplace_back(field.at("name").asString(), zero(field.at("type")));
            return json::Value::object(std::move(out));
        }
        if (kind == "preset")
            return presetValue(json::Value::object(), "preset");
        const auto& name = type.at("name").asString();
        if (name == "boolean")
            return json::Value::boolean(false);
        if (name == "string")
            return json::Value::string({});
        if (name == "int64" || name == "uint64")
            return json::Value::string("0");
        return json::Value::integer(0);
    }

    namespace
    {
        // A decimal integer as state JSON writes a 64-bit one: an optional
        // minus, no leading zeros, not "-0".
        bool decimal(const std::string& text)
        {
            const std::size_t start = ! text.empty() && text[0] == '-' ? 1 : 0;
            if (text.size() == start || text == "-0")
                return false;
            for (std::size_t i = start; i < text.size(); ++i)
                if (text[i] < '0' || text[i] > '9')
                    return false;
            return text[start] != '0' || text.size() == start + 1;
        }
    } // namespace

    std::optional<json::Value> StateSchema::repair(const json::Value& type, const json::Value& value,
                                                   const std::string& path, RestoreReport& report, std::string& reason,
                                                   std::size_t depth) const
    {
        if (depth > 64)
            throw std::invalid_argument(path + ": state value exceeds resource limits");
        const auto reject = [&](const char* why) -> std::optional<json::Value>
        {
            reason = why;
            return std::nullopt;
        };
        // A member or element: repaired, or its type's zero value.
        const auto child = [&](const json::Value& childType, const json::Value& childValue, const std::string& at)
        {
            std::string why;
            if (auto repaired = repair(childType, childValue, at, report, why, depth + 1))
                return std::move(*repaired);
            report.replace(at, why);
            return zero(childType);
        };
        const auto kind = type.stringOr("kind");
        if (kind == "nullable")
            return value.isNull() ? json::Value::null() : repair(type.at("inner"), value, path, report, reason, depth);
        if (kind == "array")
        {
            if (! value.isArray())
                return reject("wrong type");
            const auto& items = value.asArray();
            if (items.size() > maxCollectionLength)
                throw std::invalid_argument(path + ": state value exceeds resource limits");
            std::vector<json::Value> out;
            out.reserve(items.size());
            for (std::size_t i = 0; i < items.size(); ++i)
                out.push_back(child(type.at("element"), items[i], path + "[" + std::to_string(i) + "]"));
            return json::Value::array(std::move(out));
        }
        if (kind == "declared")
        {
            const auto& name = type.at("name").asString();
            const auto* declaration = declaredType(name);
            if (declaration == nullptr)
                throw std::invalid_argument(path + ": unknown type " + name);
            if (declaration->stringOr("kind") == "enum")
            {
                if (! value.isString())
                    return reject("wrong type");
                for (const auto& option : declaration->at("values").asArray())
                    if (option.asString() == value.asString())
                        return value;
                return reject("unknown value");
            }
            if (! value.isObject())
                return reject("wrong type");
            const auto& declaredFields = declaration->at("fields").asArray();
            const auto memberPath = [&](const std::string& key)
            {
                std::string out(path);
                out += '.';
                out += key;
                return out;
            };
            for (const auto& [member, memberValue] : value.asObject())
            {
                static_cast<void>(memberValue);
                const bool known =
                    std::any_of(declaredFields.begin(), declaredFields.end(),
                                [&](const json::Value& field) { return field.at("name").asString() == member; });
                if (! known)
                    report.ignored.push_back(memberPath(member));
            }
            std::vector<json::Value::Member> out;
            for (const auto& field : declaredFields)
            {
                const auto& fieldName = field.at("name").asString();
                const auto at = memberPath(fieldName);
                if (const auto* member = value.find(fieldName))
                    out.emplace_back(fieldName, child(field.at("type"), *member, at));
                else
                {
                    report.replace(at, "missing");
                    out.emplace_back(fieldName, zero(field.at("type")));
                }
            }
            return json::Value::object(std::move(out));
        }
        if (kind == "preset")
        {
            auto preset = repairPreset(value, path, report);
            return preset ? std::move(preset) : reject("wrong type");
        }
        if (kind != "primitive")
            throw std::invalid_argument(path + ": unsupported state type " + kind);
        const auto& name = type.at("name").asString();
        if (name == "boolean")
            return value.isBoolean() ? std::optional(value) : reject("wrong type");
        if (name == "string")
        {
            if (! value.isString())
                return reject("wrong type");
            if (value.asString().find('\0') != std::string::npos || ! json::validUtf8(value.asString()))
                return reject("invalid string");
            return value;
        }
        if (name == "int64" || name == "uint64")
        {
            if (! value.isString() || ! decimal(value.asString()))
                return reject("wrong type");
            const auto& text = value.asString();
            const auto clamp = [&](std::string bound)
            {
                report.replace(path, "out of range");
                return json::Value::string(std::move(bound));
            };
            if (name == "int64")
            {
                std::int64_t parsed = 0;
                const auto result = std::from_chars(text.data(), text.data() + text.size(), parsed);
                if (result.ec == std::errc::result_out_of_range)
                    return clamp(std::to_string(text[0] == '-' ? std::numeric_limits<std::int64_t>::min()
                                                               : std::numeric_limits<std::int64_t>::max()));
                return value;
            }
            if (text[0] == '-')
                return clamp("0");
            std::uint64_t parsed = 0;
            const auto result = std::from_chars(text.data(), text.data() + text.size(), parsed);
            if (result.ec == std::errc::result_out_of_range)
                return clamp(std::to_string(std::numeric_limits<std::uint64_t>::max()));
            return value;
        }
        if (! value.isNumber() || ! std::isfinite(value.asNumber()))
            return reject("wrong type");
        const double number = value.asNumber();
        if (name == "float64")
            return json::Value::number(number == 0 ? 0 : number);
        if (name == "float32")
        {
            constexpr double overflow = 3.4028235677973366e38;
            if (number >= overflow || number <= -overflow)
            {
                report.replace(path, "out of range");
                const auto largest = static_cast<double>(std::numeric_limits<float>::max());
                return json::Value::number(number < 0 ? -largest : largest);
            }
            const auto narrowed = static_cast<float>(number);
            return json::Value::number(narrowed == 0 ? 0.0 : static_cast<double>(narrowed));
        }
        for (const auto& range : integerRanges)
            if (range.name == name)
            {
                // Half up, as every runtime rounds: floor(x + 0.5).
                const double rounded = std::trunc(number) == number ? number : std::floor(number + 0.5);
                const double clamped = std::clamp(rounded, range.min, range.max);
                if (clamped != rounded)
                    report.replace(path, "out of range");
                else if (rounded != number)
                    report.replace(path, "not an integer");
                return json::Value::integer(static_cast<std::int64_t>(clamped));
            }
        throw std::invalid_argument(path + ": unknown primitive " + name);
    }

    std::vector<std::pair<const StateField*, json::Value>>
    StateSchema::readFields(const json::Value* state, RestoreReport& report, const std::string& prefix,
                            const std::function<bool(const StateField&)>& included) const
    {
        if (state != nullptr && ! state->isObject())
            throw std::invalid_argument("expected state object");
        const auto pathOf = [&](const std::string& name) { return prefix + "state." + name; };
        if (state != nullptr)
            for (const auto& [name, value] : state->asObject())
            {
                static_cast<void>(value);
                if (const auto index = indexOf(name); ! index || ! included(fields[*index]))
                    report.ignored.push_back(pathOf(name));
            }
        std::vector<std::pair<const StateField*, json::Value>> out;
        for (const auto& field : fields)
        {
            if (! included(field))
                continue;
            const auto path = pathOf(field.name);
            const auto* saved = state == nullptr ? nullptr : state->find(field.name);
            std::string reason = "missing";
            auto value = saved == nullptr ? std::nullopt : repair(field.type, *saved, path, report, reason, 0);
            if (! value)
            {
                report.replace(path, reason);
                out.emplace_back(&field, parseStateJson(field.defaultJson));
                continue;
            }
            if (field.maxLength && value->isArray() && value->asArray().size() > *field.maxLength)
            {
                report.replace(path, "too long");
                value->asArray().resize(*field.maxLength);
            }
            out.emplace_back(&field, std::move(*value));
        }
        return out;
    }

    std::map<std::string, std::string> StateSchema::read(const json::Value* state, RestoreReport& report,
                                                         Scope scope) const
    {
        std::map<std::string, std::string> out;
        for (const auto& [field, value] :
             readFields(state, report, {}, [&](const StateField& candidate) { return within(scope, candidate); }))
        {
            auto text = json::write(value);
            if (text.size() > maxSnapshotBytes)
                throw std::length_error("state exceeds 8 MiB");
            out.emplace(field->name, std::move(text));
        }
        return out;
    }

    json::Value StateSchema::write(const std::map<std::string, std::string>& values, Scope scope) const
    {
        auto out = json::Value::object();
        for (const auto& field : fields)
        {
            if (! within(scope, field))
                continue;
            const auto found = values.find(field.name);
            out.set(field.name, parseStateJson(found == values.end() ? field.defaultJson : found->second));
        }
        return out;
    }

    void StateSchema::writeAudio(const std::map<std::string, std::string>& values, std::span<std::byte> out) const
    {
        if (out.size() < snapshotSize)
            throw std::invalid_argument("audio state snapshot too small");
        std::fill(out.begin(), out.end(), std::byte {});
        const auto element = [&](const AudioField& field, const json::Value& value, std::byte* at)
        {
            const auto& type = field.element;
            const auto put = [&](auto number) { std::memcpy(at, &number, sizeof number); };
            if (! field.values.empty())
            {
                // The processor would read any other index as no value of its enum.
                const auto found = std::find(field.values.begin(), field.values.end(), value.asString());
                if (found == field.values.end())
                    invalid("state." + field.name, "\"" + value.asString() + "\" is not a value of its enum");
                put(static_cast<std::uint32_t>(found - field.values.begin()));
            }
            else if (type == "boolean")
                put(static_cast<std::uint8_t>(value.asBoolean() ? 1 : 0));
            else if (type == "int8")
                put(static_cast<std::int8_t>(*value.asInt64()));
            else if (type == "uint8")
                put(static_cast<std::uint8_t>(*value.asUint64()));
            else if (type == "int16")
                put(static_cast<std::int16_t>(*value.asInt64()));
            else if (type == "uint16")
                put(static_cast<std::uint16_t>(*value.asUint64()));
            else if (type == "int32")
                put(static_cast<std::int32_t>(*value.asInt64()));
            else if (type == "uint32")
                put(static_cast<std::uint32_t>(*value.asUint64()));
            else if (type == "int64")
                put(*json::Value::numberText(value.asString()).asInt64());
            else if (type == "uint64")
                put(*json::Value::numberText(value.asString()).asUint64());
            else if (type == "float32")
                put(static_cast<float>(value.asNumber()));
            else
                put(value.asNumber());
        };
        constexpr auto size = [](const std::string& type) -> std::size_t
        {
            if (type == "boolean" || type == "int8" || type == "uint8")
                return 1;
            if (type == "int16" || type == "uint16")
                return 2;
            if (type == "int32" || type == "uint32" || type == "float32")
                return 4;
            return 8;
        };
        for (const auto& field : audio)
        {
            const auto found = values.find(field.name);
            if (found == values.end())
                continue;
            const auto value = parseStateJson(found->second);
            if (! field.array)
            {
                element(field, value, out.data() + field.offset);
                continue;
            }
            const auto& items = value.asArray();
            const auto length = static_cast<std::uint32_t>(std::min(items.size(), field.maxLength));
            std::memcpy(out.data() + field.offset, &length, sizeof length);
            const auto step = size(field.element);
            for (std::uint32_t i = 0; i < length; ++i)
                element(field, items[i], out.data() + field.dataOffset + i * step);
        }
    }

    // ── StateStore ───────────────────────────────────────────────────────────

    struct StateStore::HistoryField final : history::Field
    {
        StateStore& store;
        std::string name;
        Validator validate;

        HistoryField(StateStore& owner, std::string field, Validator validator, Lifetime lifetime)
            : store(owner), name(std::move(field)), validate(std::move(validator))
        {
            switch (lifetime)
            {
                case Lifetime::Persistent:
                    recording = history::Recording::Always;
                    break;
                case Lifetime::Instance:
                    recording = history::Recording::Explicit;
                    break;
                case Lifetime::Editor:
                    recording = history::Recording::Never;
                    break;
            }
            id = "state:" + name;
            label = name;
        }

        [[nodiscard]] history::Value read() const override
        {
            const std::lock_guard guard(store.lock);
            return store.values.at(name);
        }

        std::unique_ptr<history::Prepared> prepare(const history::Value& raw) override
        {
            const std::lock_guard guard(store.lock);
            const auto& json = std::get<std::string>(raw);
            validate(json);
            if (json.size() > maxSnapshotBytes)
                throw std::length_error("state exceeds 8 MiB");
            struct Write final : history::Prepared
            {
                StateStore& store;
                std::string& current;
                std::string next;
                std::map<Session, std::list<Event>> ui;
                std::list<Notification> native;

                Write(HistoryField& field, const std::string& value)
                    : store(field.store), current(store.values.at(field.name)), next(value)
                {
                    for (const auto& [connected, queued] : store.events)
                    {
                        static_cast<void>(queued);
                        ui[connected].push_back({ field.name, value, false, 0 });
                    }
                    Notification event { value, {} };
                    for (const auto& [listener, callback] : store.listeners[field.name])
                    {
                        static_cast<void>(listener);
                        event.callbacks.push_back(callback);
                    }
                    native.push_back(std::move(event));
                }

                void install() noexcept override
                {
                    const std::lock_guard guard(store.lock);
                    current.swap(next);
                    for (auto& [connected, event] : ui)
                        if (const auto queue = store.events.find(connected); queue != store.events.end())
                            queue->second.splice(queue->second.end(), event);
                    store.preparedNotifications.splice(store.preparedNotifications.end(), native);
                }

                void notify() noexcept override { store.deliverPrepared(); }
            };
            return std::make_unique<Write>(*this, json);
        }
    };

    StateStore::StateStore(history::StateHistory& shared) : history(shared) {}
    StateStore::~StateStore() = default;

    void StateStore::initialize(const std::string& name, std::string value, Validator validate, Lifetime lifetime)
    {
        if (lifetime == Lifetime::Editor)
            editorDefaults.emplace(name, value);
        values.emplace(name, std::move(value));
        auto entry = std::make_unique<HistoryField>(*this, name, std::move(validate), lifetime);
        history.registerField(*entry);
        historyFields.emplace(name, std::move(entry));
    }

    void StateStore::beginEditorSession()
    {
        const std::lock_guard historyGuard(history.mutex());
        const std::lock_guard guard(lock);
        resetEditorState();
        editorSession = true;
    }

    void StateStore::endEditorSession()
    {
        const std::lock_guard historyGuard(history.mutex());
        const std::lock_guard guard(lock);
        editorSession = false;
        resetEditorState();
    }

    void StateStore::resetEditorState()
    {
        for (const auto& [field, value] : editorDefaults)
        {
            static_cast<void>(value);
            history.discard("state:" + field);
            gestures.erase(field);
        }
        replace(editorDefaults);
    }

    void StateStore::beginGesture(const std::string& field, Session owner, const history::Options& options)
    {
        const std::lock_guard historyGuard(history.mutex());
        const std::lock_guard guard(lock);
        history.guard(
            [&]
            {
                auto& owners = gestures[field];
                if (options.enabled && history.ownsGesture("state:" + field) && ! owners.contains(owner))
                    throw std::logic_error("field already belongs to another History gesture owner");
                auto [entry, inserted] = owners.try_emplace(owner, 0);
                try
                {
                    history.beginGesture("state:" + field, options, owner);
                    ++entry->second;
                }
                catch (...)
                {
                    if (inserted)
                        owners.erase(entry);
                    if (owners.empty())
                        gestures.erase(field);
                    throw;
                }
            });
    }

    void StateStore::endGesture(const std::string& field, Session owner)
    {
        const std::lock_guard historyGuard(history.mutex());
        const std::lock_guard guard(lock);
        history.guard(
            [&]
            {
                if (history.inTransaction())
                    throw std::logic_error("cannot end a gesture inside a transaction");
            });
        const auto found = gestures.find(field);
        if (found == gestures.end())
            return;
        auto& owners = found->second;
        const auto entry = owners.find(owner);
        if (entry == owners.end())
            return;
        history.endGesture("state:" + field);
        if (--entry->second == 0)
            owners.erase(entry);
        if (owners.empty())
            gestures.erase(found);
    }

    void StateStore::resetGestures()
    {
        const std::lock_guard historyGuard(history.mutex());
        const std::lock_guard guard(lock);
        for (const auto& [name, owners] : gestures)
        {
            static_cast<void>(owners);
            history.cancelGesture("state:" + name);
        }
        gestures.clear();
    }

    std::function<void()> StateStore::subscribe(const std::string& field, Callback callback)
    {
        const std::lock_guard historyGuard(history.mutex());
        const std::lock_guard guard(lock);
        const auto id = ++nextListener;
        listeners[field].emplace(id, std::move(callback));
        return [this, field, id]
        {
            const std::lock_guard removeHistoryGuard(history.mutex());
            const std::lock_guard removeGuard(lock);
            listeners[field].erase(id);
        };
    }

    std::string StateStore::get(const std::string& field) const
    {
        return std::get<std::string>(history.read("state:" + field));
    }

    void StateStore::set(const std::string& field, std::string value, const history::Options& options)
    {
        history.edit(
            "state:" + field,
            [&]() -> history::Value
            {
                historyFields.at(field)->validate(value);
                if (! editorSession)
                    if (const auto kept = editorDefaults.find(field);
                        kept != editorDefaults.end() && kept->second != value)
                        throw std::invalid_argument("state." + field
                                                    + ": editor state keeps its default while no editor is open");
                return std::move(value);
            },
            options);
    }

    void StateStore::replace(const Values& next)
    {
        const std::lock_guard historyGuard(history.mutex());
        const std::lock_guard guard(lock);
        std::vector<Event> changed;
        for (const auto& [field, value] : next)
        {
            if (value.size() > maxSnapshotBytes)
                throw std::length_error("state exceeds 8 MiB");
            const auto current = values.find(field);
            if (current == values.end() || current->second != value)
                changed.push_back({ field, value, false, 0 });
        }
        // Every restored field is installed before any observer is told.
        for (const auto& event : changed)
            values[event.field] = event.value;
        for (auto& [connected, queue] : events)
        {
            static_cast<void>(connected);
            queue.insert(queue.end(), changed.begin(), changed.end());
        }
        nativeEvents.insert(nativeEvents.end(), changed.begin(), changed.end());
        if (notifyingNative)
            return;
        const Raised notifying(notifyingNative);
        while (! nativeEvents.empty())
        {
            const auto event = std::move(nativeEvents.front());
            nativeEvents.pop_front();
            const auto callbacks = listeners[event.field];
            for (const auto& [id, callback] : callbacks)
            {
                static_cast<void>(id);
                try
                {
                    callback(event.value);
                }
                catch (const std::exception& error)
                {
                    log(std::string("Soundor: a state listener failed: ") + error.what());
                }
            }
        }
    }

    std::string StateStore::committed(const std::string& field) const
    {
        const std::lock_guard guard(lock);
        return values.at(field);
    }

    StateStore::Values StateStore::snapshot() const
    {
        const std::lock_guard historyGuard(history.mutex());
        const std::lock_guard guard(lock);
        return values;
    }

    void StateStore::restored(std::string report)
    {
        const std::lock_guard guard(lock);
        lastReport = std::move(report);
        ++restores;
        for (auto& [connected, queue] : events)
        {
            static_cast<void>(connected);
            queue.push_back({ {}, lastReport, true, restores });
        }
    }

    std::pair<std::uint64_t, std::string> StateStore::lastRestore() const
    {
        const std::lock_guard guard(lock);
        return { restores, lastReport };
    }

    StateStore::Session StateStore::connect()
    {
        const std::lock_guard historyGuard(history.mutex());
        const std::lock_guard guard(lock);
        events.try_emplace(++session);
        return session;
    }

    void StateStore::disconnect(Session owner)
    {
        const std::lock_guard historyGuard(history.mutex());
        const std::lock_guard guard(lock);
        for (auto field = gestures.begin(); field != gestures.end();)
        {
            if (field->second.contains(owner))
                history.cancelGesture("state:" + field->first, field->second.at(owner), owner);
            field->second.erase(owner);
            if (field->second.empty())
                field = gestures.erase(field);
            else
                ++field;
        }
        events.erase(owner);
    }

    std::vector<StateStore::Event> StateStore::drain(Session owner)
    {
        const std::lock_guard guard(lock);
        std::vector<Event> out;
        const auto queue = events.find(owner);
        if (queue == events.end())
            return out;
        out.reserve(queue->second.size());
        for (auto& event : queue->second)
            out.push_back(std::move(event));
        queue->second.clear();
        return out;
    }

    void StateStore::deliverPrepared() noexcept
    {
        if (deliveringPrepared)
            return;
        const Raised delivering(deliveringPrepared);
        while (! preparedNotifications.empty())
        {
            auto event = std::move(preparedNotifications.front());
            preparedNotifications.pop_front();
            for (const auto& callback : event.callbacks)
            {
                try
                {
                    callback(event.value);
                }
                catch (...) // NOLINT(bugprone-empty-catch): a listener's failure must not stop the others.
                {
                }
            }
        }
    }
} // namespace soundor::vst3
