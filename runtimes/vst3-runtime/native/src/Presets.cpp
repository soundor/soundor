#include "Presets.h"

#include "Log.h"

#include <soundor/processor/RustControllerAbi.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <stdexcept>
#include <utility>

namespace soundor::vst3
{
    namespace
    {
        json::Value refJson(const PresetRef& preset)
        {
            auto out = json::Value::object();
            out.set("source", json::Value::string(preset.source));
            out.set("id", json::Value::string(preset.id));
            return out;
        }

        // The selection as a document saves it.
        json::Value selectionJson(const PresetRef& preset, const std::string& name)
        {
            auto out = refJson(preset);
            out.set("name", json::Value::string(name));
            return out;
        }

        // A Rust controller's request.
        json::Value parseRequest(std::string_view input)
        {
            json::Value request;
            try
            {
                request = parseStateJson(input);
            }
            catch (const json::Error& error)
            {
                throw std::invalid_argument(std::string("invalid preset request: ") + error.what());
            }
            if (! request.isObject())
                throw std::invalid_argument("expected a request object");
            return request;
        }

        // Its History options: `"history": true | {"label"}`.
        history::Options requestOptions(const json::Value& request)
        {
            history::Options options;
            options.enabled = false;
            if (const auto* recorded = request.find("history"))
            {
                if (recorded->isBoolean())
                    options.enabled = recorded->asBoolean();
                else if (const auto* label = recorded->isObject() ? recorded->find("label") : nullptr;
                         label != nullptr && label->isString())
                {
                    options.enabled = true;
                    options.label = label->asString();
                }
            }
            return options;
        }

        constexpr std::size_t maxNameLength = 128;
        constexpr std::size_t maxMetadataBytes = std::size_t { 16 } * 1024;

        std::size_t codePoints(std::string_view text)
        {
            return static_cast<std::size_t>(std::count_if(text.begin(), text.end(), [](char c)
                                                          { return (static_cast<unsigned char>(c) & 0xC0) != 0x80; }));
        }

        std::string trim(std::string_view text)
        {
            const auto space = [](char c)
            { return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' || c == '\v'; };
            while (! text.empty() && space(text.front()))
                text.remove_prefix(1);
            while (! text.empty() && space(text.back()))
                text.remove_suffix(1);
            return std::string(text);
        }

        std::string lower(std::string_view text)
        {
            std::string out(text);
            for (auto& c : out)
                c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
            return out;
        }

        std::string presetName(std::string_view value)
        {
            auto name = trim(value);
            if (name.empty())
                throw std::invalid_argument("A preset name is a nonempty string");
            if (codePoints(name) > maxNameLength)
                throw std::invalid_argument("A preset name has at most 128 characters");
            return name;
        }

        std::string presetMetadata(std::string_view text)
        {
            json::Value value;
            try
            {
                value = json::parse(text);
            }
            catch (const json::Error&)
            {
                throw std::invalid_argument("metadata: expected a JSON object");
            }
            if (! value.isObject())
                throw std::invalid_argument("metadata: expected a JSON object");
            auto canonical = json::write(value);
            if (canonical.size() > maxMetadataBytes)
                throw std::invalid_argument("metadata: exceeds 16 KiB as JSON");
            return canonical;
        }
    } // namespace

    std::string Presets::fileId(std::string_view name)
    {
        std::string id;
        for (const char c : name)
            id +=
                static_cast<unsigned char>(c) < 32 || std::string_view(R"(<>:"/\|?*)").find(c) != std::string_view::npos
                    ? '-'
                    : c;
        id = trim(id);
        while (! id.empty() && (id.back() == '.' || id.back() == ' '))
            id.pop_back();
        if (codePoints(id) > 100)
        {
            std::size_t points = 0;
            std::size_t end = 0;
            for (; end < id.size(); ++end)
                if ((static_cast<unsigned char>(id[end]) & 0xC0) != 0x80 && points++ == 100)
                    break;
            id = trim(std::string_view(id).substr(0, end));
        }
        if (id.empty() || id.front() == '.')
            id = "Preset" + id;
        static constexpr std::array<std::string_view, 22> reserved { "con",  "prn",  "aux",  "nul",  "com1", "com2",
                                                                     "com3", "com4", "com5", "com6", "com7", "com8",
                                                                     "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5",
                                                                     "lpt6", "lpt7", "lpt8", "lpt9" };
        if (std::find(reserved.begin(), reserved.end(), lower(id)) != reserved.end())
            id += '-';
        return id;
    }

