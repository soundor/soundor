// The adapter's parts that need no host: the expression interpreter
// (against @soundor/expression's corpus and its JavaScript results), the
// descriptor's parameter behaviour, persistent state and saved documents.
// The VST3 classes are tested through a real plugin in a real host
// (tests/plugin.test.ts) and pluginval.

#define DOCTEST_CONFIG_IMPLEMENT_WITH_MAIN
#include "Descriptor.h"
#include "Expression.h"
#include "ParameterHost.h"
#include "PresetFolder.h"
#include "Presets.h"
#include "State.h"
#include "StateDocument.h"

#include <soundor/json/Json.h>

#include <doctest/doctest.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <limits>
#include <map>
#include <optional>
#include <random>
#include <sstream>
#include <stdexcept>
#include <string>

using namespace soundor::vst3;
namespace json = soundor::json;

namespace
{
    // An optional the test needs: its value, or the test case fails.
    template <typename T>
    T present(const std::optional<T>& value)
    {
        if (! value)
            throw std::runtime_error("an expected value is absent");
        return *value;
    }

    std::string readFile(const char* path)
    {
        std::ifstream in(path, std::ios::binary);
        std::stringstream text;
        text << in.rdbuf();
        return text.str();
    }

    // A corpus value (expression-corpus.ts's encode()) as the interpreter's.
    expression::Value decode(const expression::Type& type, const json::Value& value)
    {
        expression::Value out;
        if (value.isNull())
        {
            out.null = true;
            return out;
        }
        using expression::Base;
        switch (type.base)
        {
            case Base::Boolean:
                out.b = value.asBoolean();
                return out;
            case Base::String:
                out.s = value.asString();
                return out;
            case Base::Float32:
            case Base::Float64:
            {
                double number = 0;
                if (value.asString() == "NaN")
                    number = std::numeric_limits<double>::quiet_NaN();
                else
                {
                    const auto bits = std::stoull(value.asString().substr(2), nullptr, 16);
                    std::memcpy(&number, &bits, sizeof number);
                }
                if (type.base == Base::Float32)
                    out.f = static_cast<float>(number);
                else
                    out.d = number;
                return out;
            }
            default:
                break;
        }
        const auto number = value.isString() ? json::Value::numberText(value.asString()) : value;
        if (expression::isSigned(type.base))
            out.i = present(number.asInt64());
        else
            out.u = present(number.asUint64());
        return out;
    }

    // An interpreter result as the corpus encodes it.
    json::Value encode(const expression::Type& type, const expression::Value& value)
    {
        using expression::Base;
        if (type.nullable && value.null)
            return json::Value::null();
        switch (type.base)
        {
            case Base::Boolean:
                return json::Value::boolean(value.b);
            case Base::String:
                return json::Value::string(value.s);
            case Base::Float32:
            case Base::Float64:
            {
                const double number = type.base == Base::Float32 ? static_cast<double>(value.f) : value.d;
                if (std::isnan(number))
                    return json::Value::string("NaN");
                std::uint64_t bits = 0;
                std::memcpy(&bits, &number, sizeof bits);
                char buffer[32];
                std::snprintf(buffer, sizeof buffer, "0x%016llx", static_cast<unsigned long long>(bits));
                return json::Value::string(buffer);
            }
            case Base::Int64:
                return json::Value::string(std::to_string(value.i));
            case Base::Uint64:
                return json::Value::string(std::to_string(value.u));
            default:
                return expression::isSigned(type.base) ? json::Value::integer(value.i)
                                                       : json::Value::unsignedInteger(value.u);
        }
    }

    // A descriptor of one plugin, as descriptor.ts writes one (abridged: the
    // parameter's behaviour is a linear mapping written by hand).
    std::string descriptor()
    {
        return readFile(SOUNDOR_VST3_TEST_DESCRIPTOR);
    }

    // The same descriptor with copies of its first parameter, `count` in all.
    std::string descriptorWithParameters(std::size_t count)
    {
        auto root = json::parse(descriptor());
        auto parameters = root.at("parameters").asArray();
        const auto original = parameters.front();
        parameters.reserve(count);
        while (parameters.size() < count)
        {
            const auto index = parameters.size();
            auto parameter = original;
            parameter.set("id", json::Value::string("many" + std::to_string(index)));
            parameter.set("vstId", json::Value::unsignedInteger(1000000000 + index));
            parameters.push_back(std::move(parameter));
        }
        root.set("parameters", json::Value::array(std::move(parameters)));
        return json::write(root);
    }
} // namespace

TEST_CASE("expressions: the interpreter computes @soundor/expression's corpus bit for bit")
{
    const auto corpus =
        json::parse(readFile(SOUNDOR_VST3_EXPRESSION_CORPUS), { 64, 10000000, std::size_t { 64 } * 1024 * 1024 });
    std::size_t checked = 0;
    for (const auto& test : corpus.at("cases").asArray())
    {
        const auto& name = test.at("name").asString();
        std::vector<expression::Expression::Input> inputs;
        for (const auto& input : test.at("inputs").asArray())
            inputs.push_back({ input.at("name").asString(), expression::parseType(input.at("type").asString()) });
        const auto compiled = expression::Expression::compile(test.at("expression"), inputs);
        for (const auto& sample : test.at("samples").asArray())
        {
            std::vector<expression::Value> values;
            const auto& given = sample.at("values").asArray();
            for (std::size_t i = 0; i < inputs.size(); ++i)
                values.push_back(decode(inputs[i].type, given[i]));
            const auto result = compiled.evaluate(values.data(), values.size());
            INFO(name << " " << json::write(sample.at("values")));
            CHECK(json::write(encode(compiled.type(), result)) == json::write(sample.at("result")));
            ++checked;
        }
    }
    CHECK(checked > 150);
}

TEST_CASE("expressions: refused trees")
{
    const auto input = json::parse(R"({"kind":"input","type":"float64","name":"x"})");
    CHECK_THROWS_AS(static_cast<void>(expression::Expression::compile(input, {})), json::Error);
    const auto unknown = json::parse(R"({"kind":"lambda","type":"float64"})");
    CHECK_THROWS_AS(static_cast<void>(expression::Expression::compile(unknown, {})), json::Error);
}

