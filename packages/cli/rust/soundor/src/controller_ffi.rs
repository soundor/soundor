//! The controller's C ABI: what [`export!`](crate::export) defines beside
//! the processor's, and what a native runtime calls (the engine's
//! `RustControllerAbi.h` declares the same).
//!
//! - Every structure starts with its `size` and the
//!   [`CONTROLLER_ABI_VERSION`]; the engine checks the controller's
//!   descriptor, its native methods and types, against what it was
//!   generated from.
//! - A controller is an opaque handle, one per plugin instance, made by
//!   `create` and freed by `destroy`. Every call but `create` and `destroy`
//!   is on the control thread, one at a time; `destroy` too, after the
//!   others.
//! - Arguments and results cross as [`crate::wire`] bytes. Bytes for the
//!   other side go through a [`SoundorWriter`], which copies them, so each
//!   side frees only its own memory.
//! - Nothing unwinds across the boundary: a panic becomes a status and a
//!   message.

use std::ffi::c_void;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;

use crate::controller::{CallError, Event, Instance, Ran};
use crate::editor::{EditorSize, EditorState, LayoutRect, ViewSize};
use crate::ffi::Handle;
use crate::host::Host;
pub use crate::host::{
    CONTROLLER_ABI_VERSION, HistoryAction, SoundorControllerHost, SoundorWriter, editor_request,
};
use crate::plugin::{DESCRIPTOR, METHODS, NativeMethods, ResourceSlots};
use crate::presets::{parse_audition, parse_ref};
use crate::processor::Processor;

/// What the controller was built from.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct SoundorControllerInfo {
    pub size: u32,
    pub abi_version: u32,
    /// Always 1 for plugins built with this SDK. Retained in the native
    /// ABI so runtimes can diagnose an older processor-only build.
    pub present: u32,
    pub method_count: u32,
    /// The descriptor of its native methods and types, as the runtime's
    /// generated code has it: equal bytes, or a stale build.
    pub descriptor: *const u8,
    pub descriptor_size: usize,
}

impl Default for SoundorControllerInfo {
    fn default() -> Self {
        Self {
            size: 0,
            abi_version: 0,
            present: 0,
            method_count: 0,
            descriptor: std::ptr::null(),
            descriptor_size: 0,
        }
    }
}

/// A call's status.
pub mod status {
    /// It succeeded; the result was written.
    pub const OK: i32 = 0;
    /// The method failed; its message was written.
    pub const FAILED: i32 = 1;
    /// No such method, the other kind of method, or malformed arguments.
    pub const INVALID: i32 = 2;
    /// The controller panicked; the message was written.
    pub const PANICKED: i32 = 3;
    /// A call during one of the controller's own calls.
    pub const REENTRANT: i32 = 4;
    /// The plugin instance shut down.
    pub const SHUT_DOWN: i32 = 5;
    /// The plugin has no `migrate` function: nothing was written.
    pub const ABSENT: i32 = 6;
}

/// What `soundor_controller_run` did.
pub mod ran {
    /// The control queue was empty.
    pub const NOTHING: i32 = 0;
    /// It ran one scheduled callback.
    pub const TASK: i32 = 1;
    /// An async method succeeded: its operation, and its result written.
    pub const COMPLETED: i32 = 2;
    /// An async method failed: its operation, and its message written.
    pub const FAILED: i32 = 3;
    /// Called during one of the controller's own calls.
    pub const REENTRANT: i32 = 4;
    /// A hook that had to wait ran and failed: its message written.
    pub const HOOK_FAILED: i32 = 5;
}

/// What `soundor_controller_editor` tells of an editor.
pub mod editor_event {
    /// It opened.
    pub const OPENED: u32 = 0;
    /// Its state is another, or the same.
    pub const CHANGED: u32 = 1;
    /// It closed; its state is not read.
    pub const CLOSED: u32 = 2;
}

/// An editor, as its runtime has it: `soundor:ui`'s `editorSize()`,
/// `viewSize()`, `isVisible()` and `isFocused()`.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SoundorEditorState {
    pub width: f64,
    pub height: f64,
    pub view_width: f64,
    pub view_height: f64,
    pub view_scale: f64,
    pub safe_x: f64,
    pub safe_y: f64,
    pub safe_width: f64,
    pub safe_height: f64,
    pub resizable: u32,
    pub visible: u32,
    pub focused: u32,
}