    // The saved selection's canonical JSON ("null" for none), as a History
    // field.
    struct Presets::SelectionField final : history::Field
    {
        std::string current = "null";
        std::function<void()>* changed = nullptr;

        SelectionField()
        {
            id = "presets:selection";
            label = "Preset";
        }

        [[nodiscard]] history::Value read() const override { return current; }

        std::unique_ptr<history::Prepared> prepare(const history::Value& value) override
        {
            struct Write final : history::Prepared
            {
                SelectionField& field;
                std::string next;
                Write(SelectionField& owner, std::string value) : field(owner), next(std::move(value)) {}
                void install() noexcept override { field.current.swap(next); }
                void notify() noexcept override
                {
                    if (field.changed != nullptr && *field.changed)
                        (*field.changed)();
                }
            };
            return std::make_unique<Write>(*this, std::get<std::string>(value));
        }
    };

    Presets::Presets(const Plugin& plugin, std::span<const std::unique_ptr<ParameterEditor>> editors, StateStore& store,
                     history::StateHistory& history)
        : definition(plugin),
          parameters(editors),
          state(store),
          manager(history),
          selection(std::make_unique<SelectionField>())
    {
        selection->changed = &selectionChanged;
        manager.registerField(*selection);
        manager.onCommit([this](const std::set<std::string>& ids, bool replayed) { committed(ids, replayed); });
        restored(std::nullopt);
    }

    Presets::~Presets() = default;

    PresetRef Presets::readRef(const json::Value& value)
    {
        const auto* source = value.isObject() ? value.find("source") : nullptr;
        const auto* id = value.isObject() ? value.find("id") : nullptr;
        if (source == nullptr || ! source->isString()
            || (source->asString() != "factory" && source->asString() != "user") || id == nullptr || ! id->isString()
            || id->asString().empty())
            throw std::invalid_argument("expected a preset ref: { source: 'factory' | 'user', id }");
        return { source->asString(), id->asString() };
    }

    json::Value Presets::list() const
    {
        std::vector<json::Value> items;
        items.reserve(definition.presets.size() + user.size());
        const auto add = [&](const std::string& source, const Preset& preset)
        {
            auto item = json::Value::object();
            item.set("ref", refJson({ source, preset.id }));
            item.set("name", json::Value::string(preset.name));
            item.set("metadata", json::parse(preset.metadata));
            items.push_back(std::move(item));
        };
        for (const auto& preset : definition.presets)
            add("factory", preset);
        for (const auto& entry : user)
            add("user", entry.preset);
        return json::Value::array(std::move(items));
    }

    const Preset* Presets::find(const PresetRef& preset) const
    {
        if (preset.source == "user")
        {
            for (const auto& candidate : user)
                if (candidate.preset.id == preset.id)
                    return &candidate.preset;
            return nullptr;
        }
        for (const auto& candidate : definition.presets)
            if (candidate.id == preset.id)
                return &candidate;
        return nullptr;
    }

    void Presets::useFolder(std::unique_ptr<PresetFolder> folder, const StateSchema& stateSchema, Migrate migrate)
    {
        files = std::move(folder);
        schema = &stateSchema;
        migrateDocument = std::move(migrate);
        refresh();
    }

    void Presets::sortUser()
    {
        std::stable_sort(user.begin(), user.end(),
                         [](const UserPreset& a, const UserPreset& b)
                         {
                             const auto left = lower(a.preset.name);
                             const auto right = lower(b.preset.name);
                             return left != right ? left < right : a.preset.id < b.preset.id;
                         });
        ++revision;
    }