TEST_CASE("descriptor: parameters' behaviour, ids, buses, state and presets")
{
    const auto plugin = parseDescriptor(descriptor());
    REQUIRE(plugin->parameters.size() == 3);
    CHECK(plugin->name == "Test");
    // 0102030405060708090A0B0C0D0E0F10: on Windows, a GUID's layout (the
    // first three groups little-endian), as the SDK keeps it there.
#ifdef _WIN32
    const ClassId processor { 0x04, 0x03, 0x02, 0x01, 0x06, 0x05, 0x08, 0x07,
                              0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x0E, 0x0F, 0x10 };
#else
    const ClassId processor { 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08,
                              0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x0E, 0x0F, 0x10 };
#endif
    CHECK(plugin->processorCid == processor);
    CHECK(plugin->controllerCid[15] == 0xAB);
    CHECK(plugin->inputs.size() == 1);
    CHECK(plugin->layouts.size() == 2);
    CHECK(plugin->midiInput);
    // gain: 0..2, linear.
    CHECK(plugin->toValue(0, 0.5) == doctest::Approx(1.0));
    CHECK(plugin->toNormalized(0, 1.5) == doctest::Approx(0.75));
    CHECK(plugin->constrain(0, 9) == doctest::Approx(2.0));
    CHECK(plugin->format(0, 1.25) == "1.25 x");
    CHECK(plugin->parse(0, "0.5") == doctest::Approx(0.5));
    CHECK_FALSE(plugin->parse(0, "loud").has_value());
    CHECK(plugin->indexOf(std::uint32_t { 3165055 }) == std::optional<std::size_t>(0));
    CHECK(plugin->indexOf(std::string_view("on")) == std::optional<std::size_t>(1));
    CHECK(plugin->presets.size() == 1);
    CHECK(plugin->presetParameters == std::vector<std::size_t> { 0, 1 });
    CHECK(plugin->presetResetParameters == std::vector<std::size_t> { 2 });
    CHECK(plugin->presetResetState == std::vector<std::string> { "mode", "solo" });
    const auto lifetime = [&](std::string_view name)
    { return std::ranges::find(plugin->state, name, &StateField::name)->lifetime; };
    CHECK(lifetime("mode") == Lifetime::Persistent);
    CHECK(lifetime("scratch") == Lifetime::Instance);
    CHECK(lifetime("solo") == Lifetime::Editor);
    CHECK_THROWS_AS(static_cast<void>(parseDescriptor(R"({"format":2})")), json::Error);
}

TEST_CASE("descriptor: a plugin with many parameters")
{
    // Past what json::parse() takes by default, in values and in bytes.
    const json::Limits defaults;
    constexpr std::size_t count = 3000;
    const auto text = descriptorWithParameters(count);
    CHECK(text.size() > defaults.bytes);
    CHECK_THROWS_AS(static_cast<void>(json::parse(text, { .bytes = text.size() })), json::Error);

    const auto plugin = parseDescriptor(text);
    REQUIRE(plugin->parameters.size() == count);
    CHECK(plugin->toValue(count - 1, 0.5) == doctest::Approx(1.0));
}

TEST_CASE("descriptor: the deepest expression the config accepts")
{
    // 128 levels, each a concat, the kind that nests the most JSON.
    auto format = json::parse(R"({"kind":"literal","type":"string","value":"deep"})");
    for (int level = 0; level < 128; ++level)
    {
        auto outer = json::parse(R"({"kind":"concat","type":"string"})");
        outer.set("operands", json::Value::array({ std::move(format) }));
        format = std::move(outer);
    }
    auto root = json::parse(descriptor());
    auto parameters = root.at("parameters").asArray();
    auto semantics = parameters.front().at("semantics");
    semantics.set("format", std::move(format));
    parameters.front().set("semantics", std::move(semantics));
    root.set("parameters", json::Value::array(std::move(parameters)));

    const auto plugin = parseDescriptor(json::write(root));
    CHECK(plugin->format(0, 1) == "deep");
}

TEST_CASE("state: canonical values by type, the audio snapshot, documents")
{
    const auto plugin = parseDescriptor(descriptor());
    const StateSchema schema(*plugin);
    const auto level = present(schema.indexOf("level"));
    const auto seed = present(schema.indexOf("seed"));
    const auto band = present(schema.indexOf("band"));
    const auto steps = present(schema.indexOf("steps"));
    CHECK(schema.canonical(level, std::string_view("0.1")) == "0.10000000149011612");
    CHECK(schema.canonical(seed, std::string_view("\"18446744073709551615\"")) == "\"18446744073709551615\"");
    CHECK_THROWS_AS(static_cast<void>(schema.canonical(seed, std::string_view("\"007\""))), std::invalid_argument);
    CHECK_THROWS_AS(static_cast<void>(schema.canonical(seed, std::string_view("7"))), std::invalid_argument);
    // Struct fields in declared order; an enum's values; nullable.
    CHECK(schema.canonical(band, std::string_view(R"({"shape":"saw","gain":2})")) == R"({"gain":2,"shape":"saw"})");
    CHECK_THROWS_AS(static_cast<void>(schema.canonical(band, std::string_view(R"({"gain":2,"shape":"noise"})"))),
                    std::invalid_argument);
    CHECK_THROWS_AS(static_cast<void>(schema.canonical(band, std::string_view(R"({"gain":2})"))),
                    std::invalid_argument);
    CHECK(schema.canonical(steps, std::string_view("[1,2,3,4]")) == "[1,2,3,4]");
    CHECK_THROWS_AS(static_cast<void>(schema.canonical(steps, std::string_view("[1,2,3,4,5]"))), std::invalid_argument);
    CHECK_THROWS_AS(static_cast<void>(schema.canonical(steps, std::string_view("[1.5]"))), std::invalid_argument);

    // The audio snapshot: level (float32) at 0, steps (int32[4]) after, then
    // the enums wave and waves (3), by their values' indices.
    auto values = schema.defaults();
    values["level"] = "0.5";
    values["steps"] = "[7,8]";
    values["waves"] = R"(["saw","sine","saw"])";
    std::array<std::byte, 64> snapshot {};
    REQUIRE(schema.audioSize() <= snapshot.size());
    schema.writeAudio(values, snapshot);
    float stored = 0;
    std::memcpy(&stored, snapshot.data(), sizeof stored);
    CHECK(stored == 0.5f);
    std::uint32_t length = 0;
    std::memcpy(&length, snapshot.data() + 4, sizeof length);
    CHECK(length == 2);
    std::int32_t second = 0;
    std::memcpy(&second, snapshot.data() + 12, sizeof second);
    CHECK(second == 8);
    std::array<std::uint32_t, 5> waves {};
    std::memcpy(waves.data(), snapshot.data() + 24, sizeof waves);
    CHECK(waves == std::array<std::uint32_t, 5> { 1, 3, 1, 0, 1 });
    // Never an index that is no value.
    auto unknown = values;
    unknown["wave"] = "\"noise\"";
    CHECK_THROWS_AS(schema.writeAudio(unknown, snapshot), std::invalid_argument);

    // A saved document, and back.
    const std::vector<double> parameters { 1.5, 1, 3 };
    values["scratch"] = "30";
    values["solo"] = "1";
    const auto text = writeStateDocument(*plugin, schema, parameters, values);
    // Every parameter, whatever presets do with it; persistent state only.
    CHECK(text.find("\"parameters\":{\"gain\":1.5,\"on\":true,\"trim\":3}") != std::string::npos);
    CHECK(text.find("scratch") == std::string::npos);
    CHECK(text.find("solo") == std::string::npos);
    const auto read = readStateDocument(*plugin, schema, text);
    CHECK(read.parameters == parameters);
    CHECK(read.state.at("steps") == "[7,8]");
    // A restore leaves instance and editor state alone, but for what is
    // declared `preset: 'reset'`.
    CHECK_FALSE(read.state.contains("scratch"));
    CHECK(read.state.at("solo") == "null");
    // Between the controller and the processor, every field.
    RestoreReport whole;
    const auto message = schema.write(values, StateSchema::Scope::All);
    CHECK(schema.read(&message, whole, StateSchema::Scope::All) == values);
    CHECK(whole.replaced.empty());
    CHECK(whole.ignored.empty());
    CHECK(read.report.replaced.empty());
    CHECK(read.report.ignored.empty());
    // Absent members take their defaults, reported; what is not a Soundor
    // document is refused (the corpus below has the rest).
    const auto partial = readStateDocument(*plugin, schema, R"({"version":1,"parameters":{"on":false}})");
    CHECK(partial.parameters[0] == doctest::Approx(1.0));
    CHECK(partial.parameters[1] == 0);
    CHECK(partial.state.at("level") == plugin->state[present(schema.indexOf("level"))].defaultJson);
    CHECK(partial.report.replaced.front().path == "parameters.gain");
    CHECK(partial.report.replaced.front().reason == "missing");
    CHECK(readStateDocument(*plugin, schema, R"({"version":1,"parameters":{"gain":3}})").parameters[0] == 2);
    CHECK_THROWS_AS(static_cast<void>(readStateDocument(*plugin, schema, R"({"version":2})")), std::invalid_argument);
    CHECK_THROWS_AS(static_cast<void>(readStateDocument(*plugin, schema, "<xml/>")), std::invalid_argument);
}

