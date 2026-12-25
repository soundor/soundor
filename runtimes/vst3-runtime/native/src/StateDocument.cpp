#include "StateDocument.h"

#include <algorithm>
#include <cmath>
#include <numeric>
#include <stdexcept>

namespace soundor::vst3
{
    namespace
    {
        json::Value writer(const Plugin& plugin)
        {
            auto out = json::Value::object();
            out.set("id", json::Value::string(plugin.id));
            out.set("version", json::Value::string(plugin.version));
            return out;
        }
    } // namespace

    json::Value parameterJson(const parameters::Info& info, double plain)
    {
        switch (info.type)
        {
            case parameters::Type::Boolean:
                return json::Value::boolean(plain >= 0.5);
            case parameters::Type::Choice:
            {
                const auto index = static_cast<std::size_t>(
                    std::clamp<long long>(std::llround(plain), 0, static_cast<long long>(info.choices.size()) - 1));
                return json::Value::string(info.choices.empty() ? std::string() : info.choices[index].value);
            }
            default:
                return json::Value::number(std::isfinite(plain) ? plain : info.defaultValue);
        }
    }

    std::optional<double> parameterPlain(const Plugin& plugin, std::size_t index, const json::Value& value)
    {
        const auto& info = plugin.parameters[index].info;
        switch (info.type)
        {
            case parameters::Type::Boolean:
                return value.isBoolean() ? std::optional(value.asBoolean() ? 1.0 : 0.0) : std::nullopt;
            case parameters::Type::Choice:
                if (value.isString())
                    for (std::size_t option = 0; option < info.choices.size(); ++option)
                        if (info.choices[option].value == value.asString())
                            return static_cast<double>(option);
                return std::nullopt;
            default:
                if (! value.isNumber() || ! std::isfinite(value.asNumber()))
                    return std::nullopt;
                return plugin.constrain(index, value.asNumber());
        }
    }

    void restoreParameters(const Plugin& plugin, std::span<const std::size_t> indices, const json::Value* saved,
                           const std::string& prefix, std::vector<double>& out, RestoreReport& report)
    {
        const auto pathOf = [&](const std::string& id) { return prefix + "parameters." + id; };
        if (saved != nullptr)
            for (const auto& [id, value] : saved->asObject())
            {
                static_cast<void>(value);
                const auto index = plugin.indexOf(std::string_view(id));
                if (! index || std::ranges::find(indices, *index) == indices.end())
                    report.ignored.push_back(pathOf(id));
            }
        for (const auto i : indices)
        {
            const auto& info = plugin.parameters[i].info;
            const auto* value = saved == nullptr ? nullptr : saved->find(info.id);
            if (value == nullptr)
            {
                report.replace(pathOf(info.id), "missing");
                continue;
            }
            const auto plain = parameterPlain(plugin, i, *value);
            if (! plain)
            {
                report.replace(pathOf(info.id), info.type == parameters::Type::Choice && value->isString()
                                                    ? "unknown value"
                                                    : "wrong type");
                continue;
            }
            out[i] = *plain;
            if (info.type == parameters::Type::Boolean || info.type == parameters::Type::Choice)
                continue;
            const double number = value->asNumber();
            if (number < info.min || number > info.max)
            {
                report.replace(pathOf(info.id), "out of range");
                continue;
            }
            // A float32 parameter's value as it is held: a document
            // written with more digits than a float32 has is on the grid.
            const double held =
                info.type == parameters::Type::Float32 ? static_cast<double>(static_cast<float>(number)) : number;
            if (plugin.constrain(i, held) != held)
                report.replace(pathOf(info.id), "off the step grid");
        }
    }

    std::string writeStateDocument(const Plugin& plugin, const StateSchema& schema, std::span<const double> parameters,
                                   const std::map<std::string, std::string>& state, std::string_view preset)
    {
        auto values = json::Value::object();
        for (std::size_t i = 0; i < plugin.parameters.size() && i < parameters.size(); ++i)
            values.set(plugin.parameters[i].info.id, parameterJson(plugin.parameters[i].info, parameters[i]));
        auto document = json::Value::object();
        document.set("version", json::Value::integer(1));
        document.set("kind", json::Value::string("project"));
        document.set("schema", json::Value::unsignedInteger(plugin.schemaVersion));
        document.set("plugin", writer(plugin));
        if (! preset.empty())
            document.set("preset", json::parse(preset));
        document.set("parameters", std::move(values));
        document.set("state", schema.write(state));
        auto text = json::write(document);
        if (text.size() > maxSnapshotBytes)
            throw std::length_error("Soundor snapshot exceeds 8 MiB");
        return text;
    }