    void Presets::refresh()
    {
        if (files == nullptr)
            return;
        checked = std::chrono::steady_clock::now();
        std::vector<UserPreset> read;
        for (auto& file : files->list())
        {
            try
            {
                auto document = readPresetDocument(definition, *schema, file.text, migrateDocument);
                // The file's name is the preset's, unless the document says
                // how it was written before characters files refuse were
                // replaced.
                auto name = document.name && fileId(*document.name) == file.id ? *document.name : file.id;
                read.push_back({ Preset { file.id, std::move(name), std::move(document.parameters),
                                          std::move(document.state), std::move(document.metadata) },
                                 std::move(file.text) });
            }
            catch (const std::exception& error)
            {
                log("Soundor: the user preset '" + file.id + "' cannot be read: " + error.what());
            }
        }
        const auto same =
            read.size() == user.size()
            && std::equal(read.begin(), read.end(), user.begin(), [](const UserPreset& a, const UserPreset& b)
                          { return a.preset.id == b.preset.id && a.text == b.text; });
        if (same)
            return;
        user = std::move(read);
        sortUser();
        followAudition();
    }

    void Presets::refreshIfDue()
    {
        if (files == nullptr || std::chrono::steady_clock::now() - checked < std::chrono::seconds(1))
            return;
        checked = std::chrono::steady_clock::now();
        if (files->changed())
            refresh();
    }

    Presets::UserPreset& Presets::userPreset(const PresetRef& preset)
    {
        if (preset.source == "factory")
            throw std::invalid_argument("The factory preset '" + preset.id + "' is read-only");
        if (files == nullptr)
            throw std::invalid_argument("This runtime keeps no user presets");
        for (auto& candidate : user)
            if (candidate.preset.id == preset.id)
                return candidate;
        throw std::invalid_argument("Unknown user preset '" + preset.id + "'");
    }

    void Presets::selectPreset(const PresetRef& preset, const std::string& name)
    {
        const auto text = json::write(selectionJson(preset, name));
        manager.edit(selection->id, [&]() -> history::Value { return text; });
    }

    PresetRef Presets::store(const UserPreset* previous, std::string_view name, const std::string& metadata,
                             std::optional<std::string> text, bool select, const PresetDocument* values)
    {
        if (files == nullptr)
            throw std::invalid_argument("This runtime keeps no user presets");
        const auto stem = fileId(name);
        const auto taken = [&](const std::string& id)
        {
            return std::any_of(user.begin(), user.end(), [&](const UserPreset& other)
                               { return &other != previous && lower(other.preset.id) == lower(id); });
        };
        auto id = stem;
        for (int n = 2; taken(id); ++n)
            id = stem + " " + std::to_string(n);
        // A name another user preset has gets a number, as its file does.
        const std::string shown = id == stem ? std::string(name) : id;
        Preset preset { id, shown, {}, {}, metadata };
        if (values != nullptr)
        {
            preset.parameters = values->parameters;
            preset.state = values->state;
        }
        else
        {
            preset.parameters = currentParameters();
            preset.state = currentState();
        }
        if (text)
        {
            auto document = parseStateJson(*text);
            document.set("name", json::Value::string(shown));
            text = json::write(document);
        }
        else
            text = writePresetDocument(definition, *schema, shown, metadata, preset.parameters, preset.state);
        files->write(id, *text);
        const auto previousId = previous != nullptr ? previous->preset.id : std::string();
        if (previous != nullptr && previousId != id)
            files->remove(previousId);
        const auto selected = snapshot().selected;
        const bool followed = previous != nullptr && selected && *selected == PresetRef { "user", previousId };
        if (previous != nullptr)
            std::erase_if(user, [&](const UserPreset& entry) { return entry.preset.id == previousId; });
        user.push_back({ std::move(preset), std::move(*text) });
        sortUser();
        PresetRef ref { "user", id };
        followAudition(previous != nullptr ? std::optional(PresetRef { "user", previousId }) : std::nullopt, ref);
        if (select || followed)
            selectPreset(ref, shown);
        return ref;
    }

    PresetRef Presets::save(std::string_view name, const std::optional<std::string>& metadata)
    {
        return store(nullptr, presetName(name), metadata ? presetMetadata(*metadata) : std::string("{}"), std::nullopt,
                     true, nullptr);
    }