TEST_CASE("documents: the adapter restores the corpus as @soundor/core does")
{
    const auto corpus = json::parse(readFile(SOUNDOR_VST3_RESTORE_CORPUS));
    const auto plugin = parseDescriptor(json::write(corpus.at("descriptor")));
    const StateSchema schema(*plugin);
    const auto sorted = [](std::vector<std::string> values)
    {
        std::sort(values.begin(), values.end());
        return values;
    };
    std::size_t checked = 0;
    for (const auto& test : corpus.at("cases").asArray())
    {
        INFO(test.at("name").asString());
        const auto& text = test.at("document").asString();
        if (const auto* refused = test.find("refused"); refused != nullptr && refused->asBoolean())
        {
            CHECK_THROWS_AS(static_cast<void>(readStateDocument(*plugin, schema, text)), std::invalid_argument);
            ++checked;
            continue;
        }
        const auto document = readStateDocument(*plugin, schema, text);
        std::vector<double> parameters;
        for (const auto& value : test.at("parameters").asArray())
            parameters.push_back(value.asNumber());
        CHECK(document.parameters == parameters);
        std::map<std::string, std::string> state;
        for (const auto& member : test.at("state").asObject())
            state.emplace(member.first, json::write(json::parse(member.second.asString())));
        CHECK(document.state == state);
        std::vector<std::string> replaced;
        replaced.reserve(document.report.replaced.size());
        for (const auto& entry : document.report.replaced)
            replaced.push_back(entry.path + ": " + entry.reason);
        std::vector<std::string> expectedReplaced;
        for (const auto& entry : test.at("report").at("replaced").asArray())
            expectedReplaced.push_back(entry.at("path").asString() + ": " + entry.at("reason").asString());
        CHECK(sorted(replaced) == sorted(expectedReplaced));
        std::vector<std::string> expectedIgnored;
        for (const auto& path : test.at("report").at("ignored").asArray())
            expectedIgnored.push_back(path.asString());
        CHECK(sorted(document.report.ignored) == sorted(expectedIgnored));
        // The versions, as the report's JSON has them.
        const auto report = document.report.toJson();
        for (const char* key : { "savedVersion", "currentVersion", "newer", "migrated", "preserved" })
            CHECK_MESSAGE(json::write(report.at(key)) == json::write(test.at("report").at(key)), key);
        ++checked;
    }
    CHECK(checked >= 20);
}

TEST_CASE("documents: the schema version, migration and a newer schema's document")
{
    const auto plugin = parseDescriptor(descriptor());
    const StateSchema schema(*plugin);
    // Documents are stamped with the schema version.
    const auto text = writeStateDocument(*plugin, schema, std::vector<double> { 1.0, 1.0, 0.0 }, schema.defaults());
    CHECK(
        text.find(
            R"({"version":1,"kind":"project","schema":1,"plugin":{"id":"dev.soundor.test.native","version":"0.1.0"},"parameters")")
        == 0);

    // An older document is migrated first, when the plugin has a migrate
    // function; a newer one is not.
    const auto later = parseDescriptor(descriptor());
    later->schemaVersion = 2;
    const auto& current = *later;
    std::vector<std::uint32_t> asked;
    const Migrate migrate = [&](std::uint32_t from, std::string_view document)
    {
        asked.push_back(from);
        soundor::processor::Migration migration;
        migration.outcome = soundor::processor::Migration::Outcome::Migrated;
        migration.text = std::string(document);
        migration.text.replace(migration.text.find("\"level\""), 7, "\"gain\"");
        return migration;
    };
    const auto migrated = readStateDocument(current, schema, R"({"version":1,"parameters":{"level":1.5}})", migrate);
    CHECK(asked == std::vector<std::uint32_t> { 1 });
    CHECK(migrated.parameters[0] == 1.5);
    CHECK(migrated.report.migrated);
    CHECK(migrated.report.savedVersion == 1);
    CHECK(migrated.report.currentVersion == 2);
    CHECK_FALSE(migrated.report.preserved);
    static_cast<void>(readStateDocument(current, schema, R"({"version":1,"schema":2})", migrate));
    static_cast<void>(readStateDocument(current, schema, R"({"version":1,"schema":3})", migrate));
    CHECK(asked.size() == 1);

    // A failing migration is reported, and the document restored as it was.
    const Migrate failing = [](std::uint32_t, std::string_view)
    {
        soundor::processor::Migration migration;
        migration.outcome = soundor::processor::Migration::Outcome::Failed;
        migration.text = "panicked: no band";
        return migration;
    };
    const auto unmigrated = readStateDocument(current, schema, R"({"version":1,"parameters":{"gain":0.5}})", failing);
    CHECK_FALSE(unmigrated.report.migrated);
    CHECK(unmigrated.report.migrationError == std::optional<std::string>("panicked: no band"));
    CHECK(unmigrated.parameters[0] == 0.5);
    CHECK(json::write(unmigrated.report.toJson()).find(R"("migrationError":"panicked: no band")") != std::string::npos);

    // Without a migrate function, nothing is asked of one.
    CHECK_FALSE(readStateDocument(current, schema, R"({"version":1})", {}).report.migrated);

    // A newer schema's document is preserved.
    const auto newer = readStateDocument(*plugin, schema, R"({"version":1,"schema":2})");
    CHECK(newer.report.preserved);
    CHECK(json::write(newer.report.toJson()).find(R"("newer":true)") != std::string::npos);
}

