#include "StateDocument.h"

#include <algorithm>
#include <cmath>
#include <stdexcept>

namespace soundor::vst3
{
    std::string writeStateDocument(const Plugin& plugin, const StateSchema& schema, std::span<const double> parameters,
                                   const std::map<std::string, std::string>& state, std::string_view preset)
    {
        auto values = json::Value::object();
        for (std::size_t i = 0; i < plugin.parameters.size() && i < parameters.size(); ++i)
        {
            const auto& info = plugin.parameters[i].info;
            const double plain = parameters[i];
            switch (info.type)
            {
                case parameters::Type::Boolean:
                    values.set(info.id, json::Value::boolean(plain >= 0.5));
                    break;
                case parameters::Type::Choice:
                {
                    const auto index = static_cast<std::size_t>(
                        std::clamp<long long>(std::llround(plain), 0, static_cast<long long>(info.choices.size()) - 1));
                    values.set(info.id,
                               json::Value::string(info.choices.empty() ? std::string() : info.choices[index].value));
                    break;
                }
                default:
                    values.set(info.id, json::Value::number(std::isfinite(plain) ? plain : info.defaultValue));
            }
        }
        auto document = json::Value::object();
        document.set("version", json::Value::integer(1));
        document.set("kind", json::Value::string("project"));
        document.set("schema", json::Value::unsignedInteger(plugin.schemaVersion));
        auto writer = json::Value::object();
        writer.set("id", json::Value::string(plugin.id));
        writer.set("version", json::Value::string(plugin.version));
        document.set("plugin", std::move(writer));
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
        out.state = schema.defaults();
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
        json::Value parseDocument(std::string_view text)
        {
            if (text.empty() || text.size() > maxSnapshotBytes)
                throw std::invalid_argument("invalid Soundor snapshot size");
            json::Value document;
            try
            {
                document = json::parse(text);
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
            if (const auto* kind = document.find("kind"))
            {
                if (! kind->isString() || (kind->asString() != "project" && kind->asString() != "preset"))
                    throw std::invalid_argument("unsupported Soundor snapshot kind");
                if (kind->asString() == "preset")
                    throw std::invalid_argument("a preset document is not a saved instance: load it as a preset");
            }
            return document;
        }
    } // namespace

    StateDocument readStateDocument(const Plugin& plugin, const StateSchema& schema, std::string_view text,
                                    const Migrate& migrate)
    {
        auto document = parseDocument(text);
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
                    document = parseDocument(migration.text);
                    report.migrated = true;
                }
                catch (const std::invalid_argument& error)
                {
                    report.migrationError = std::string("migrate returned no Soundor document: ") + error.what();
                }
        }
        const auto* saved = document.find("parameters");
        if (saved != nullptr && ! saved->isObject())
            throw std::invalid_argument("parameters: expected an object");
        if (saved != nullptr)
            for (const auto& [id, value] : saved->asObject())
            {
                static_cast<void>(value);
                if (! plugin.indexOf(std::string_view(id)))
                    report.ignored.push_back("parameters." + id);
            }
        for (std::size_t i = 0; i < plugin.parameters.size(); ++i)
        {
            const auto& info = plugin.parameters[i].info;
            const auto where = "parameters." + info.id;
            const auto* value = saved == nullptr ? nullptr : saved->find(info.id);
            if (value == nullptr)
            {
                report.replace(where, "missing");
                continue;
            }
            switch (info.type)
            {
                case parameters::Type::Boolean:
                    if (value->isBoolean())
                        out.parameters[i] = value->asBoolean() ? 1.0 : 0.0;
                    else
                        report.replace(where, "wrong type");
                    break;
                case parameters::Type::Choice:
                {
                    if (! value->isString())
                    {
                        report.replace(where, "wrong type");
                        break;
                    }
                    bool found = false;
                    for (std::size_t option = 0; option < info.choices.size(); ++option)
                        if (info.choices[option].value == value->asString())
                        {
                            out.parameters[i] = static_cast<double>(option);
                            found = true;
                        }
                    if (! found)
                        report.replace(where, "unknown value");
                    break;
                }
                default:
                {
                    if (! value->isNumber() || ! std::isfinite(value->asNumber()))
                    {
                        report.replace(where, "wrong type");
                        break;
                    }
                    const double number = value->asNumber();
                    out.parameters[i] = plugin.constrain(i, number);
                    if (number < info.min || number > info.max)
                    {
                        report.replace(where, "out of range");
                        break;
                    }
                    // A float32 parameter's value as it is held: a document
                    // written with more digits than a float32 has is on the grid.
                    const double held = info.type == parameters::Type::Float32
                                            ? static_cast<double>(static_cast<float>(number))
                                            : number;
                    if (plugin.constrain(i, held) != held)
                        report.replace(where, "off the step grid");
                }
            }
        }
        out.state = schema.read(document.find("state"), report);
        if (const auto* preset = document.find("preset"))
            out.preset = savedPresetSelection(*preset);
        return out;
    }
} // namespace soundor::vst3