impl From<&SoundorEditorState> for EditorState {
    fn from(state: &SoundorEditorState) -> Self {
        Self {
            visible: state.visible != 0,
            focused: state.focused != 0,
            size: EditorSize {
                width: state.width,
                height: state.height,
                resizable: state.resizable != 0,
            },
            view_size: ViewSize {
                width: state.view_width,
                height: state.view_height,
                scale: state.view_scale,
                safe_area: LayoutRect {
                    x: state.safe_x,
                    y: state.safe_y,
                    width: state.safe_width,
                    height: state.safe_height,
                },
            },
        }
    }
}

/// The controller's event for an editor's, or `None` for an unknown one.
pub(crate) fn editor_event_of(event: u32, id: u64, state: &SoundorEditorState) -> Option<Event> {
    match event {
        editor_event::OPENED => Some(Event::EditorOpened(id, state.into())),
        editor_event::CHANGED => Some(Event::EditorChanged(id, state.into())),
        editor_event::CLOSED => Some(Event::EditorClosed(id)),
        _ => None,
    }
}

fn code(error: &CallError) -> i32 {
    match error {
        CallError::NoSuchMethod | CallError::WrongKind | CallError::Malformed(_) => status::INVALID,
        CallError::Reentrant => status::REENTRANT,
        CallError::ShutDown => status::SHUT_DOWN,
        CallError::Panicked(_) => status::PANICKED,
        CallError::Failed(_) => status::FAILED,
    }
}

/// `soundor_controller_info`.
pub fn info(present: bool) -> SoundorControllerInfo {
    SoundorControllerInfo {
        size: std::mem::size_of::<SoundorControllerInfo>() as u32,
        abi_version: CONTROLLER_ABI_VERSION,
        present: u32::from(present),
        method_count: METHODS.len() as u32,
        descriptor: DESCRIPTOR.as_ptr(),
        descriptor_size: DESCRIPTOR.len(),
    }
}

/// The controller behind a handle.
pub struct ControllerHandle<C: NativeMethods> {
    instance: Instance<C>,
}

/// `soundor_controller_create`: null when `host` is not usable, or a store's
/// construction panicked. `processor` is the plugin instance's processor
/// (`soundor_processor_create`'s handle), whose audio resources the
/// controller publishes to, or null for none.
///
/// # Safety
///
/// `host` is null or valid for the call, and its callbacks valid until
/// `destroy`; `processor` is null or a live handle of `P`, used only during
/// the call.
pub unsafe fn create<P: Processor, C: NativeMethods>(
    host: *const SoundorControllerHost,
    processor: *mut c_void,
) -> *mut ControllerHandle<C> {
    catch_unwind(AssertUnwindSafe(|| {
        // SAFETY: a non-null host starts with its size, even for other ABI versions.
        if host.is_null()
            || unsafe { host.cast::<u32>().read() }
                < std::mem::size_of::<SoundorControllerHost>() as u32
        {
            return std::ptr::null_mut();
        }
        // SAFETY: the size covers this version of the table.
        let Some(host) = Host::new(unsafe { host.read() }) else {
            return std::ptr::null_mut();
        };
        // SAFETY: as the caller promises.
        let slots = match unsafe { processor.cast::<Handle<P>>().as_ref() } {
            Some(processor) => processor.resource_slots(),
            None => Arc::new(ResourceSlots::default()),
        };
        let midi = match unsafe { processor.cast::<Handle<P>>().as_ref() } {
            Some(processor) => processor.midi(),
            None => Arc::new(crate::midi::MidiInbox::default()),
        };
        let wake = host.waker();
        Box::into_raw(Box::new(ControllerHandle {
            instance: Instance::<C>::new(host, wake, slots, midi),
        }))
    }))
    .unwrap_or(std::ptr::null_mut())
}

/// `soundor_controller_destroy`: shuts the controller down (its hooks for
/// editors still open and its `shutdown` run, with the host's callbacks still
/// valid; then its queued
/// callbacks never run, its tasks are dropped, its worker joined) and frees
/// it.
///
/// # Safety
///
/// `handle` is null, or came from [`create`] and is not used again.
pub unsafe fn destroy<C: NativeMethods>(handle: *mut ControllerHandle<C>) {
    if handle.is_null() {
        return;
    }
    // SAFETY: as the caller promises.
    let owned = unsafe { Box::from_raw(handle) };
    let _ = catch_unwind(AssertUnwindSafe(move || drop(owned)));
}

