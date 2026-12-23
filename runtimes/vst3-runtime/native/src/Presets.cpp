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

    std::string Presets::listJson() const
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
        return json::write(json::Value::array(std::move(items)));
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
        auto saved = refJson(preset);
        saved.set("name", json::Value::string(name));
        const auto text = json::write(saved);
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
            for (const auto index : definition.presetParameters)
                preset.parameters.emplace_back(index, parameters[index]->get());
            for (const auto& field : definition.presetState)
                preset.state.emplace(field, state.get(field));
        }
        if (text)
        {
            auto document = json::parse(*text);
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
        auto saved = refJson(preset);
        saved.set("name", json::Value::string(found->name));
        const auto text = json::write(saved);
        const auto load = [&]
        {
            const history::Options inner;
            for (const auto& [index, plain] : found->parameters)
                if (definition.parameters[index].info.access != parameters::Access::ReadOnly)
                    parameters[index]->set(plain, inner);
            for (const auto& [field, json] : found->state)
                state.set(field, json, inner);
            for (const auto index : definition.presetResetParameters)
                parameters[index]->set(definition.parameters[index].info.defaultValue, inner);
            for (const auto& field : definition.state)
                if (std::ranges::find(definition.presetResetState, field.name) != definition.presetResetState.end())
                    state.set(field.name, field.defaultJson, inner);
            manager.edit(selection->id, [&]() -> history::Value { return text; }, inner);
        };
        // One snapshot, applied together: one History entry when recorded.
        if (manager.inTransaction())
            load();
        else
            manager.transaction(label, load, options.enabled);
        loaded = preset;
        manager.afterCommit(
            [this]
            {
                if (const auto done = std::exchange(loaded, std::nullopt); done && presetLoaded)
                    presetLoaded(*done);
            });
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
                auto inferred = refJson({ "factory", preset.id });
                inferred.set("name", json::Value::string(preset.name));
                selection->current = json::write(inferred);
                return;
            }
    }

    std::string Presets::operation(std::uint32_t which, std::string_view input)
    {
        switch (which)
        {
            case SOUNDOR_PRESETS_LIST:
                return listJson();
            case SOUNDOR_PRESETS_LOAD:
            {
                json::Value request;
                try
                {
                    request = json::parse(input);
                }
                catch (const json::Error& error)
                {
                    throw std::invalid_argument(std::string("invalid preset request: ") + error.what());
                }
                history::Options options;
                options.enabled = false;
                if (const auto* recorded = request.isObject() ? request.find("history") : nullptr)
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
                load(readRef(request), options);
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
                json::Value request;
                try
                {
                    request = json::parse(input);
                }
                catch (const json::Error& error)
                {
                    throw std::invalid_argument(std::string("invalid preset request: ") + error.what());
                }
                if (! request.isObject())
                    throw std::invalid_argument("expected a request object");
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
            default:
                throw std::invalid_argument("Unknown presets operation " + std::to_string(which));
        }
    }
} // namespace soundor::vst3