TEST_CASE("state: the store's edits, History and notifications")
{
    const auto plugin = parseDescriptor(descriptor());
    const StateSchema schema(*plugin);
    soundor::history::StateHistory history;
    StateStore store(history);
    for (std::size_t i = 0; i < schema.size(); ++i)
        store.initialize(schema.field(i).name, schema.field(i).defaultJson,
                         [&schema, i](const std::string& json)
                         {
                             if (schema.canonical(i, std::string_view(json)) != json)
                                 throw std::invalid_argument("not canonical");
                         });
    std::vector<std::string> heard;
    const auto unsubscribe = store.subscribe("label", [&](const std::string& value) { heard.push_back(value); });
    store.set("label", "\"One\"", soundor::history::Options(std::string("Rename")));
    CHECK(store.get("label") == "\"One\"");
    CHECK(heard == std::vector<std::string> { "\"One\"" });
    CHECK(history.canUndo());
    history.undo();
    CHECK(store.get("label") == plugin->state[present(schema.indexOf("label"))].defaultJson);
    CHECK(heard.size() == 2);
    CHECK_THROWS(store.set("label", "\"One\" "));
    store.replace({ { "label", "\"Restored\"" } });
    CHECK(store.committed("label") == "\"Restored\"");
    unsubscribe();
}

namespace
{
    // The controller's side of its parameters' editors: plain values.
    class Values final : public ParameterTarget
    {
    public:
        explicit Values(const Plugin& plugin)
        {
            for (const auto& parameter : plugin.parameters)
                plains.push_back(parameter.info.defaultValue);
        }
        [[nodiscard]] double plain(std::size_t index) const override { return plains.at(index); }
        void installPlain(std::size_t index, double plain) override { plains.at(index) = plain; }
        void notifyPlain(std::size_t) override {}
        void beginHostEdit(std::size_t) override {}
        void endHostEdit(std::size_t) override {}
        std::vector<double> plains;
    };
} // namespace

TEST_CASE("state: lifetimes, editor sessions and each UI's events")
{
    const auto plugin = parseDescriptor(descriptor());
    const StateSchema schema(*plugin);
    soundor::history::StateHistory history;
    StateStore store(history);
    for (std::size_t i = 0; i < schema.size(); ++i)
        store.initialize(
            schema.field(i).name, schema.field(i).defaultJson, [](const std::string&) {}, schema.field(i).lifetime);
    const soundor::history::Options recorded(true);
    CHECK_THROWS_WITH(store.set("solo", "1"), "state.solo: editor state keeps its default while no editor is open");
    store.set("solo", "null");

    store.beginEditorSession();
    const auto a = store.connect();
    const auto b = store.connect();
    std::vector<std::string> heard;
    const auto unsubscribe = store.subscribe("solo", [&](const std::string& value) { heard.push_back(value); });
    store.set("solo", "1");
    store.set("scratch", "30");
    // Every UI hears of every change, whichever drains first.
    CHECK(store.drain(b).size() == 2);
    CHECK(store.drain(b).empty());
    const auto events = store.drain(a);
    REQUIRE(events.size() == 2);
    CHECK(events[0].field == "solo");
    CHECK(events[0].value == "1");
    // The newer one going leaves the older its events.
    store.disconnect(b);
    store.set("solo", "2");
    CHECK(store.drain(a).size() == 1);
    CHECK(store.drain(b).empty());

    // History: never the editor's, the instance's when an edit asks.
    CHECK_THROWS(store.set("solo", "3", recorded));
    history.transaction("Both",
                        [&]
                        {
                            store.set("solo", "4");
                            store.set("scratch", "40");
                            store.set("label", "\"Both\"");
                        });
    history.undo();
    CHECK(store.get("solo") == "4");
    CHECK(store.get("scratch") == "40");
    CHECK(store.get("label") == "\"Init\"");
    store.set("scratch", "41", recorded);
    history.undo();
    CHECK(store.get("scratch") == "40");

    // The end of the session, during a gesture: told, and nothing to undo.
    store.beginGesture("solo", a);
    heard.clear();
    static_cast<void>(store.drain(a));
    store.endEditorSession();
    CHECK(heard == std::vector<std::string> { "null" });
    CHECK(store.drain(a).size() == 1);
    CHECK(store.committed("solo") == "null");
    CHECK(store.committed("scratch") == "40");
    CHECK_FALSE(history.canUndo());
    CHECK_THROWS(store.set("solo", "5"));
    store.beginEditorSession();
    CHECK(store.committed("solo") == "null");
    store.disconnect(a);
    unsubscribe();
}

TEST_CASE("presets: loads, the saved selection, restores and the Rust controller's operations")
{
    const auto plugin = parseDescriptor(descriptor());
    const StateSchema schema(*plugin);
    soundor::history::StateHistory history;
    StateStore store(history);
    for (std::size_t i = 0; i < schema.size(); ++i)
        store.initialize(
            schema.field(i).name, schema.field(i).defaultJson, [](const std::string&) {}, schema.field(i).lifetime);
    Values values(*plugin);
    std::vector<std::unique_ptr<ParameterEditor>> editors;
    for (std::size_t i = 0; i < plugin->parameters.size(); ++i)
        editors.push_back(std::make_unique<ParameterEditor>(*plugin, i, values, history));
    Presets presets(*plugin, editors, store, history);
    int changes = 0;
    presets.onSelectionChanged([&] { ++changes; });
    std::vector<std::string> loads;
    presets.onLoaded([&](const PresetRef& preset) { loads.push_back(Presets::writeRef(preset)); });

    // The defaults match no preset: none is selected.
    CHECK(presets.snapshot() == Presets::Selection {});
    CHECK(presets.savedJson() == "null");
    CHECK(json::write(presets.list())
          == R"([{"ref":{"source":"factory","id":"up"},"name":"Up","metadata":{"author":"Soundor"}}])");

    // A recorded load: the values, and the selection, as one entry.
    presets.load({ "factory", "up" }, soundor::history::Options(true));
    CHECK(values.plains[0] == 2);
    CHECK(presets.snapshot().selected == std::optional<PresetRef>(PresetRef { "factory", "up" }));
    CHECK(presets.snapshot().name == "Up");
    CHECK_FALSE(presets.snapshot().modified);
    CHECK(presets.savedJson() == R"({"source":"factory","id":"up","name":"Up"})");
    CHECK(changes == 1);
    editors[0]->set(1.5);
    CHECK(presets.snapshot().modified);
    editors[0]->set(2);
    CHECK_FALSE(presets.snapshot().modified);
    history.undo();
    CHECK(presets.savedJson() == "null");
    CHECK(values.plains[0] == 1);
    CHECK_THROWS_AS(presets.load({ "user", "up" }), std::invalid_argument);
    CHECK_THROWS_AS(presets.load({ "factory", "down" }), std::invalid_argument);
    // Told of the load that worked: not of the edits, the undo or the failures.
    CHECK(loads == std::vector<std::string> { R"({"source":"factory","id":"up"})" });
    // In a transaction, once it is in place; never when it fails.
    CHECK_THROWS(history.transaction("Fails",
                                     [&]
                                     {
                                         presets.load({ "factory", "up" });
                                         throw std::runtime_error("no");
                                     }));
    CHECK(loads.size() == 1);
    history.transaction("Both",
                        [&]
                        {
                            presets.load({ "factory", "up" });
                            presets.load({ "factory", "up" });
                            CHECK(loads.size() == 1);
                        });
    CHECK(loads.size() == 2);
    presets.restored(std::string("null"));
    values.plains[0] = 1;

    // Every load sets back what is declared so, with the values it carries.
    store.beginEditorSession();
    for (int round = 0; round < 2; ++round)
    {
        editors[2]->set(6);
        store.set("mode", "9");
        store.set("scratch", "9");
        store.set("solo", "9");
        store.set("label", "\"Mine\"");
        CHECK_THROWS(presets.load({ "factory", "down" }));
        CHECK(values.plains[2] == 6);
        presets.load({ "factory", "up" }, soundor::history::Options(true));
        CHECK(values.plains[2] == 0);
        CHECK(store.get("mode") == "2");
        CHECK(store.get("solo") == "null");
        CHECK(store.get("scratch") == "9");
        CHECK(store.get("label") == "\"Mine\"");
    }
    // Undone with it: the parameter and the persistent field.
    history.undo();
    CHECK(values.plains[2] == 6);
    CHECK(store.get("mode") == "9");
    CHECK(store.get("solo") == "null");
    store.endEditorSession();
    loads.clear();
    presets.restored(std::string("null"));
    values.plains[0] = 1;
    changes = 3;

    // A restore selects what the document saved, even a preset that is not
    // in the list any more; without one, the values' match.
    presets.restored(std::string(R"({"source":"user","id":"gone","name":"Mine"})"));
    CHECK(presets.snapshot().missing);
    CHECK(presets.snapshot().name == "Mine");
    CHECK_FALSE(presets.snapshot().modified);
    presets.restored(std::string("null"));
    CHECK(presets.snapshot() == Presets::Selection {});
    values.plains[0] = 2;
    presets.restored(std::nullopt);
    CHECK(presets.snapshot().selected == std::optional<PresetRef>(PresetRef { "factory", "up" }));
    // The loads and the undo changed the saved selection; restores are no edit.
    CHECK(changes == 3);

    // The Rust controller's operations.
    CHECK(presets.operation(SOUNDOR_PRESETS_LIST, "") == json::write(presets.list()));
    CHECK(presets.operation(SOUNDOR_PRESETS_SELECTION, "")
          == R"({"selected":{"source":"factory","id":"up"},"name":"Up","modified":false,"missing":false})");
    values.plains[0] = 1;
    CHECK(
        presets.operation(SOUNDOR_PRESETS_LOAD, R"({"source":"factory","id":"up","history":{"label":"Up!"}})").empty());
    CHECK(history.status().undoLabel == std::optional<std::string>("Up!"));
    CHECK_THROWS_AS(static_cast<void>(presets.operation(SOUNDOR_PRESETS_LOAD, R"({"source":"pack","id":"up"})")),
                    std::invalid_argument);
    CHECK_THROWS_AS(static_cast<void>(presets.operation(99, "")), std::invalid_argument);
}