/// # Safety
///
/// `pointer` is null or valid for `length` bytes.
unsafe fn bytes<'a>(pointer: *const u8, length: usize) -> &'a [u8] {
    if pointer.is_null() || length == 0 {
        &[]
    } else {
        // SAFETY: as the caller promises.
        unsafe { std::slice::from_raw_parts(pointer, length) }
    }
}

/// `soundor_controller_call`: a synchronous method, its result (or its
/// failure's message) written to `out`.
///
/// # Safety
///
/// `handle` came from [`create`]; `args` is valid for `length` bytes.
pub unsafe fn call<C: NativeMethods>(
    handle: *mut ControllerHandle<C>,
    method: u32,
    args: *const u8,
    length: usize,
    out: SoundorWriter,
) -> i32 {
    // SAFETY: as the caller promises.
    let Some(handle) = (unsafe { handle.as_ref() }) else {
        return status::INVALID;
    };
    // SAFETY: as the caller promises.
    let args = unsafe { bytes(args, length) };
    match catch_unwind(AssertUnwindSafe(|| handle.instance.call(method, args))) {
        Ok(Ok(result)) => {
            out.send(&result);
            status::OK
        }
        Ok(Err(error)) => {
            out.send(error.message().as_bytes());
            code(&error)
        }
        Err(_) => status::PANICKED,
    }
}

/// `soundor_controller_start`: starts an async method as `operation`; its
/// completion comes back from `soundor_controller_run`. On a failure to
/// start, its message is written to `error`.
///
/// # Safety
///
/// As [`call`].
pub unsafe fn start<C: NativeMethods>(
    handle: *mut ControllerHandle<C>,
    method: u32,
    operation: u64,
    args: *const u8,
    length: usize,
    error: SoundorWriter,
) -> i32 {
    // SAFETY: as the caller promises.
    let Some(handle) = (unsafe { handle.as_ref() }) else {
        return status::INVALID;
    };
    // SAFETY: as the caller promises.
    let args = unsafe { bytes(args, length) };
    match catch_unwind(AssertUnwindSafe(|| {
        handle.instance.start(method, operation, args)
    })) {
        Ok(Ok(())) => status::OK,
        Ok(Err(failure)) => {
            error.send(failure.message().as_bytes());
            code(&failure)
        }
        Err(_) => status::PANICKED,
    }
}

/// `soundor_controller_cancel`: `operation`'s completion never comes back,
/// and its future is dropped.
///
/// # Safety
///
/// `handle` came from [`create`].
pub unsafe fn cancel<C: NativeMethods>(handle: *mut ControllerHandle<C>, operation: u64) {
    // SAFETY: as the caller promises.
    if let Some(handle) = unsafe { handle.as_ref() } {
        let _ = catch_unwind(AssertUnwindSafe(|| handle.instance.cancel(operation)));
    }
}

/// `soundor_controller_run`: runs the control queue's next item (see
/// [`ran`]). Call it again until it returns [`ran::NOTHING`], letting the
/// rest of the control thread's work run in between as it needs.
///
/// # Safety
///
/// `handle` came from [`create`]; `operation` is writable.
pub unsafe fn run<C: NativeMethods>(
    handle: *mut ControllerHandle<C>,
    operation: *mut u64,
    out: SoundorWriter,
) -> i32 {
    // SAFETY: as the caller promises.
    let (Some(handle), Some(operation)) =
        (unsafe { handle.as_ref() }, unsafe { operation.as_mut() })
    else {
        return ran::NOTHING;
    };
    match catch_unwind(AssertUnwindSafe(|| handle.instance.run())) {
        Ok(Ok(Ran::Nothing)) | Err(_) => ran::NOTHING,
        Ok(Ok(Ran::Task)) => ran::TASK,
        Ok(Ok(Ran::Completion {
            operation: id,
            result,
        })) => {
            *operation = id;
            match result {
                Ok(bytes) => {
                    out.send(&bytes);
                    ran::COMPLETED
                }
                Err(message) => {
                    out.send(message.as_bytes());
                    ran::FAILED
                }
            }
        }
        Ok(Ok(Ran::HookFailed(message))) => {
            out.send(message.as_bytes());
            ran::HOOK_FAILED
        }
        Ok(Err(_)) => ran::REENTRANT,
    }
}

