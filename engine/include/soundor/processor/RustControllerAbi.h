#pragma once

// The C ABI between a native runtime and a plugin's Rust controller: what
// `soundor::export!(PluginProcessor, PluginController)` defines in the
// project's `lib/` crate (the SDK's controller_ffi.rs and host.rs, whose
// #[repr(C)] structures these mirror field for field). The engine declares
// it and never calls these symbols itself: the plugin's binary links the
// library that defines them, and hands them to processor::RustController
// (linkedRustController() in RustController.h). `export!(PluginProcessor)`
// defines them too, reporting no controller.
//
// - Every structure starts with its size and the ABI version.
// - A controller is an opaque handle, one per plugin instance, from
//   soundor_controller_create, freed by soundor_controller_destroy. Every
//   call is on the control thread, one at a time.
// - Native method arguments and results cross in the controller's value
//   encoding (the SDK's wire.rs), described by the controller's descriptor
//   (@soundor/core's describeController()). Bytes for the other side go
//   through a SoundorWriter, which copies them: each side frees only its
//   own memory.
// - Nothing unwinds across the boundary: a Rust panic becomes a status, a
//   C++ exception in a host callback a failure.

#include <cstddef>
#include <cstdint>

// The version every controller structure carries, as the SDK's host.rs has it.
inline constexpr std::uint32_t SOUNDOR_CONTROLLER_ABI_VERSION = 6;