    PresetRef Presets::overwrite(const PresetRef& preset, const std::optional<std::string>& name,
                                 const std::optional<std::string>& metadata)
    {
        const auto& entry = userPreset(preset);
        return store(&entry, name ? presetName(*name) : entry.preset.name,
                     metadata ? presetMetadata(*metadata) : entry.preset.metadata, std::nullopt, true, nullptr);
    }

    PresetRef Presets::rename(const PresetRef& preset, std::string_view name)
    {
        const auto& entry = userPreset(preset);
        return store(&entry, presetName(name), entry.preset.metadata, std::nullopt, false, nullptr);
    }

    void Presets::remove(const PresetRef& preset)
    {
        const auto id = userPreset(preset).preset.id;
        files->remove(id);
        std::erase_if(user, [&](const UserPreset& entry) { return entry.preset.id == id; });
        ++revision;
        followAudition();
    }

    PresetRef Presets::import(std::string_view text)
    {
        if (files == nullptr)
            throw std::invalid_argument("This runtime keeps no user presets");
        const auto document = readPresetDocument(definition, *schema, text, migrateDocument);
        return store(nullptr, presetName(document.name.value_or("Imported")), document.metadata, std::string(text),
                     false, &document);
    }

    Presets::Exported Presets::exportPreset(const PresetRef& preset) const
    {
        const auto* found = find(preset);
        if (found == nullptr)
            throw std::invalid_argument("Unknown " + preset.source + " preset '" + preset.id + "'");
        std::string text;
        if (preset.source == "user")
        {
            for (const auto& candidate : user)
                if (candidate.preset.id == preset.id)
                    text = candidate.text;
        }
        else if (schema != nullptr)
            text =
                writePresetDocument(definition, *schema, found->name, found->metadata, found->parameters, found->state);
        else
        {
            const StateSchema own(definition);
            text = writePresetDocument(definition, own, found->name, found->metadata, found->parameters, found->state);
        }
        return { fileId(found->name) + definition.presetExtension, std::move(text) };
    }

    void Presets::reveal() const
    {
        if (files == nullptr)
            throw std::invalid_argument("This runtime keeps no user presets");
        files->reveal();
    }

    void Presets::load(const PresetRef& preset, const history::Options& options)
    {
        const auto* found = find(preset);
        if (found == nullptr)
            throw std::invalid_argument("Unknown " + preset.source + " preset '" + preset.id + "'");
        const auto label = options.label.empty() ? "Load " + found->name : options.label;
        write(found->parameters, found->state, json::write(selectionJson(preset, found->name)), label, options.enabled);
        manager.afterCommit([this] { endAudition(); });
        loaded = preset;
        manager.afterCommit(
            [this]
            {
                if (const auto done = std::exchange(loaded, std::nullopt); done && presetLoaded)
                    presetLoaded(*done);
            });
    }

    void Presets::write(const std::vector<std::pair<std::size_t, double>>& values,
                        const std::map<std::string, std::string>& fields, const std::string& selected,
                        const std::string& label, bool recorded)
    {
        const auto write = [&]
        {
            const history::Options inner;
            for (const auto& [index, plain] : values)
                if (definition.parameters[index].info.access != parameters::Access::ReadOnly)
                    parameters[index]->set(plain, inner);
            for (const auto& [field, json] : fields)
                state.set(field, json, inner);
            for (const auto index : definition.presetResetParameters)
                parameters[index]->set(definition.parameters[index].info.defaultValue, inner);
            for (const auto& field : definition.state)
                if (std::ranges::find(definition.presetResetState, field.name) != definition.presetResetState.end())
                    state.set(field.name, field.defaultJson, inner);
            manager.edit(selection->id, [&]() -> history::Value { return selected; }, inner);
        };
        // One snapshot, applied together: one History entry when recorded.
        if (manager.inTransaction())
            write();
        else
            manager.transaction(label, write, recorded);
    }

    std::vector<std::pair<std::size_t, double>> Presets::currentParameters() const
    {
        std::vector<std::pair<std::size_t, double>> out;
        out.reserve(definition.presetParameters.size());
        for (const auto index : definition.presetParameters)
            out.emplace_back(index, parameters[index]->get());
        return out;
    }