/// `soundor_controller_restored`: a saved document was restored; `report`
/// is its restore report's JSON, which the controller's
/// [`restored`](crate::Controller::restored) receives. A failure's message
/// is written to `error`.
///
/// # Safety
///
/// `handle` came from [`create`]; `report` is valid for `length` bytes.
pub unsafe fn restored<C: NativeMethods>(
    handle: *mut ControllerHandle<C>,
    report: *const u8,
    length: usize,
    error: SoundorWriter,
) -> i32 {
    // SAFETY: as the caller promises.
    let Some(handle) = (unsafe { handle.as_ref() }) else {
        return status::INVALID;
    };
    // SAFETY: as the caller promises.
    let report = unsafe { bytes(report, length) };
    match catch_unwind(AssertUnwindSafe(|| handle.instance.restored(report))) {
        Ok(Ok(())) => status::OK,
        Ok(Err(failure)) => {
            error.send(failure.message().as_bytes());
            code(&failure)
        }
        Err(_) => status::PANICKED,
    }
}

/// A hook's outcome as a status, its failure's message written to `error`.
fn told(error: SoundorWriter, hook: impl FnOnce() -> Result<(), CallError>) -> i32 {
    match catch_unwind(AssertUnwindSafe(hook)) {
        Ok(Ok(())) => status::OK,
        Ok(Err(failure)) => {
            error.send(failure.message().as_bytes());
            code(&failure)
        }
        Err(_) => status::PANICKED,
    }
}

/// `soundor_controller_initialized`: the runtime's services are ready; the
/// controller's [`initialized`](crate::Controller::initialized) runs, once,
/// before anything else is asked of it. `destroy` then runs its
/// [`shutdown`](crate::Controller::shutdown).
///
/// # Safety
///
/// `handle` came from [`create`].
pub unsafe fn initialized<C: NativeMethods>(
    handle: *mut ControllerHandle<C>,
    error: SoundorWriter,
) -> i32 {
    // SAFETY: as the caller promises.
    let Some(handle) = (unsafe { handle.as_ref() }) else {
        return status::INVALID;
    };
    told(error, || handle.instance.initialized())
}

/// `soundor_controller_editor`: an [`editor_event`] of the editor `id`,
/// which the runtime's engine numbered, never twice for one controller. The
/// hooks it calls run before this returns, or when it is told during one of
/// the controller's own calls, from a later `soundor_controller_run`.
///
/// # Safety
///
/// `handle` came from [`create`]; `state` is valid, or null for
/// [`editor_event::CLOSED`].
pub unsafe fn editor<C: NativeMethods>(
    handle: *mut ControllerHandle<C>,
    event: u32,
    id: u64,
    state: *const SoundorEditorState,
    error: SoundorWriter,
) -> i32 {
    // SAFETY: as the caller promises.
    let (Some(handle), state) = (unsafe { handle.as_ref() }, unsafe { state.as_ref() }) else {
        return status::INVALID;
    };
    if state.is_none() && event != editor_event::CLOSED {
        return status::INVALID;
    }
    let Some(event) = editor_event_of(event, id, state.unwrap_or(&SoundorEditorState::default()))
    else {
        return status::INVALID;
    };
    told(error, || handle.instance.notify(event))
}

/// `soundor_controller_preset_loaded`: a preset was loaded, `preset` its
/// ref's JSON. Its hook runs as [`editor`]'s do.
///
/// # Safety
///
/// `handle` came from [`create`]; `preset` is valid for `length` bytes.
pub unsafe fn preset_loaded<C: NativeMethods>(
    handle: *mut ControllerHandle<C>,
    preset: *const u8,
    length: usize,
    error: SoundorWriter,
) -> i32 {
    // SAFETY: as the caller promises.
    let Some(handle) = (unsafe { handle.as_ref() }) else {
        return status::INVALID;
    };
    // SAFETY: as the caller promises.
    let preset = String::from_utf8_lossy(unsafe { bytes(preset, length) });
    told(error, || {
        let preset = parse_ref(&preset).map_err(|e| CallError::Failed(e.message().to_owned()))?;
        handle.instance.notify(Event::PresetLoaded(preset))
    })
}