TEST_CASE("documents: each preset value in the state is migrated from its own version")
{
    const auto corpus = json::parse(readFile(SOUNDOR_VST3_RESTORE_CORPUS));
    const auto plugin = parseDescriptor(json::write(corpus.at("descriptor")));
    plugin->schemaVersion = 3;
    const StateSchema schema(*plugin);
    const auto preset = [](const std::string& gain, const std::string& schemaMember = {})
    {
        return R"({"version":1,"kind":"preset")" + schemaMember + R"(,"parameters":{"level":)" + gain
               + R"(,"mode":"warm"},"state":{"seed":"5"}})";
    };
    // The document is of this schema: only what it holds is older.
    const auto text = R"({"version":1,"schema":3,"parameters":{},"state":{"other":)" + preset("0.25") + R"(,"slots":[)"
                      + preset("0.5", R"(,"schema":2)") + "," + preset("0.75") + "," + preset("1", R"(,"schema":3)")
                      + R"(],"versions":[{"name":"First","sound":)" + preset("9") + "}]}}";
    std::vector<std::uint32_t> asked;
    const Migrate migrate = [&](std::uint32_t from, std::string_view document)
    {
        asked.push_back(from);
        soundor::processor::Migration migration;
        migration.text = std::string(document);
        if (migration.text.find("0.75") != std::string::npos)
        {
            migration.outcome = soundor::processor::Migration::Outcome::Failed;
            migration.text = "panicked: no level";
            return migration;
        }
        migration.outcome = soundor::processor::Migration::Outcome::Migrated;
        migration.text.replace(migration.text.find("\"level\""), 7, "\"gain\"");
        return migration;
    };
    const auto document = readStateDocument(*plugin, schema, text, migrate);
    CHECK(asked == std::vector<std::uint32_t> { 1, 2, 1, 1 });
    const auto gain = [](const json::Value& value) { return value.at("parameters").at("gain").asNumber(); };
    const auto other = json::parse(document.state.at("other"));
    CHECK(gain(other) == 0.25);
    CHECK(other.at("schema").asNumber() == 3);
    CHECK(other.at("state").at("seed").asString() == "5");
    const auto slots = json::parse(document.state.at("slots"));
    REQUIRE(slots.asArray().size() == 3);
    CHECK(gain(slots.asArray()[0]) == 0.5);
    // Read as far as it fits: its other values are kept.
    CHECK(gain(slots.asArray()[1]) == 1);
    CHECK(slots.asArray()[1].at("parameters").at("mode").asString() == "warm");
    CHECK(gain(slots.asArray()[2]) == 1);
    const auto versions = json::parse(document.state.at("versions"));
    CHECK(gain(versions.asArray()[0].at("sound")) == 2);
    CHECK_FALSE(document.report.migrated);
    CHECK_FALSE(document.report.migrationError.has_value());
    const auto reason = [&](const std::string& path)
    {
        for (const auto& entry : document.report.replaced)
            if (entry.path == path)
                return entry.reason;
        return std::string();
    };
    CHECK(reason("state.slots[1]") == "not migrated");
    CHECK(reason("state.slots[1].parameters.gain") == "missing");
    CHECK(reason("state.slots[0]").empty());
    CHECK(reason("state.versions[0].sound.parameters.gain") == "out of range");
    CHECK(document.report.ignored
          == std::vector<std::string> { "state.slots[1].parameters.level", "state.slots[2].parameters.level" });
    REQUIRE(document.report.unmigrated.size() == 1);
    CHECK(document.report.unmigrated[0].second == "panicked: no level");
    // What was read is a value, and reads back without a replacement.
    CHECK(schema.canonical(present(schema.indexOf("slots")), std::string_view(document.state.at("slots")))
          == document.state.at("slots"));
    const auto again = readStateDocument(
        *plugin, schema, writeStateDocument(*plugin, schema, document.parameters, document.state, "null"), migrate);
    CHECK(again.report.replaced.empty());
    CHECK(again.report.ignored.empty());
    CHECK(again.state == document.state);
    CHECK(asked.size() == 4);
}

