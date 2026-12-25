// Values of the `preset` state type (StateSchema's part of them): a copy of
// what presets carry, as the preset document it is saved as. The rules are
// @soundor/core's (state.ts): set, a value is checked strictly; saved, it is
// read as far as it fits, as a preset file is.

#include "State.h"
#include "StateDocument.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <stdexcept>
#include <string_view>

namespace soundor::vst3
{
    namespace
    {
        [[noreturn]] void invalid(std::string_view path, const std::string& what)
        {
            throw std::invalid_argument(std::string(path) + ": " + what);
        }

        bool isVersionOne(const json::Value* value)
        {
            return value != nullptr && value->isNumber() && value->asNumber() == 1;
        }

        bool isPresetKind(const json::Value* value)
        {
            return value != nullptr && value->isString() && value->asString() == "preset";
        }

        json::Value envelope(const Plugin& plugin, json::Value selection, json::Value parameters, json::Value state)
        {
            return json::Value::object({
                { "version", json::Value::integer(1) },
                { "kind", json::Value::string("preset") },
                { "schema", json::Value::unsignedInteger(plugin.schemaVersion) },
                { "preset", std::move(selection) },
                { "parameters", std::move(parameters) },
                { "state", std::move(state) },
            });
        }
    } // namespace

    bool StateSchema::carried(const StateField& candidate) const
    {
        return std::ranges::find(definition.presetState, candidate.name) != definition.presetState.end();
    }

    json::Value StateSchema::presetValue(const json::Value& value, std::string_view path) const
    {
        if (! value.isObject())
            invalid(path, "expected a preset value");
        const std::string base(path);
        static constexpr std::array<std::string_view, 6> members { "version", "kind",       "schema",
                                                                   "preset",  "parameters", "state" };
        for (const auto& [key, member] : value.asObject())
        {
            static_cast<void>(member);
            if (std::ranges::find(members, key) == members.end())
                invalid(std::string(base).append(".").append(key), "not part of a preset value");
        }
        const auto* version = value.find("version");
        const auto* kind = value.find("kind");
        if ((version != nullptr && ! isVersionOne(version)) || (kind != nullptr && ! isPresetKind(kind)))
            invalid(path, "expected a preset value");
        if (const auto* schema = value.find("schema");
            schema != nullptr
            && (! schema->isNumber() || schema->asNumber() != static_cast<double>(definition.schemaVersion)))
            invalid(base + ".schema", "a value of schema " + json::write(*schema) + ", and the plugin's is "
                                          + std::to_string(definition.schemaVersion));
        const auto* preset = value.find("preset");
        const auto selection = savedPresetSelection(preset == nullptr ? json::Value::null() : *preset);
        if (! selection)
            invalid(base + ".preset", "expected { source, id, name } or null");
        const auto section = [&](const char* name)
        {
            const auto* found = value.find(name);
            if (found != nullptr && ! found->isObject())
                invalid(base + "." + name, "expected an object");
            return found;
        };

        const auto* savedParameters = section("parameters");
        if (savedParameters != nullptr)
            for (const auto& [id, given] : savedParameters->asObject())
            {
                static_cast<void>(given);
                const auto index = definition.indexOf(std::string_view(id));
                if (! index
                    || std::ranges::find(definition.presetParameters, *index) == definition.presetParameters.end())
                    invalid(std::string(base).append(".parameters.").append(id), "not a parameter presets carry");
            }
        auto parameters = json::Value::object();
        for (const auto index : definition.presetParameters)
        {
            const auto& info = definition.parameters[index].info;
            double plain = info.defaultValue;
            if (const auto* given = savedParameters == nullptr ? nullptr : savedParameters->find(info.id))
            {
                const auto read = parameterPlain(definition, index, *given);
                if (! read)
                    invalid(base + ".parameters." + info.id, "invalid value");
                plain = *read;
            }
            parameters.set(info.id, parameterJson(info, plain));
        }

        const auto* savedState = section("state");
        if (savedState != nullptr)
            for (const auto& [name, given] : savedState->asObject())
            {
                static_cast<void>(given);
                if (const auto index = indexOf(name); ! index || ! carried(fields[*index]))
                    invalid(std::string(base).append(".state.").append(name), "not a state field presets carry");
            }
        auto state = json::Value::object();
        for (const auto& field : fields)
        {
            if (! carried(field))
                continue;
            const auto* given = savedState == nullptr ? nullptr : savedState->find(field.name);
            state.set(field.name, given == nullptr ? parseStateJson(field.defaultJson)
                                                   : fieldValue(field, *given, base + ".state." + field.name));
        }
        return envelope(definition, json::parse(*selection), std::move(parameters), std::move(state));
    }