    std::map<std::string, std::string> Presets::currentState() const
    {
        std::map<std::string, std::string> out;
        for (const auto& field : definition.presetState)
            out.emplace(field, state.get(field));
        return out;
    }

    json::Value Presets::value(const std::vector<std::pair<std::size_t, double>>& values,
                               const std::map<std::string, std::string>& fields, json::Value selected) const
    {
        auto plain = json::Value::object();
        for (const auto& [index, number] : values)
        {
            const auto& info = definition.parameters[index].info;
            plain.set(info.id, parameterJson(info, number));
        }
        auto carried = json::Value::object();
        for (const auto& [field, json] : fields)
            carried.set(field, parseStateJson(json));
        return StateSchema(definition)
            .presetValue(json::Value::object({ { "preset", std::move(selected) },
                                               { "parameters", std::move(plain) },
                                               { "state", std::move(carried) } }),
                         "preset");
    }

    json::Value Presets::capture() const
    {
        return value(currentParameters(), currentState(), json::parse(savedJson()));
    }

    json::Value Presets::read(const PresetRef& preset) const
    {
        const auto* found = find(preset);
        if (found == nullptr)
            throw std::invalid_argument("Unknown " + preset.source + " preset '" + preset.id + "'");
        return value(found->parameters, found->state, selectionJson(preset, found->name));
    }

    void Presets::apply(const json::Value& value, const history::Options& options)
    {
        const auto next = StateSchema(definition).presetValue(value, "preset");
        const auto [values, fields] = settings(next);
        write(values, fields, json::write(next.at("preset")),
              options.label.empty() ? std::string("Apply preset") : options.label, options.enabled);
        manager.afterCommit([this] { endAudition(); });
    }

    Presets::Settings Presets::settings(const json::Value& value) const
    {
        Settings out;
        for (const auto index : definition.presetParameters)
            if (const auto plain =
                    parameterPlain(definition, index, value.at("parameters").at(definition.parameters[index].info.id)))
                out.parameters.emplace_back(index, *plain);
        for (const auto& [field, json] : value.at("state").asObject())
            out.state.emplace(field, json::write(json));
        return out;
    }

    // ── Auditions ────────────────────────────────────────────────────────────

    void Presets::startAudition(const PresetRef& preset, const void* owner)
    {
        const auto* found = find(preset);
        if (found == nullptr)
            throw std::invalid_argument("Unknown " + preset.source + " preset '" + preset.id + "'");
        if (! state.inEditorSession())
            throw std::invalid_argument("An audition needs an open editor");
        auto next = Audition { preset, found->name, read(preset) };
        Settings replaced { found->parameters, found->state };
        auditionOwner = owner;
        play(std::move(next), std::move(replaced));
    }

    void Presets::startAudition(const json::Value& value, std::optional<std::string> name, const void* owner)
    {
        auto next = Audition { std::nullopt, std::move(name), StateSchema(definition).presetValue(value, "preset") };
        if (! state.inEditorSession())
            throw std::invalid_argument("An audition needs an open editor");
        auto replaced = settings(next.value);
        auditionOwner = owner;
        play(std::move(next), std::move(replaced));
    }

    void Presets::play(Audition next, Settings replaced)
    {
        const auto same = playing && playing->ref == next.ref && playing->name == next.name
                          && json::write(playing->value) == json::write(next.value);
        if (same)
            return;
        std::erase_if(replaced.parameters, [&](const auto& entry)
                      { return definition.parameters[entry.first].info.access == parameters::Access::ReadOnly; });
        for (const auto index : definition.presetResetParameters)
            replaced.parameters.emplace_back(index, definition.parameters[index].info.defaultValue);
        for (const auto& field : definition.state)
            if (std::ranges::find(definition.presetResetState, field.name) != definition.presetResetState.end())
                replaced.state.insert_or_assign(field.name, field.defaultJson);
        playing = std::move(next);
        playedSettings = std::move(replaced);
        tellAudition();
    }

    void Presets::endAudition()
    {
        stopPlaying({});
    }

