#include "Presets.h"

#include <soundor/processor/RustControllerAbi.h>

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
    } // namespace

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
        items.reserve(definition.presets.size());
        for (const auto& preset : definition.presets)
        {
            auto item = json::Value::object();
            item.set("ref", refJson({ "factory", preset.id }));
            item.set("name", json::Value::string(preset.name));
            item.set("metadata", json::parse(preset.metadata));
            items.push_back(std::move(item));
        }
        return json::write(json::Value::array(std::move(items)));
    }

    const Preset* Presets::find(const PresetRef& preset) const
    {
        if (preset.source != "factory")
            return nullptr;
        for (const auto& candidate : definition.presets)
            if (candidate.id == preset.id)
                return &candidate;
        return nullptr;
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
            manager.edit(selection->id, [&]() -> history::Value { return text; }, inner);
        };
        // One snapshot, applied together: one History entry when recorded.
        if (manager.inTransaction())
            load();
        else
            manager.transaction(label, load, options.enabled);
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
            default:
                throw std::invalid_argument("Unknown presets operation " + std::to_string(which));
        }
    }
} // namespace soundor::vst3