    std::optional<std::string> savedPresetSelection(const json::Value& value)
    {
        if (value.isNull())
            return "null";
        if (! value.isObject())
            return std::nullopt;
        const auto* source = value.find("source");
        const auto* id = value.find("id");
        const auto* name = value.find("name");
        if (source == nullptr || ! source->isString()
            || (source->asString() != "factory" && source->asString() != "user") || id == nullptr || ! id->isString()
            || id->asString().empty() || name == nullptr || ! name->isString())
            return std::nullopt;
        auto out = json::Value::object();
        out.set("source", *source);
        out.set("id", *id);
        out.set("name", *name);
        return json::write(out);
    }

    StateDocument defaultStateDocument(const Plugin& plugin, const StateSchema& schema)
    {
        StateDocument out;
        for (const auto& parameter : plugin.parameters)
            out.parameters.push_back(parameter.info.defaultValue);
        out.state = schema.defaults(StateSchema::Scope::Saved);
        return out;
    }

    std::uint32_t documentSchema(const json::Value& document)
    {
        const auto* stamp = document.find("schema");
        if (stamp == nullptr)
            return 1;
        constexpr double largest = 9007199254740991.0; // the largest integer a JavaScript number holds
        const double value = stamp->isNumber() ? stamp->asNumber() : 0;
        if (! stamp->isNumber() || ! std::isfinite(value) || std::trunc(value) != value || value < 1 || value > largest)
            throw std::invalid_argument("invalid Soundor snapshot schema version");
        // Any version beyond the plugin's is newer: one past 32 bits is too.
        return static_cast<std::uint32_t>(std::min(value, 4294967295.0));
    }

    namespace
    {
        json::Value parseDocument(std::string_view text, std::string_view kind = "project")
        {
            if (text.empty() || text.size() > maxSnapshotBytes)
                throw std::invalid_argument("invalid Soundor snapshot size");
            json::Value document;
            try
            {
                document = parseStateJson(text);
            }
            catch (const json::Error& error)
            {
                throw std::invalid_argument(std::string("invalid Soundor snapshot: ") + error.what());
            }
            if (! document.isObject())
                throw std::invalid_argument("invalid Soundor snapshot: expected an object");
            const auto* version = document.find("version");
            if (version == nullptr || version->asInt64() != 1)
                throw std::invalid_argument("unsupported Soundor snapshot version");
            const auto* stamp = document.find("kind");
            if (stamp != nullptr
                && (! stamp->isString() || (stamp->asString() != "project" && stamp->asString() != "preset")))
                throw std::invalid_argument("unsupported Soundor snapshot kind");
            const std::string_view found = stamp == nullptr ? "project" : std::string_view(stamp->asString());
            if (found != kind)
                throw std::invalid_argument(found == "preset"
                                                ? "a preset document is not a saved instance: load it as a preset"
                                                : "this is not a preset file");
            return document;
        }
    } // namespace

    namespace
    {
        // The `preset` values in the document's state written with an earlier
        // schema, each rewritten from its own version.
        void migratePresets(const StateSchema& schema, json::Value& document, const Migrate& migrate,
                            RestoreReport& report)
        {
            if (! document.isObject())
                return;
            for (auto& [name, state] : document.asObject())
            {
                if (name != "state")
                    continue;
                for (const auto& stale : schema.stalePresets(state))
                {
                    const auto failed = [&](std::string why)
                    {
                        report.replace(stale.path, "not migrated");
                        report.unmigrated.emplace_back(stale.path, std::move(why));
                    };
                    auto migration = migrate(stale.from, json::write(*stale.value));
                    if (migration.outcome == processor::Migration::Outcome::Failed)
                        failed(std::move(migration.text));
                    else if (migration.outcome == processor::Migration::Outcome::Migrated)
                        try
                        {
                            auto next = parseDocument(migration.text, "preset");
                            if (! StateSchema::isPresetDocument(next))
                                throw std::invalid_argument("invalid parameters or state");
                            *stale.value = std::move(next);
                        }
                        catch (const std::invalid_argument& error)
                        {
                            failed(std::string("migrate returned no preset document: ") + error.what());
                        }
                }
            }
        }