    void Presets::endAuditionOf(const void* owner)
    {
        if (auditionOwner == owner)
            endAudition();
    }

    void Presets::stopPlaying(std::vector<std::pair<std::size_t, double>> arriving)
    {
        if (! playing)
            return;
        playing.reset();
        auditionOwner = nullptr;
        playedSettings = { std::move(arriving), {} };
        tellAudition();
    }

    void Presets::tellAudition()
    {
        ++auditions;
        if (auditionChanged)
            auditionChanged();
    }

    void Presets::committed(const std::set<std::string>& ids, bool replayed)
    {
        if (! playing || (controllerWrites > 0 && ! replayed))
            return;
        const auto parameterId = [&](std::size_t index) { return "parameter:" + definition.parameters[index].info.id; };
        const bool replaces = std::ranges::any_of(playedSettings.parameters, [&](const auto& entry)
                                                  { return ids.contains(parameterId(entry.first)); })
                              || std::ranges::any_of(playedSettings.state, [&](const auto& entry)
                                                     { return ids.contains("state:" + entry.first); });
        if (! replaces)
            return;
        // The state's new values are with the processor already; the
        // parameters' come through the host.
        std::vector<std::pair<std::size_t, double>> arriving;
        for (std::size_t i = 0; i < definition.parameters.size(); ++i)
            if (ids.contains(parameterId(i)))
                arriving.emplace_back(i, parameters[i]->get());
        stopPlaying(std::move(arriving));
    }

    void Presets::followAudition(const std::optional<PresetRef>& previous, const std::optional<PresetRef>& renamed)
    {
        if (! playing || ! playing->ref || playing->ref->source != "user")
            return;
        const auto now = renamed && previous && *playing->ref == *previous ? *renamed : *playing->ref;
        const auto* found = find(now);
        if (found == nullptr)
        {
            endAudition();
            return;
        }
        play(Audition { now, found->name, read(now) }, Settings { found->parameters, found->state });
    }

    std::string Presets::auditionJson() const
    {
        if (! playing)
            return "null";
        auto out = json::Value::object();
        out.set("ref", playing->ref ? refJson(*playing->ref) : json::Value::null());
        out.set("name", playing->name ? json::Value::string(*playing->name) : json::Value::null());
        out.set("value", playing->value);
        return json::write(out);
    }

    std::string Presets::auditionMessage() const
    {
        if (! playing && playedSettings.parameters.empty())
            return "null";
        std::vector<json::Value> plain;
        plain.reserve(playedSettings.parameters.size());
        for (const auto& [index, number] : playedSettings.parameters)
            plain.push_back(
                json::Value::array({ json::Value::number(static_cast<double>(index)), json::Value::number(number) }));
        auto fields = json::Value::object();
        for (const auto& [field, json] : playedSettings.state)
            fields.set(field, parseStateJson(json));
        auto out = json::Value::object();
        out.set("parameters", json::Value::array(std::move(plain)));
        out.set("state", std::move(fields));
        out.set("settling", json::Value::boolean(! playing));
        return json::write(out);
    }

    std::string Presets::writeRef(const PresetRef& preset)
    {
        return json::write(refJson(preset));
    }

    bool Presets::matches(const Preset& preset) const
    {
        for (const auto& [parameter, plain] : preset.parameters)
        {
            if (definition.parameters[parameter].info.access == parameters::Access::ReadOnly)
                continue;
            const double current = parameters[parameter]->get();
            // Host automation carries 32-bit normalized values: a value that
            // round-trips through one is the preset's.
            if (current != plain && static_cast<float>(current) != static_cast<float>(plain))
                return false;
        }
        for (const auto& [field, json] : preset.state)
            if (state.get(field) != json)
                return false;
        return true;
    }

    std::string Presets::savedJson() const
    {
        return std::get<std::string>(manager.read(selection->id));
    }

    Presets::Selection Presets::snapshot() const
    {
        const auto saved = json::parse(savedJson());
        if (saved.isNull())
            return {};
        PresetRef ref { saved.at("source").asString(), saved.at("id").asString() };
        const auto* preset = find(ref);
        Selection out;
        out.name = preset != nullptr ? preset->name : saved.at("name").asString();
        out.modified = preset != nullptr && ! matches(*preset);
        out.missing = preset == nullptr;
        out.selected = std::move(ref);
        return out;
    }