TEST_CASE("presets: values captured, read, applied and switched as one undo step")
{
    const auto corpus = json::parse(readFile(SOUNDOR_VST3_RESTORE_CORPUS));
    const auto plugin = parseDescriptor(json::write(corpus.at("descriptor")));
    plugin->presets.push_back(
        { "up", "Up", { { present(plugin->indexOf("gain")), 2.0 } }, { { "seed", "\"8\"" } }, "{}" });
    const StateSchema schema(*plugin);
    soundor::history::StateHistory history;
    StateStore store(history);
    for (std::size_t i = 0; i < schema.size(); ++i)
        store.initialize(
            schema.field(i).name, schema.field(i).defaultJson, [](const std::string&) {}, schema.field(i).lifetime);
    Values values(*plugin);
    std::vector<std::unique_ptr<ParameterEditor>> editors;
    for (std::size_t i = 0; i < plugin->parameters.size(); ++i)
        editors.push_back(std::make_unique<ParameterEditor>(*plugin, i, values, history));
    Presets presets(*plugin, editors, store, history);
    std::size_t loads = 0;
    presets.onLoaded([&](const PresetRef&) { ++loads; });
    const auto gain = present(plugin->indexOf("gain"));
    const auto trim = present(plugin->indexOf("trim"));

    const auto initial = presets.capture();
    CHECK(
        json::write(initial)
        == R"({"version":1,"kind":"preset","schema":1,"preset":null,"parameters":{"gain":1,"detune":0,"octave":0,"mode":"clean","on":true},"state":{"bands":[{"gain":1,"shape":"sine","solo":false}],"seed":"3"}})");
    const auto up = presets.read({ "factory", "up" });
    CHECK(up.at("parameters").at("gain").asNumber() == 2);
    CHECK(up.at("preset").at("name").asString() == "Up");
    CHECK(presets.savedJson() == "null");
    CHECK_THROWS_AS(static_cast<void>(presets.read({ "user", "up" })), std::invalid_argument);

    editors[trim]->set(0.5);
    store.set("zoom", "7");
    presets.apply(up, soundor::history::Options(true));
    CHECK(json::write(presets.capture()) == json::write(up));
    CHECK(values.plains[trim] == 0.5);
    CHECK(store.get("zoom") == "1");
    CHECK(presets.snapshot().name == "Up");
    CHECK_FALSE(presets.snapshot().modified);
    CHECK(loads == 0);
    history.undo();
    CHECK(json::write(presets.capture()) == json::write(initial));
    CHECK(store.get("zoom") == "7");

    // A/B: the settings and the other side change places.
    store.set("other", json::write(up));
    history.transaction("Switch",
                        [&]
                        {
                            const auto now = presets.capture();
                            presets.apply(json::parse(store.get("other")));
                            // Inside, what is staged.
                            CHECK(presets.capture().at("parameters").at("gain").asNumber() == 2);
                            store.set("other", json::write(now));
                        });
    CHECK(values.plains[gain] == 2);
    CHECK(json::parse(store.get("other")) == initial);
    history.undo();
    CHECK(values.plains[gain] == 1);
    CHECK(json::parse(store.get("other")) == up);

    // What is missing is its default; what does not belong is refused.
    presets.apply(json::parse(R"({"parameters":{"gain":9}})"));
    CHECK(values.plains[gain] == 2);
    CHECK(store.get("seed") == "\"3\"");
    for (const char* refused :
         { "null", R"({"kind":"project"})", R"({"schema":2})", R"({"parameters":{"trim":1}})",
           R"({"parameters":{"gain":"1"}})", R"({"parameters":{"mode":"hot"}})", R"({"state":{"title":"x"}})",
           R"({"state":{"seed":1}})", R"({"preset":"up"})", R"({"more":1})" })
        CHECK_THROWS_AS_MESSAGE(presets.apply(json::parse(refused)), std::invalid_argument, refused);

    // The Rust controller's operations.
    CHECK(presets.operation(SOUNDOR_PRESETS_CAPTURE, "") == json::write(presets.capture()));
    CHECK(presets.operation(SOUNDOR_PRESETS_READ, R"({"source":"factory","id":"up"})") == json::write(up));
    CHECK(
        presets.operation(SOUNDOR_PRESETS_APPLY, R"({"value":)" + json::write(up) + R"(,"history":{"label":"Recall"}})")
            .empty());
    CHECK(history.status().undoLabel == std::optional<std::string>("Recall"));
    CHECK_THROWS_AS(static_cast<void>(presets.operation(SOUNDOR_PRESETS_APPLY, "{}")), std::invalid_argument);
}

TEST_CASE("state: whatever can be saved loads, however many values it holds")
{
    auto root = json::parse(descriptor());
    auto state = root.at("state");
    auto fields = state.at("fields").asArray();
    for (const char* name : { "curveA", "curveB" })
    {
        auto field = json::parse(
            R"({"type":{"kind":"array","element":{"kind":"primitive","name":"int32"}},"default":"[]","maxLength":null,"audio":false,"lifetime":"persistent"})");
        field.set("name", json::Value::string(name));
        fields.push_back(std::move(field));
    }
    state.set("fields", json::Value::array(std::move(fields)));
    root.set("state", std::move(state));
    const auto plugin = parseDescriptor(json::write(root));
    const StateSchema schema(*plugin);

    // Each within an array's limit; together, more than json::parse() takes by default.
    const auto curve = json::write(json::Value::array(std::vector<json::Value>(60000, json::Value::integer(7))));
    auto values = schema.defaults();
    values["curveA"] = schema.canonical(present(schema.indexOf("curveA")), std::string_view(curve));
    values["curveB"] = schema.canonical(present(schema.indexOf("curveB")), std::string_view(curve));
    const std::vector<double> parameters { 1.5, 1, 3 };
    const auto text = writeStateDocument(*plugin, schema, parameters, values);
    const auto read = readStateDocument(*plugin, schema, text);
    CHECK(read.parameters == parameters);
    CHECK(read.state.at("curveA") == curve);
    CHECK(read.state.at("curveB") == curve);

    // As the controller tells the processor.
    RestoreReport report;
    const auto message = parseStateJson(json::write(schema.write(values, StateSchema::Scope::All)));
    CHECK(schema.read(&message, report, StateSchema::Scope::All) == values);
    CHECK(report.replaced.empty());

    // An array has a limit of its own.
    const auto tooLong = json::write(json::Value::array(std::vector<json::Value>(100001, json::Value::integer(7))));
    CHECK_THROWS_AS(static_cast<void>(schema.canonical(present(schema.indexOf("curveA")), std::string_view(tooLong))),
                    std::invalid_argument);
}