/// `soundor_controller_audition_changed`: an audition started, changed or
/// ended, `audition` its JSON (`{ ref, name, value }`, or null for none). Its
/// hook runs as [`editor`]'s do.
///
/// # Safety
///
/// `handle` came from [`create`]; `audition` is valid for `length` bytes.
pub unsafe fn audition_changed<C: NativeMethods>(
    handle: *mut ControllerHandle<C>,
    audition: *const u8,
    length: usize,
    error: SoundorWriter,
) -> i32 {
    // SAFETY: as the caller promises.
    let Some(handle) = (unsafe { handle.as_ref() }) else {
        return status::INVALID;
    };
    // SAFETY: as the caller promises.
    let audition = String::from_utf8_lossy(unsafe { bytes(audition, length) });
    told(error, || {
        let audition =
            parse_audition(&audition).map_err(|e| CallError::Failed(e.message().to_owned()))?;
        handle.instance.notify(Event::AuditionChanged(audition))
    })
}

/// `soundor_controller_migrate`: `json`, a saved document written with
/// schema `from`, rewritten by the plugin's `migrate` function, its JSON
/// written to `out`; [`status::ABSENT`] when the plugin has none, and the
/// failure's message on a failure.
///
/// # Safety
///
/// `json` is valid for `length` bytes.
pub unsafe fn migrate(
    migrate: Option<fn(u32, &mut crate::Document)>,
    from: u32,
    json: *const u8,
    length: usize,
    out: SoundorWriter,
) -> i32 {
    let Some(migrate) = migrate else {
        return status::ABSENT;
    };
    // SAFETY: as the caller promises.
    let text = String::from_utf8_lossy(unsafe { bytes(json, length) });
    match crate::document::run(migrate, from, &text) {
        Ok(migrated) => {
            out.send(migrated.as_bytes());
            status::OK
        }
        Err(message) => {
            out.send(message.as_bytes());
            status::FAILED
        }
    }
}

/// The exported functions, for tests that call the very symbols a runtime
/// links (see [`crate::testing::NativeController`]).
#[derive(Clone, Copy)]
pub struct ControllerExports {
    pub info: unsafe extern "C" fn(*mut SoundorControllerInfo) -> i32,
    pub create: unsafe extern "C" fn(*const SoundorControllerHost, *mut c_void) -> *mut c_void,
    pub destroy: unsafe extern "C" fn(*mut c_void),
    pub call: unsafe extern "C" fn(*mut c_void, u32, *const u8, usize, SoundorWriter) -> i32,
    pub start: unsafe extern "C" fn(*mut c_void, u32, u64, *const u8, usize, SoundorWriter) -> i32,
    pub cancel: unsafe extern "C" fn(*mut c_void, u64),
    pub run: unsafe extern "C" fn(*mut c_void, *mut u64, SoundorWriter) -> i32,
    pub restored: unsafe extern "C" fn(*mut c_void, *const u8, usize, SoundorWriter) -> i32,
    pub initialized: unsafe extern "C" fn(*mut c_void, SoundorWriter) -> i32,
    pub editor: unsafe extern "C" fn(
        *mut c_void,
        u32,
        u64,
        *const SoundorEditorState,
        SoundorWriter,
    ) -> i32,
    pub preset_loaded: unsafe extern "C" fn(*mut c_void, *const u8, usize, SoundorWriter) -> i32,
    pub audition_changed: unsafe extern "C" fn(*mut c_void, *const u8, usize, SoundorWriter) -> i32,
    pub migrate: unsafe extern "C" fn(u32, *const u8, usize, SoundorWriter) -> i32,
}