    std::string Presets::snapshotJson() const
    {
        const auto current = snapshot();
        auto out = json::Value::object();
        out.set("selected", current.selected ? refJson(*current.selected) : json::Value::null());
        out.set("name", current.selected ? json::Value::string(current.name) : json::Value::null());
        out.set("modified", json::Value::boolean(current.modified));
        out.set("missing", json::Value::boolean(current.missing));
        return json::write(out);
    }

    void Presets::restored(const std::optional<std::string>& saved)
    {
        endAudition();
        // Not an edit: a restore clears History, and a new instance has none.
        if (saved)
        {
            selection->current = *saved;
            return;
        }
        selection->current = "null";
        for (const auto& preset : definition.presets)
            if (matches(preset))
            {
                selection->current = json::write(selectionJson({ "factory", preset.id }, preset.name));
                return;
            }
    }

    std::string Presets::operation(std::uint32_t which, std::string_view input)
    {
        switch (which)
        {
            case SOUNDOR_PRESETS_LIST:
                return json::write(list());
            case SOUNDOR_PRESETS_LOAD:
            {
                const auto request = parseRequest(input);
                load(readRef(request), requestOptions(request));
                return {};
            }
            case SOUNDOR_PRESETS_SELECTION:
                return snapshotJson();
            case SOUNDOR_PRESETS_SAVE:
            case SOUNDOR_PRESETS_OVERWRITE:
            case SOUNDOR_PRESETS_RENAME:
            case SOUNDOR_PRESETS_DELETE:
            case SOUNDOR_PRESETS_EXPORT:
            {
                const auto request = parseRequest(input);
                const auto* name = request.find("name");
                if (name != nullptr && ! name->isString())
                    throw std::invalid_argument("A preset name is a nonempty string");
                std::optional<std::string> metadata;
                if (const auto* given = request.find("metadata"))
                    metadata = json::write(*given);
                const auto answer = [](const PresetRef& preset) { return json::write(refJson(preset)); };
                if (which == SOUNDOR_PRESETS_SAVE)
                    return answer(save(name != nullptr ? name->asString() : std::string(), metadata));
                const auto preset = readRef(request);
                if (which == SOUNDOR_PRESETS_OVERWRITE)
                    return answer(
                        overwrite(preset, name != nullptr ? std::optional(name->asString()) : std::nullopt, metadata));
                if (which == SOUNDOR_PRESETS_RENAME)
                    return answer(rename(preset, name != nullptr ? name->asString() : std::string()));
                if (which == SOUNDOR_PRESETS_DELETE)
                {
                    remove(preset);
                    return {};
                }
                return json::write(json::Value::string(exportPreset(preset).text));
            }
            case SOUNDOR_PRESETS_CAPTURE:
                return json::write(capture());
            case SOUNDOR_PRESETS_READ:
                return json::write(read(readRef(parseRequest(input))));
            case SOUNDOR_PRESETS_APPLY:
            {
                const auto request = parseRequest(input);
                const auto* given = request.find("value");
                apply(given == nullptr ? json::Value::null() : *given, requestOptions(request));
                return {};
            }
            case SOUNDOR_PRESETS_AUDITION_START:
            {
                const auto request = parseRequest(input);
                const auto* given = request.find("value");
                if (given == nullptr)
                {
                    startAudition(readRef(request), nullptr);
                    return {};
                }
                const auto* name = request.find("name");
                if (name != nullptr && ! name->isString())
                    throw std::invalid_argument("expected audition options: { name?: string }");
                startAudition(*given, name != nullptr ? std::optional(name->asString()) : std::nullopt, nullptr);
                return {};
            }
            case SOUNDOR_PRESETS_AUDITION_STOP:
                endAudition();
                return {};
            case SOUNDOR_PRESETS_AUDITION:
                return auditionJson();
            default:
                throw std::invalid_argument("Unknown presets operation " + std::to_string(which));
        }
    }
} // namespace soundor::vst3