extern "C"
{
    // soundor_controller_call's and soundor_controller_start's status.
    enum SoundorControllerStatus : std::int32_t
    {
        SOUNDOR_CONTROLLER_OK = 0,
        // The method failed; its message was written.
        SOUNDOR_CONTROLLER_FAILED = 1,
        // No such method, the other kind (sync or async), or malformed arguments.
        SOUNDOR_CONTROLLER_INVALID = 2,
        SOUNDOR_CONTROLLER_PANICKED = 3,
        // A call during one of the controller's own calls.
        SOUNDOR_CONTROLLER_REENTRANT = 4,
        SOUNDOR_CONTROLLER_SHUT_DOWN = 5,
        // soundor_controller_migrate: the plugin has no migrate function.
        SOUNDOR_CONTROLLER_ABSENT = 6,
    };

    // What soundor_controller_run did.
    enum SoundorControllerRan : std::int32_t
    {
        SOUNDOR_CONTROLLER_RAN_NOTHING = 0,
        // One scheduled callback ran.
        SOUNDOR_CONTROLLER_RAN_TASK = 1,
        // An async method succeeded: its operation, its result written.
        SOUNDOR_CONTROLLER_RAN_COMPLETED = 2,
        // An async method failed: its operation, its message written.
        SOUNDOR_CONTROLLER_RAN_FAILED = 3,
        SOUNDOR_CONTROLLER_RAN_REENTRANT = 4,
        // A hook that had to wait for a call to end failed: its message written.
        SOUNDOR_CONTROLLER_RAN_HOOK_FAILED = 5,
    };

    // Receives bytes the other side writes, copied before the call returns.
    struct SoundorWriter
    {
        void* user;
        void (*write)(void* user, const std::uint8_t* data, std::size_t length);
    };

    // A History action of SoundorControllerHost::history.
    enum SoundorHistoryAction : std::uint32_t
    {
        SOUNDOR_HISTORY_UNDO = 0,
        SOUNDOR_HISTORY_REDO = 1,
        SOUNDOR_HISTORY_CAN_UNDO = 2,
        SOUNDOR_HISTORY_CAN_REDO = 3,
    };

    // A presets operation of SoundorControllerHost::presets (@soundor/core's
    // PRESET_OPERATIONS).
    enum SoundorPresetOperation : std::uint32_t
    {
        // → [{"ref":{"source","id"},"name","metadata"}], factory then user.
        SOUNDOR_PRESETS_LIST = 0,
        // {"source","id","history"?} → nothing.
        SOUNDOR_PRESETS_LOAD = 1,
        // → {"selected","name","modified","missing"}.
        SOUNDOR_PRESETS_SELECTION = 2,
        // {"name","metadata"?} → the new user preset's ref.
        SOUNDOR_PRESETS_SAVE = 3,
        // A ref with "name"? and "metadata"? → its ref.
        SOUNDOR_PRESETS_OVERWRITE = 4,
        // A ref with "name" → its new ref.
        SOUNDOR_PRESETS_RENAME = 5,
        // A ref → nothing.
        SOUNDOR_PRESETS_DELETE = 6,
        // A ref → its file text, as a JSON string.
        SOUNDOR_PRESETS_EXPORT = 7,
        // → what presets carry now, as a `preset` value.
        SOUNDOR_PRESETS_CAPTURE = 8,
        // A ref → the preset's values, as a `preset` value.
        SOUNDOR_PRESETS_READ = 9,
        // {"value","history"?} → nothing.
        SOUNDOR_PRESETS_APPLY = 10,
        // A ref, or {"value","name"?} → nothing: it plays until it ends.
        SOUNDOR_PRESETS_AUDITION_START = 11,
        // → nothing.
        SOUNDOR_PRESETS_AUDITION_STOP = 12,
        // → {"ref","name","value"}, or null.
        SOUNDOR_PRESETS_AUDITION = 13,
    };

    // What soundor_controller_editor tells of an editor.
    enum SoundorEditorEvent : std::uint32_t
    {
        SOUNDOR_EDITOR_OPENED = 0,
        // Its state is another, or the same.
        SOUNDOR_EDITOR_CHANGED = 1,
        // Its state is not read.
        SOUNDOR_EDITOR_CLOSED = 2,
    };

    // SoundorControllerHost::requestEditorSize's answer.
    enum SoundorEditorRequest : std::int32_t
    {
        // The host is going to be asked.
        SOUNDOR_EDITOR_REQUEST_OK = 0,
        SOUNDOR_EDITOR_REQUEST_NOT_RESIZABLE = 1,
        SOUNDOR_EDITOR_REQUEST_CLOSED = 2,
        // The runtime cannot resize its editors.
        SOUNDOR_EDITOR_REQUEST_UNSUPPORTED = 3,
    };

    // An editor as soundor:ui has it: editorSize(), viewSize(), isVisible()
    // and isFocused().
    struct SoundorEditorState
    {
        double width;
        double height;
        double viewWidth;
        double viewHeight;
        double viewScale;
        double safeX;
        double safeY;
        double safeWidth;
        double safeHeight;
        std::uint32_t resizable;
        std::uint32_t visible;
        std::uint32_t focused;

        // A member, as a friend here would have C linkage, which clashes with
        // the operator== the Windows SDK declares for GUID.
        bool operator==(const SoundorEditorState&) const = default;
    };

    // The runtime's services. Every callback but wake runs on the control
    // thread; wake runs on any, until soundor_controller_destroy returns.
    struct SoundorControllerHost
    {
        std::uint32_t size;
        std::uint32_t abiVersion;
        void* user;
        // Asks for soundor_controller_run soon, on the control thread. Never blocks.
        void (*wake)(void* user);
        // Parameter `index`'s plain value, in the config's order.
        double (*parameterGet)(void* user, std::uint32_t index);
        // Edits parameter `index` as the UI does: 0, or nonzero when refused.
        std::int32_t (*parameterSet)(void* user, std::uint32_t index, double plain);
        // State field `index`'s value as state JSON, written to `out`: 0.
        std::int32_t (*stateGet)(void* user, std::uint32_t index, SoundorWriter out);
        // Sets state field `index` from its JSON: 0, or nonzero with the reason.
        std::int32_t (*stateSet)(void* user, std::uint32_t index, const std::uint8_t* json, std::size_t length,
                                 SoundorWriter error);
        // Undo and redo: 0, or nonzero when they failed; the queries 1 or 0.
        std::int32_t (*history)(void* user, std::uint32_t action);
        // A presets operation (SoundorPresetOperation) with its JSON input: 0
        // with its JSON result written to `out`, or nonzero with the reason.
        std::int32_t (*presets)(void* user, std::uint32_t operation, const std::uint8_t* input, std::size_t length,
                                SoundorWriter out);
        // Queues the event's wire-encoded fields. Nonzero if an editor took it.
        std::int32_t (*publishEvent)(void* user, std::uint32_t index, const std::uint8_t* data, std::size_t length);
        // Asks for an editor's size, in its logical pixels, whole ones of at
        // least 1, as requestEditorSize() does: a SoundorEditorRequest.
        std::int32_t (*requestEditorSize)(void* user, std::uint64_t editor, double width, double height);
    };

    struct SoundorControllerInfo
    {
        std::uint32_t size;
        std::uint32_t abiVersion;
        // 1 when the plugin exports a controller.
        std::uint32_t present;
        std::uint32_t methodCount;
        // Its descriptor, which the runtime compares with its own.
        const std::uint8_t* descriptor;
        std::size_t descriptorSize;
    };

    std::int32_t soundor_controller_info(SoundorControllerInfo* info);
    // `processor` is the plugin instance's processor handle (whose audio
    // resources the controller publishes to), or null.
    void* soundor_controller_create(const SoundorControllerHost* host, void* processor);
    void soundor_controller_destroy(void* handle);
    std::int32_t soundor_controller_call(void* handle, std::uint32_t method, const std::uint8_t* args,
                                         std::size_t length, SoundorWriter out);
    std::int32_t soundor_controller_start(void* handle, std::uint32_t method, std::uint64_t operation,
                                          const std::uint8_t* args, std::size_t length, SoundorWriter error);
    void soundor_controller_cancel(void* handle, std::uint64_t operation);
    std::int32_t soundor_controller_run(void* handle, std::uint64_t* operation, SoundorWriter out);
    // A saved document was restored: `report` is its restore report as JSON
    // (@soundor/core's RestoreReport), which the controller's `restored`
    // receives. A soundor_controller_call status; a failure's message written.
    std::int32_t soundor_controller_restored(void* handle, const std::uint8_t* report, std::size_t length,
                                             SoundorWriter error);
    // The services are ready: the controller's `initialized` runs, once,
    // before anything else is asked of it. A soundor_controller_call status,
    // as the hooks below; a failure's message written to `error`.
    std::int32_t soundor_controller_initialized(void* handle, SoundorWriter error);
    // A SoundorEditorEvent of editor `id`, which the engine numbers, never
    // twice for a controller; `state` may be null when it closed. The hooks
    // run now, or, told during one of the controller's own calls, from a
    // later soundor_controller_run.
    std::int32_t soundor_controller_editor(void* handle, std::uint32_t event, std::uint64_t id,
                                           const SoundorEditorState* state, SoundorWriter error);
    // A preset was loaded: `preset` is its ref's JSON. Its hook runs as an
    // editor's do.
    std::int32_t soundor_controller_preset_loaded(void* handle, const std::uint8_t* preset, std::size_t length,
                                                  SoundorWriter error);
    // What the processor plays instead of the plugin's own settings: `audition`
    // is {"ref","name","value"} as JSON, or null when it ended. Its hook runs
    // as an editor's do.
    std::int32_t soundor_controller_audition_changed(void* handle, const std::uint8_t* audition, std::size_t length,
                                                     SoundorWriter error);
    // A saved document written with schema version `from`, rewritten by the
    // plugin's migrate function (`export!(..., migrate)`): OK with its JSON
    // written to `out`, FAILED with the reason, or ABSENT without one. No
    // controller instance is needed: the processor calls it too.
    std::int32_t soundor_controller_migrate(std::uint32_t from, const std::uint8_t* document, std::size_t length,
                                            SoundorWriter out);
}