/// Defines the controller's C functions for `export!`.
#[doc(hidden)]
#[macro_export]
macro_rules! __export_controller {
    (@symbols $present:expr, $create:expr, $destroy:expr, $call:expr, $start:expr, $cancel:expr, $run:expr, $restored:expr, $initialized:expr, $editor:expr, $preset_loaded:expr, $audition_changed:expr, $migrate:expr) => {
        /// The controller's ABI, as `soundor::export!` defines it.
        #[doc(hidden)]
        #[cfg(not(target_family = "wasm"))]
        pub mod __soundor_controller_exports {
            use super::*;
            use ::std::ffi::c_void;
            use $crate::ffi::controller::{
                SoundorControllerHost, SoundorControllerInfo, SoundorEditorState, SoundorWriter,
            };

            /// Fills in what the controller was built from.
            ///
            /// # Safety
            /// `info` is null or writable.
            #[unsafe(no_mangle)]
            pub unsafe extern "C" fn soundor_controller_info(info: *mut SoundorControllerInfo) -> i32 {
                // SAFETY: as the caller promises.
                match unsafe { info.as_mut() } {
                    Some(info) => {
                        *info = $crate::ffi::controller::info($present);
                        0
                    }
                    None => 1,
                }
            }

            /// # Safety
            /// See `soundor::ffi::controller::create`.
            #[unsafe(no_mangle)]
            pub unsafe extern "C" fn soundor_controller_create(
                host: *const SoundorControllerHost,
                processor: *mut c_void,
            ) -> *mut c_void {
                // SAFETY: as the caller promises.
                unsafe { ($create)(host, processor) }
            }

            /// # Safety
            /// See `soundor::ffi::controller::destroy`.
            #[unsafe(no_mangle)]
            pub unsafe extern "C" fn soundor_controller_destroy(handle: *mut c_void) {
                // SAFETY: as the caller promises.
                unsafe { ($destroy)(handle) }
            }

            /// # Safety
            /// See `soundor::ffi::controller::call`.
            #[unsafe(no_mangle)]
            pub unsafe extern "C" fn soundor_controller_call(
                handle: *mut c_void,
                method: u32,
                args: *const u8,
                length: usize,
                out: SoundorWriter,
            ) -> i32 {
                // SAFETY: as the caller promises.
                unsafe { ($call)(handle, method, args, length, out) }
            }

            /// # Safety
            /// See `soundor::ffi::controller::start`.
            #[unsafe(no_mangle)]
            pub unsafe extern "C" fn soundor_controller_start(
                handle: *mut c_void,
                method: u32,
                operation: u64,
                args: *const u8,
                length: usize,
                error: SoundorWriter,
            ) -> i32 {
                // SAFETY: as the caller promises.
                unsafe { ($start)(handle, method, operation, args, length, error) }
            }

            /// # Safety
            /// See `soundor::ffi::controller::cancel`.
            #[unsafe(no_mangle)]
            pub unsafe extern "C" fn soundor_controller_cancel(handle: *mut c_void, operation: u64) {
                // SAFETY: as the caller promises.
                unsafe { ($cancel)(handle, operation) }
            }

            /// # Safety
            /// See `soundor::ffi::controller::run`.
            #[unsafe(no_mangle)]
            pub unsafe extern "C" fn soundor_controller_run(
                handle: *mut c_void,
                operation: *mut u64,
                out: SoundorWriter,
            ) -> i32 {
                // SAFETY: as the caller promises.
                unsafe { ($run)(handle, operation, out) }
            }

            /// # Safety
            /// See `soundor::ffi::controller::restored`.
            #[unsafe(no_mangle)]
            pub unsafe extern "C" fn soundor_controller_restored(
                handle: *mut c_void,
                report: *const u8,
                length: usize,
                error: SoundorWriter,
            ) -> i32 {
                // SAFETY: as the caller promises.
                unsafe { ($restored)(handle, report, length, error) }
            }

            /// # Safety
            /// See `soundor::ffi::controller::initialized`.
            #[unsafe(no_mangle)]
            pub unsafe extern "C" fn soundor_controller_initialized(
                handle: *mut c_void,
                error: SoundorWriter,
            ) -> i32 {
                // SAFETY: as the caller promises.
                unsafe { ($initialized)(handle, error) }
            }

            /// # Safety
            /// See `soundor::ffi::controller::editor`.
            #[unsafe(no_mangle)]
            pub unsafe extern "C" fn soundor_controller_editor(
                handle: *mut c_void,
                event: u32,
                id: u64,
                state: *const SoundorEditorState,
                error: SoundorWriter,
            ) -> i32 {
                // SAFETY: as the caller promises.
                unsafe { ($editor)(handle, event, id, state, error) }
            }

            /// # Safety
            /// See `soundor::ffi::controller::preset_loaded`.
            #[unsafe(no_mangle)]
            pub unsafe extern "C" fn soundor_controller_preset_loaded(
                handle: *mut c_void,
                preset: *const u8,
                length: usize,
                error: SoundorWriter,
            ) -> i32 {
                // SAFETY: as the caller promises.
                unsafe { ($preset_loaded)(handle, preset, length, error) }
            }

            /// # Safety
            /// See `soundor::ffi::controller::audition_changed`.
            #[unsafe(no_mangle)]
            pub unsafe extern "C" fn soundor_controller_audition_changed(
                handle: *mut c_void,
                audition: *const u8,
                length: usize,
                error: SoundorWriter,
            ) -> i32 {
                // SAFETY: as the caller promises.
                unsafe { ($audition_changed)(handle, audition, length, error) }
            }

            /// # Safety
            /// See `soundor::ffi::controller::migrate`.
            #[unsafe(no_mangle)]
            pub unsafe extern "C" fn soundor_controller_migrate(
                from: u32,
                json: *const u8,
                length: usize,
                out: SoundorWriter,
            ) -> i32 {
                // SAFETY: as the caller promises.
                unsafe { $crate::ffi::controller::migrate($migrate, from, json, length, out) }
            }

            /// The functions above, for tests.
            pub fn exports() -> $crate::ffi::controller::ControllerExports {
                $crate::ffi::controller::ControllerExports {
                    info: soundor_controller_info,
                    create: soundor_controller_create,
                    destroy: soundor_controller_destroy,
                    call: soundor_controller_call,
                    start: soundor_controller_start,
                    cancel: soundor_controller_cancel,
                    run: soundor_controller_run,
                    restored: soundor_controller_restored,
                    initialized: soundor_controller_initialized,
                    editor: soundor_controller_editor,
                    preset_loaded: soundor_controller_preset_loaded,
                    audition_changed: soundor_controller_audition_changed,
                    migrate: soundor_controller_migrate,
                }
            }
        }
    };
    ($processor:ty, $controller:ty, $migrate:expr) => {
        $crate::__export_controller!(@symbols true,
            |host: *const SoundorControllerHost, processor: *mut c_void| -> *mut c_void {
                // SAFETY: as the exported function's caller promises.
                unsafe { $crate::ffi::controller::create::<$processor, $controller>(host, processor) }.cast()
            },
            |handle: *mut c_void| {
                // SAFETY: as above.
                unsafe { $crate::ffi::controller::destroy::<$controller>(handle.cast()) }
            },
            |handle: *mut c_void, method: u32, args: *const u8, length: usize, out: SoundorWriter| -> i32 {
                // SAFETY: as above.
                unsafe { $crate::ffi::controller::call::<$controller>(handle.cast(), method, args, length, out) }
            },
            |handle: *mut c_void, method: u32, operation: u64, args: *const u8, length: usize, error: SoundorWriter| -> i32 {
                // SAFETY: as above.
                unsafe {
                    $crate::ffi::controller::start::<$controller>(handle.cast(), method, operation, args, length, error)
                }
            },
            |handle: *mut c_void, operation: u64| {
                // SAFETY: as above.
                unsafe { $crate::ffi::controller::cancel::<$controller>(handle.cast(), operation) }
            },
            |handle: *mut c_void, operation: *mut u64, out: SoundorWriter| -> i32 {
                // SAFETY: as above.
                unsafe { $crate::ffi::controller::run::<$controller>(handle.cast(), operation, out) }
            },
            |handle: *mut c_void, report: *const u8, length: usize, error: SoundorWriter| -> i32 {
                // SAFETY: as above.
                unsafe { $crate::ffi::controller::restored::<$controller>(handle.cast(), report, length, error) }
            },
            |handle: *mut c_void, error: SoundorWriter| -> i32 {
                // SAFETY: as above.
                unsafe { $crate::ffi::controller::initialized::<$controller>(handle.cast(), error) }
            },
            |handle: *mut c_void, event: u32, id: u64, state: *const SoundorEditorState, error: SoundorWriter| -> i32 {
                // SAFETY: as above.
                unsafe { $crate::ffi::controller::editor::<$controller>(handle.cast(), event, id, state, error) }
            },
            |handle: *mut c_void, preset: *const u8, length: usize, error: SoundorWriter| -> i32 {
                // SAFETY: as above.
                unsafe { $crate::ffi::controller::preset_loaded::<$controller>(handle.cast(), preset, length, error) }
            },
            |handle: *mut c_void, audition: *const u8, length: usize, error: SoundorWriter| -> i32 {
                // SAFETY: as above.
                unsafe { $crate::ffi::controller::audition_changed::<$controller>(handle.cast(), audition, length, error) }
            },
            $migrate
        );
    };
}