    bool StateSchema::isPresetDocument(const json::Value& value)
    {
        if (! value.isObject() || ! isVersionOne(value.find("version")) || ! isPresetKind(value.find("kind")))
            return false;
        for (const auto* name : { "parameters", "state" })
            if (const auto* section = value.find(name); section != nullptr && ! section->isObject())
                return false;
        try
        {
            static_cast<void>(documentSchema(value));
        }
        catch (const std::invalid_argument&)
        {
            return false;
        }
        return true;
    }

    std::optional<json::Value> StateSchema::repairPreset(const json::Value& value, const std::string& path,
                                                         RestoreReport& report) const
    {
        if (! isPresetDocument(value))
            return std::nullopt;
        const auto prefix = path + ".";
        std::vector<double> plain;
        plain.reserve(definition.parameters.size());
        for (const auto& parameter : definition.parameters)
            plain.push_back(parameter.info.defaultValue);
        restoreParameters(definition, definition.presetParameters, value.find("parameters"), prefix, plain, report);
        auto parameters = json::Value::object();
        for (const auto index : definition.presetParameters)
        {
            const auto& info = definition.parameters[index].info;
            parameters.set(info.id, parameterJson(info, plain[index]));
        }
        auto state = json::Value::object();
        for (auto& [field, restored] : readFields(value.find("state"), report, prefix,
                                                  [&](const StateField& candidate) { return carried(candidate); }))
            state.set(field->name, std::move(restored));
        const auto* preset = value.find("preset");
        const auto selection = preset == nullptr ? std::nullopt : savedPresetSelection(*preset);
        return envelope(definition, selection ? json::parse(*selection) : json::Value::null(), std::move(parameters),
                        std::move(state));
    }

    void StateSchema::collectPresets(const json::Value& type, json::Value& value, const std::string& path,
                                     std::vector<StalePreset>& out) const
    {
        const auto kind = type.stringOr("kind");
        if (kind == "nullable")
            collectPresets(type.at("inner"), value, path, out);
        else if (kind == "array" && value.isArray())
        {
            auto& items = value.asArray();
            for (std::size_t i = 0; i < items.size(); ++i)
                collectPresets(type.at("element"), items[i], path + "[" + std::to_string(i) + "]", out);
        }
        else if (kind == "declared" && value.isObject())
        {
            const auto* declaration = declaredType(type.at("name").asString());
            if (declaration == nullptr || declaration->stringOr("kind") != "struct")
                return;
            for (const auto& field : declaration->at("fields").asArray())
                for (auto& [name, member] : value.asObject())
                    if (name == field.at("name").asString())
                        collectPresets(field.at("type"), member, std::string(path).append(".").append(name), out);
        }
        else if (kind == "preset" && isPresetDocument(value))
            if (const auto from = documentSchema(value); from < definition.schemaVersion)
                out.push_back({ path, from, &value });
    }

    std::vector<StateSchema::StalePreset> StateSchema::stalePresets(json::Value& state) const
    {
        std::vector<StalePreset> out;
        if (! state.isObject())
            return out;
        for (const auto& field : fields)
            if (field.lifetime == Lifetime::Persistent)
                for (auto& [name, value] : state.asObject())
                    if (name == field.name)
                        collectPresets(field.type, value, "state." + name, out);
        return out;
    }
} // namespace soundor::vst3
