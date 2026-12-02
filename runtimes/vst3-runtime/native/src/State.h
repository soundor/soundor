#pragma once

// Persistent state (`soundor:state`), driven by the plugin's descriptor rather
// than by generated code:
//
// - StateSchema checks a value against its field's type and writes it as
//   canonical state JSON (64-bit integers as decimal strings, struct fields in declared
//   order), and lays out the audio fields' snapshot (describeAudioState()).
// - StateStore holds the committed values, with History, gestures and
//   notifications.

#include "Descriptor.h"

#include <soundor/history/StateHistory.h>
#include <soundor/json/Json.h>

#include <cstddef>
#include <cstdint>
#include <deque>
#include <functional>
#include <list>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace soundor::vst3
{
    namespace history = soundor::history;

    inline constexpr std::size_t maxSnapshotBytes = std::size_t { 8 } * 1024 * 1024;

    // What restoring a saved document did, as @soundor/core's RestoreReport:
    // the values it replaced (clamped, snapped, rounded, truncated or
    // defaulted) and why, and what the plugin no longer declares, by path
    // (`parameters.gain`, `state.bands[2].gain`). The reasons are core's.
    struct RestoreReport
    {
        struct Replaced
        {
            std::string path;
            std::string reason;
        };
        // The schema version the document was written with, and the plugin's.
        std::uint32_t savedVersion = 1;
        std::uint32_t currentVersion = 1;
        // The plugin's migrate function rewrote the document first; or why it failed.
        bool migrated = false;
        std::optional<std::string> migrationError;
        // A newer schema's document, which saving returns as it was until the first edit.
        bool preserved = false;
        std::vector<Replaced> replaced;
        std::vector<std::string> ignored;

        void replace(std::string path, std::string reason)
        {
            replaced.push_back({ std::move(path), std::move(reason) });
        }
        // {"savedVersion":…,"currentVersion":…,"newer":…,"migrated":…,
        //  ("migrationError":…,)"preserved":…,"replaced":[{"path":…,"reason":…}],"ignored":[…]}
        [[nodiscard]] json::Value toJson() const;
    };

    class StateSchema
    {
    public:
        explicit StateSchema(const Plugin& plugin);

        [[nodiscard]] std::size_t size() const noexcept { return fields.size(); }
        [[nodiscard]] const StateField& field(std::size_t index) const { return fields.at(index); }
        [[nodiscard]] std::optional<std::size_t> indexOf(std::string_view name) const noexcept;
        [[nodiscard]] const json::Value& types() const noexcept { return declared; }

        // `value` as field `index`'s canonical JSON; throws std::invalid_argument
        // saying what is wrong (a type mismatch, a range, a maxLength).
        [[nodiscard]] std::string canonical(std::size_t index, const json::Value& value) const;
        [[nodiscard]] std::string canonical(std::size_t index, std::string_view text) const;
        // A value of `type` (a descriptor type node), canonical; throws.
        [[nodiscard]] json::Value canonicalValue(const json::Value& type, const json::Value& value,
                                                 std::string_view path) const;
        // A declared type (struct or enum) by name, or null.
        [[nodiscard]] const json::Value* declaredType(std::string_view name) const noexcept;

        // The default values, canonical, by field name.
        [[nodiscard]] std::map<std::string, std::string> defaults() const;

        // The audio snapshot of `values` (canonical JSON by field name):
        // audioSize() bytes laid out as the processor's StateSnapshot.
        [[nodiscard]] std::size_t audioSize() const noexcept { return snapshotSize; }
        void writeAudio(const std::map<std::string, std::string>& values, std::span<std::byte> out) const;

        // The state document's "state" member as canonical values by field,
        // as far as it fits the declarations: a missing or unusable field is
        // its default; inside a value, a missing or unusable struct member or
        // array element its type's zero value; numbers out of range are
        // clamped, fractions for integer types rounded, arrays longer than
        // their maxLength truncated. Each replacement, and every field and
        // struct member not declared, goes in `report`. Throws only when
        // `state` is not an object or a value is over the resource limits.
        [[nodiscard]] std::map<std::string, std::string> read(const json::Value* state, RestoreReport& report) const;
        // A type's zero value: false, 0, "", an enum's first value, null, [],
        // or a struct of them.
        [[nodiscard]] json::Value zero(const json::Value& type) const;
        // Canonical values as the document's "state" object.
        [[nodiscard]] json::Value write(const std::map<std::string, std::string>& values) const;

    private:
        // `value` repaired as a `type`, replacements nested in it reported;
        // nullopt with `reason` when it cannot be used here at all.
        [[nodiscard]] std::optional<json::Value> repair(const json::Value& type, const json::Value& value,
                                                        const std::string& path, RestoreReport& report,
                                                        std::string& reason, std::size_t depth) const;

        // The module's plugin, which outlives every context: the property
        // names bindings make from these strings are cached by address.
        const std::vector<StateField>& fields;
        const json::Value& declared;
        const std::vector<AudioField>& audio;
        std::size_t snapshotSize = 0;
    };

    class StateStore
    {
    public:
        using Values = std::map<std::string, std::string>;
        using Session = std::uint64_t;
        using Validator = std::function<void(const std::string&)>;
        using Callback = std::function<void(const std::string&)>;

        explicit StateStore(history::StateHistory& shared);
        ~StateStore();
        StateStore(const StateStore&) = delete;
        StateStore& operator=(const StateStore&) = delete;
        StateStore(StateStore&&) = delete;
        StateStore& operator=(StateStore&&) = delete;

        [[nodiscard]] history::StateHistory& historyManager() { return history; }
        void initialize(const std::string& name, std::string value, Validator validate);

        // Owner zero is native code (the Rust controller); others are UI
        // contexts. Cleanup removes only an owner's own contribution.
        void beginGesture(const std::string& field, Session owner = 0, const history::Options& options = {});
        void endGesture(const std::string& field, Session owner = 0);
        void resetGestures();

        std::function<void()> subscribe(const std::string& field, Callback callback);
        [[nodiscard]] std::recursive_mutex& mutex() const { return lock; }
        // A field's value as History sees it (staged inside a transaction).
        [[nodiscard]] std::string get(const std::string& field) const;
        void set(const std::string& field, std::string value, const history::Options& options = {});
        // Installs every value of `next` (a restore, a preset), then notifies.
        void replace(const Values& next);
        // A field's committed value.
        [[nodiscard]] std::string committed(const std::string& field) const;
        [[nodiscard]] Values snapshot() const;
        // A saved document was restored: `report` (RestoreReport's JSON)
        // becomes the last one, and the UI hears of it.
        void restored(std::string report);
        // The last restore's report and its number (0: nothing restored yet).
        [[nodiscard]] std::pair<std::uint64_t, std::string> lastRestore() const;

        struct Event
        {
            std::string field;
            // A field's value; a restore's report.
            std::string value;
            bool restored = false;
            // A restore's number, as lastRestore() counts them.
            std::uint64_t restore = 0;
        };
        Session connect();
        void disconnect(Session owner);
        std::vector<Event> drain();

    private:
        struct Notification
        {
            std::string value;
            std::vector<Callback> callbacks;
        };
        struct HistoryField;
        void deliverPrepared() noexcept;

        history::StateHistory& history;
        std::map<std::string, std::unique_ptr<HistoryField>> historyFields;
        mutable std::recursive_mutex lock;
        Values values;
        Session session = 0;
        std::map<std::string, std::map<Session, std::size_t>> gestures;
        std::size_t nextListener = 0;
        std::map<std::string, std::map<std::size_t, Callback>> listeners;
        std::uint64_t restores = 0;
        std::string lastReport;
        bool notifyingNative = false;
        std::deque<Event> nativeEvents;
        bool connected = false;
        std::list<Event> events;
        std::list<Notification> preparedNotifications;
        bool deliveringPrepared = false;
    };
} // namespace soundor::vst3