TEST_CASE("presets: an audition replaces what a load would set, and ends by itself")
{
    const auto corpus = json::parse(readFile(SOUNDOR_VST3_RESTORE_CORPUS));
    const auto plugin = parseDescriptor(json::write(corpus.at("descriptor")));
    plugin->presets.push_back(
        { "up", "Up", { { present(plugin->indexOf("gain")), 2.0 } }, { { "seed", "\"8\"" } }, "{}" });
    const StateSchema schema(*plugin);
    soundor::history::StateHistory history;
    StateStore store(history);
    for (std::size_t i = 0; i < schema.size(); ++i)
        store.initialize(
            schema.field(i).name, schema.field(i).defaultJson, [](const std::string&) {}, schema.field(i).lifetime);
    Values values(*plugin);
    std::vector<std::unique_ptr<ParameterEditor>> editors;
    for (std::size_t i = 0; i < plugin->parameters.size(); ++i)
        editors.push_back(std::make_unique<ParameterEditor>(*plugin, i, values, history));
    Presets presets(*plugin, editors, store, history);
    std::vector<std::string> told;
    presets.onAuditionChanged([&] { told.push_back(presets.auditionMessage()); });
    const auto gain = present(plugin->indexOf("gain"));
    const auto trim = present(plugin->indexOf("trim"));
    const PresetRef up { "factory", "up" };
    const int editor = 0;
    const int other = 0;
    const auto gainAt = [&](double value)
    { return "[" + std::to_string(gain) + "," + json::write(json::Value::number(value)) + "]"; };
    const auto settling = [&](double value)
    { return R"({"parameters":[)" + gainAt(value) + R"(],"state":{},"settling":true})"; };

    CHECK_THROWS_WITH_AS(presets.startAudition(up, &editor), "An audition needs an open editor", std::invalid_argument);
    store.beginEditorSession();
    CHECK_THROWS_AS(presets.startAudition({ "factory", "down" }, &editor), std::invalid_argument);
    CHECK(presets.auditionJson() == "null");

    // Nothing of the plugin's own changes.
    const auto before = json::write(presets.capture());
    presets.startAudition(up, &editor);
    CHECK(json::write(presets.capture()) == before);
    CHECK_FALSE(history.canUndo());
    CHECK(presets.savedJson() == "null");
    REQUIRE(told.size() == 1);
    const auto sent = json::parse(told[0]);
    CHECK_FALSE(sent.at("settling").asBoolean());
    CHECK(told[0].find(gainAt(2)) != std::string::npos);
    CHECK(told[0].find("[" + std::to_string(trim) + ",") == std::string::npos);
    CHECK(json::write(sent.at("state").at("seed")) == "\"8\"");
    // What a load resets.
    CHECK(json::write(sent.at("state").at("zoom")) == "1");
    const auto playing = json::parse(presets.auditionJson());
    CHECK(json::write(playing.at("ref")) == Presets::writeRef(up));
    CHECK(playing.at("name").asString() == "Up");
    CHECK(json::write(playing.at("value")) == json::write(presets.read(up)));
    // The same again tells nothing.
    presets.startAudition(up, &editor);
    CHECK(told.size() == 1);

    // What it does not replace, and the Rust controller's own writes, leave it.
    editors[trim]->set(0.5);
    {
        const Presets::ControllerWrite write(presets);
        editors[gain]->set(1.5);
        store.set("seed", "\"4\"");
    }
    CHECK(presets.audition());
    CHECK(told.size() == 1);

    // An edit ends it: the new value plays until the host has brought it.
    editors[gain]->set(1.25, soundor::history::Options(true));
    CHECK_FALSE(presets.audition());
    REQUIRE(told.size() == 2);
    CHECK(told.back() == settling(1.25));

    // An undo too; the state's new values are with the processor already.
    presets.startAudition(up, &editor);
    history.undo();
    CHECK(told.back() == settling(1.5));
    presets.startAudition(up, &editor);
    store.set("seed", "\"5\"");
    CHECK(told.back() == "null");

    // A load, whatever it changes; its values are all that is waited for.
    presets.startAudition(up, &editor);
    presets.load(up);
    CHECK_FALSE(presets.audition());
    CHECK(told.back() == settling(2));
    presets.startAudition(up, &editor);
    presets.load(up);
    CHECK_FALSE(presets.audition());
    CHECK(told.back() == "null");

    // A plain value, and the end of what started it.
    presets.startAudition(json::parse(R"({"parameters":{"gain":1}})"), "B", &editor);
    CHECK(json::parse(presets.auditionJson()).at("name").asString() == "B");
    CHECK(json::parse(presets.auditionJson()).at("ref").isNull());
    presets.endAuditionOf(&other);
    CHECK(presets.audition());
    presets.endAuditionOf(&editor);
    CHECK_FALSE(presets.audition());
    CHECK(told.back() == "null");
    CHECK_THROWS_AS(presets.startAudition(json::parse(R"({"parameters":{"trim":1}})"), std::nullopt, &editor),
                    std::invalid_argument);

    // A restore.
    presets.startAudition(up, &editor);
    presets.restored(std::string("null"));
    CHECK_FALSE(presets.audition());

    // The Rust controller's operations.
    CHECK(presets.operation(SOUNDOR_PRESETS_AUDITION, "") == "null");
    CHECK(presets.operation(SOUNDOR_PRESETS_AUDITION_START, R"({"source":"factory","id":"up"})").empty());
    CHECK(presets.operation(SOUNDOR_PRESETS_AUDITION, "") == presets.auditionJson());
    CHECK(presets.operation(SOUNDOR_PRESETS_AUDITION_START, R"({"value":{"parameters":{}},"name":"A"})").empty());
    CHECK(json::parse(presets.auditionJson()).at("name").asString() == "A");
    presets.endAuditionOf(&editor);
    CHECK(presets.audition());
    CHECK(presets.operation(SOUNDOR_PRESETS_AUDITION_STOP, "").empty());
    CHECK_FALSE(presets.audition());

    // A user preset overwritten plays its new values, renamed its new name;
    // deleted, it ends.
    const auto directory =
        std::filesystem::temp_directory_path() / ("soundor-audition-" + std::to_string(std::random_device {}()));
    presets.useFolder(std::make_unique<PresetFolder>(directory, ".tone"), schema);
    editors[gain]->set(1.5);
    const auto mine = presets.save("Mine", std::nullopt);
    presets.startAudition(mine, &editor);
    {
        const Presets::ControllerWrite write(presets);
        editors[gain]->set(0.5);
    }
    presets.overwrite(mine, std::nullopt, std::nullopt);
    CHECK(told.back().find(gainAt(0.5)) != std::string::npos);
    CHECK(presets.audition());
    const auto renamed = presets.rename(mine, "Yours");
    CHECK(json::write(json::parse(presets.auditionJson()).at("ref")) == Presets::writeRef(renamed));
    CHECK(json::parse(presets.auditionJson()).at("name").asString() == "Yours");
    presets.remove(renamed);
    CHECK_FALSE(presets.audition());
    std::filesystem::remove_all(directory);
}

TEST_CASE("documents: the saved selection, the plugin and the kind")
{
    const auto plugin = parseDescriptor(descriptor());
    const StateSchema schema(*plugin);
    const std::vector<double> parameters { 1, 1, 0 };
    const auto text = writeStateDocument(*plugin, schema, parameters, schema.defaults(),
                                         R"({"source":"factory","id":"up","name":"Up"})");
    CHECK(text.find(R"("preset":{"source":"factory","id":"up","name":"Up"},"parameters")") != std::string::npos);
    CHECK(readStateDocument(*plugin, schema, text).preset
          == std::optional<std::string>(R"({"source":"factory","id":"up","name":"Up"})"));
    // None selected; none saved (older documents); one this version cannot read.
    CHECK(readStateDocument(*plugin, schema, R"({"version":1,"preset":null})").preset
          == std::optional<std::string>("null"));
    CHECK_FALSE(readStateDocument(*plugin, schema, R"({"version":1})").preset.has_value());
    CHECK_FALSE(readStateDocument(*plugin, schema, R"({"version":1,"preset":{"source":"pack","id":"a","name":"A"}})")
                    .preset.has_value());
    CHECK(writeStateDocument(*plugin, schema, parameters, schema.defaults()).find("\"preset\"") == std::string::npos);
    // A preset document is not a saved instance; an unknown kind is refused.
    CHECK_THROWS_AS(static_cast<void>(readStateDocument(*plugin, schema, R"({"version":1,"kind":"preset"})")),
                    std::invalid_argument);
    CHECK_THROWS_AS(static_cast<void>(readStateDocument(*plugin, schema, R"({"version":1,"kind":"bank"})")),
                    std::invalid_argument);
    CHECK_NOTHROW(static_cast<void>(readStateDocument(*plugin, schema, R"({"version":1,"kind":"project"})")));
}