        StateDocument readDocument(const Plugin& plugin, const StateSchema& schema, std::string_view text,
                                   const Migrate& migrate, std::string_view kind, json::Value* raw)
        {
            auto document = parseDocument(text, kind);
            if (kind == "preset")
            {
                const auto* writtenBy = document.find("plugin");
                const auto* id = writtenBy != nullptr && writtenBy->isObject() ? writtenBy->find("id") : nullptr;
                if (id == nullptr || ! id->isString() || id->asString() != plugin.id)
                    throw std::invalid_argument(
                        "this preset belongs to another plugin"
                        + (id != nullptr && id->isString() ? " ('" + id->asString() + "')" : std::string()));
            }
            if (raw != nullptr)
                *raw = document;
            auto out = defaultStateDocument(plugin, schema);
            auto& report = out.report;
            report.savedVersion = documentSchema(document);
            report.currentVersion = plugin.schemaVersion;
            report.preserved = report.savedVersion > report.currentVersion;
            if (report.savedVersion < report.currentVersion && migrate)
            {
                auto migration = migrate(report.savedVersion, text);
                if (migration.outcome == processor::Migration::Outcome::Failed)
                    report.migrationError = std::move(migration.text);
                else if (migration.outcome == processor::Migration::Outcome::Migrated)
                    try
                    {
                        document = parseDocument(migration.text, kind);
                        report.migrated = true;
                    }
                    catch (const std::invalid_argument& error)
                    {
                        report.migrationError = std::string("migrate returned no Soundor document: ") + error.what();
                    }
            }
            if (migrate)
                migratePresets(schema, document, migrate, report);
            const auto* saved = document.find("parameters");
            if (saved != nullptr && ! saved->isObject())
                throw std::invalid_argument("parameters: expected an object");
            std::vector<std::size_t> every(plugin.parameters.size());
            std::iota(every.begin(), every.end(), std::size_t { 0 });
            restoreParameters(plugin, every, saved, {}, out.parameters, report);
            out.state = schema.read(document.find("state"), report);
            if (const auto* preset = document.find("preset"))
                out.preset = savedPresetSelection(*preset);
            return out;
        }
    } // namespace

    StateDocument readStateDocument(const Plugin& plugin, const StateSchema& schema, std::string_view text,
                                    const Migrate& migrate)
    {
        auto out = readDocument(plugin, schema, text, migrate, "project", nullptr);
        for (const auto& field : plugin.state)
            if (field.lifetime != Lifetime::Persistent
                && std::ranges::find(plugin.presetResetState, field.name) != plugin.presetResetState.end())
                out.state.insert_or_assign(field.name, field.defaultJson);
        return out;
    }

    PresetDocument readPresetDocument(const Plugin& plugin, const StateSchema& schema, std::string_view text,
                                      const Migrate& migrate)
    {
        json::Value raw;
        auto read = readDocument(plugin, schema, text, migrate, "preset", &raw);
        PresetDocument out;
        if (const auto* name = raw.find("name"); name != nullptr && name->isString())
            out.name = name->asString();
        if (const auto* metadata = raw.find("metadata"); metadata != nullptr && metadata->isObject())
            out.metadata = json::write(*metadata);
        for (const auto index : plugin.presetParameters)
            out.parameters.emplace_back(index, read.parameters[index]);
        for (const auto& field : plugin.presetState)
            if (const auto value = read.state.find(field); value != read.state.end())
                out.state.emplace(field, value->second);
        return out;
    }

    std::string writePresetDocument(const Plugin& plugin, const StateSchema& schema, std::string_view name,
                                    std::string_view metadata,
                                    std::span<const std::pair<std::size_t, double>> parameters,
                                    const std::map<std::string, std::string>& state)
    {
        auto document = json::Value::object();
        document.set("version", json::Value::integer(1));
        document.set("kind", json::Value::string("preset"));
        document.set("schema", json::Value::unsignedInteger(plugin.schemaVersion));
        document.set("plugin", writer(plugin));
        document.set("name", json::Value::string(std::string(name)));
        document.set("metadata", json::parse(metadata.empty() ? std::string_view("{}") : metadata));
        auto values = json::Value::object();
        for (const auto& [index, plain] : parameters)
            values.set(plugin.parameters[index].info.id, parameterJson(plugin.parameters[index].info, plain));
        document.set("parameters", std::move(values));
        auto fields = json::Value::object();
        for (const auto& [field, value] : state)
            fields.set(field, parseStateJson(value));
        document.set("state", std::move(fields));
        auto text = json::write(document);
        if (text.size() > maxSnapshotBytes)
            throw std::length_error("Soundor preset exceeds 8 MiB");
        static_cast<void>(schema);
        return text;
    }
} // namespace soundor::vst3