TEST_CASE("user presets: files in a folder, saved, renamed, deleted, imported and read again")
{
    const auto plugin = parseDescriptor(descriptor());
    const StateSchema schema(*plugin);
    soundor::history::StateHistory history;
    StateStore store(history);
    for (std::size_t i = 0; i < schema.size(); ++i)
        store.initialize(
            schema.field(i).name, schema.field(i).defaultJson, [](const std::string&) {}, schema.field(i).lifetime);
    Values values(*plugin);
    std::vector<std::unique_ptr<ParameterEditor>> editors;
    for (std::size_t i = 0; i < plugin->parameters.size(); ++i)
        editors.push_back(std::make_unique<ParameterEditor>(*plugin, i, values, history));
    Presets presets(*plugin, editors, store, history);
    const auto directory =
        std::filesystem::temp_directory_path() / ("soundor-presets-" + std::to_string(std::random_device {}()));
    presets.useFolder(std::make_unique<PresetFolder>(directory, ".tone"), schema);
    const auto file = [&](const std::string& id) { return readFile((directory / (id + ".tone")).string().c_str()); };

    // File ids, as @soundor/core's presetFileId makes them.
    CHECK(Presets::fileId("A/B: test") == "A-B- test");
    CHECK(Presets::fileId("con") == "con-");
    CHECK(Presets::fileId("...") == "Preset");
    CHECK(Presets::fileId("  Warm.  ") == "Warm");

    // Saved: what presets carry, stamped, and selected.
    values.plains[0] = 1.5;
    const auto warm = presets.save("Warm", std::string(R"({"author":"Me"})"));
    CHECK(warm == PresetRef { "user", "Warm" });
    const auto saved = json::parse(file("Warm"));
    CHECK(saved.at("kind").asString() == "preset");
    CHECK(saved.at("plugin").at("id").asString() == "dev.soundor.test.native");
    CHECK(saved.at("name").asString() == "Warm");
    CHECK(saved.at("metadata").at("author").asString() == "Me");
    CHECK(saved.at("parameters").at("gain").asNumber() == 1.5);
    CHECK(presets.snapshot().selected == std::optional<PresetRef>(warm));
    CHECK(json::write(presets.list())
              .find(R"({"ref":{"source":"user","id":"Warm"},"name":"Warm","metadata":{"author":"Me"}})")
          != std::string::npos);
    CHECK(presets.save("warm", std::nullopt) == PresetRef { "user", "warm 2" });
    CHECK(presets.snapshot().name == "warm 2");
    CHECK_THROWS_AS(static_cast<void>(presets.save("  ", std::nullopt)), std::invalid_argument);
    CHECK_THROWS_AS(static_cast<void>(presets.save("X", std::string("[]"))), std::invalid_argument);

    // Loaded, modified, overwritten.
    presets.load(warm);
    editors[0]->set(0.5);
    CHECK(presets.snapshot().modified);
    CHECK(presets.overwrite(warm, std::nullopt, std::nullopt) == warm);
    CHECK_FALSE(presets.snapshot().modified);
    CHECK(json::parse(file("Warm")).at("metadata").at("author").asString() == "Me");

    // Renamed, the selection follows; deleted, it stays, missing.
    const auto hot = presets.rename(warm, "Hot");
    CHECK(hot == PresetRef { "user", "Hot" });
    CHECK_FALSE(std::filesystem::exists(directory / "Warm.tone"));
    CHECK(presets.snapshot().selected == std::optional<PresetRef>(hot));
    presets.remove(hot);
    CHECK_FALSE(std::filesystem::exists(directory / "Hot.tone"));
    CHECK(presets.snapshot().missing);
    CHECK(presets.snapshot().name == "Hot");
    CHECK_THROWS_AS(presets.remove({ "factory", "up" }), std::invalid_argument);
    CHECK_THROWS_AS(static_cast<void>(presets.rename({ "user", "nope" }, "X")), std::invalid_argument);

    // Exported and imported; another plugin's, and a project, refused.
    const auto exported = presets.exportPreset({ "factory", "up" });
    CHECK(exported.fileName == "Up.tone");
    CHECK(presets.import(exported.text) == PresetRef { "user", "Up" });
    CHECK(json::parse(presets.exportPreset({ "user", "Up" }).text).at("name").asString() == "Up");
    std::string foreign = exported.text;
    foreign.replace(foreign.find("dev.soundor.test.native"), 23, "other");
    CHECK_THROWS_AS(static_cast<void>(presets.import(foreign)), std::invalid_argument);
    CHECK_THROWS_AS(static_cast<void>(presets.import(R"({"version":1,"kind":"project"})")), std::invalid_argument);

    // Another instance's file, as far as it fits, and its name.
    {
        std::ofstream out(directory / "Other.tone");
        out << R"({"version":1,"kind":"preset","plugin":{"id":"dev.soundor.test.native","version":"0"},"name":"Before","parameters":{"gain":9}})";
    }
    {
        std::ofstream out(directory / "Broken.tone");
        out << "{";
    }
    presets.refresh();
    const auto list = presets.list();
    std::vector<std::string> names;
    for (const auto& item : list.asArray())
        names.push_back(item.at("name").asString());
    CHECK(names == std::vector<std::string> { "Up", "Other", "Up", "warm 2" });
    presets.load({ "user", "Other" });
    CHECK(values.plains[0] == 2);

    // The Rust controller's operations.
    CHECK(presets.operation(SOUNDOR_PRESETS_SAVE, R"({"name":"Rusty"})") == R"({"source":"user","id":"Rusty"})");
    CHECK(presets.operation(SOUNDOR_PRESETS_RENAME, R"({"source":"user","id":"Rusty","name":"Iron"})")
          == R"({"source":"user","id":"Iron"})");
    CHECK(json::parse(
              json::parse(presets.operation(SOUNDOR_PRESETS_EXPORT, R"({"source":"user","id":"Iron"})")).asString())
              .at("name")
              .asString()
          == "Iron");
    CHECK(presets.operation(SOUNDOR_PRESETS_DELETE, R"({"source":"user","id":"Iron"})").empty());
    CHECK_THROWS_AS(static_cast<void>(presets.operation(SOUNDOR_PRESETS_DELETE, R"({"source":"factory","id":"up"})")),
                    std::invalid_argument);
    std::filesystem::remove_all(directory);
}
