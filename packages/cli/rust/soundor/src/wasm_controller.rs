//! Browser controller adapter: scalar exports and owned byte buffers rather
//! than C ABI structures, function pointers or pointers to processor objects.
#![cfg(target_arch = "wasm32")]
use crate::controller::{CallError, Event, Instance, Ran};
use crate::controller_ffi::{SoundorEditorState, editor_event_of};
use crate::host::{CONTROLLER_ABI_VERSION, Host, SoundorControllerHost, SoundorWriter};
use crate::plugin::{DESCRIPTOR, NativeMethods, ResourceSlots, WEB_INSTANCE_DESCRIPTOR};
use std::ffi::c_void;
use std::sync::Arc;

#[link(wasm_import_module = "soundor_controller")]
unsafe extern "C" {
    fn wake();
    fn service(operation: u32, index: u32, data: *const u8, length: usize) -> f64;
    fn read_service_result(data: *mut u8);
}
unsafe extern "C" fn host_wake(_: *mut c_void) {
    unsafe { wake() };
}
unsafe extern "C" fn parameter_get(_: *mut c_void, index: u32) -> f64 {
    unsafe { service(0, index, std::ptr::null(), 0) }
}
unsafe extern "C" fn parameter_set(_: *mut c_void, index: u32, value: f64) -> i32 {
    unsafe { service(1, index, (&value as *const f64).cast(), 8) as i32 }
}
fn text_service(operation: u32, index: u32, bytes: &[u8], out: SoundorWriter) -> i32 {
    let result = unsafe { service(operation, index, bytes.as_ptr(), bytes.len()) };
    let mut bytes = vec![0; result.abs() as usize];
    unsafe { read_service_result(bytes.as_mut_ptr()) };
    out.send(&bytes);
    if result < 0.0 { 1 } else { 0 }
}
unsafe extern "C" fn state_get(_: *mut c_void, index: u32, out: SoundorWriter) -> i32 {
    text_service(2, index, &[], out)
}
unsafe extern "C" fn state_set(
    _: *mut c_void,
    index: u32,
    data: *const u8,
    len: usize,
    out: SoundorWriter,
) -> i32 {
    text_service(
        3,
        index,
        unsafe { std::slice::from_raw_parts(data, len) },
        out,
    )
}
unsafe extern "C" fn history(_: *mut c_void, action: u32) -> i32 {
    unsafe { service(4, action, std::ptr::null(), 0) as i32 }
}
unsafe extern "C" fn presets(
    _: *mut c_void,
    operation: u32,
    data: *const u8,
    len: usize,
    out: SoundorWriter,
) -> i32 {
    text_service(
        5,
        operation,
        unsafe { std::slice::from_raw_parts(data, len) },
        out,
    )
}
unsafe extern "C" fn publish_event(_: *mut c_void, index: u32, data: *const u8, len: usize) -> i32 {
    unsafe { service(6, index, data, len) as i32 }
}
unsafe extern "C" fn request_editor_size(
    _: *mut c_void,
    editor: u64,
    width: f64,
    height: f64,
) -> i32 {
    let size = [width, height];
    // The browser numbers editors from 1, as operations.
    unsafe { service(7, editor as u32, size.as_ptr().cast(), 16) as i32 }
}
fn host() -> Host {
    Host::new(SoundorControllerHost {
        size: std::mem::size_of::<SoundorControllerHost>() as u32,
        abi_version: CONTROLLER_ABI_VERSION,
        user: std::ptr::null_mut(),
        wake: Some(host_wake),
        parameter_get: Some(parameter_get),
        parameter_set: Some(parameter_set),
        state_get: Some(state_get),
        state_set: Some(state_set),
        history: Some(history),
        presets: Some(presets),
        publish_event: Some(publish_event),
        request_editor_size: Some(request_editor_size),
    })
    .expect("browser host")
}

pub struct Handle<C: NativeMethods> {
    instance: Instance<C>,
    slots: Arc<ResourceSlots>,
    midi: Arc<crate::midi::MidiInbox>,
    input: Vec<u8>,
    output: Vec<u8>,
    operation: u32,
}
impl<C: NativeMethods> Default for Handle<C> {
    fn default() -> Self {
        let host = host();
        let wake = host.waker();
        let slots = Arc::new(ResourceSlots::default());
        let midi = Arc::new(crate::midi::MidiInbox::default());
        Self {
            instance: Instance::new(host, wake, slots.clone(), midi.clone()),
            slots,
            midi,
            input: Vec::new(),
            output: Vec::new(),
            operation: 0,
        }
    }
}
impl<C: NativeMethods> Handle<C> {
    pub fn midi_active(&mut self, active: bool) {
        self.midi.set_active(active);
    }
    pub fn midi_take(&mut self) {
        let (events, dropped) = self.midi.take_outgoing();
        self.output.clear();
        self.output.extend_from_slice(&dropped.to_le_bytes());
        for event in events {
            let wire = crate::midi_ffi::WireMidiEvent::encode(event);
            self.output
                .extend_from_slice(&wire.sample_offset.to_le_bytes());
            self.output.extend_from_slice(&wire.bytes);
            self.output.push(wire.source);
        }
    }
    pub fn midi_receive(&mut self, reset: bool) -> bool {
        if self.input.len() % 8 != 0 || self.input.len() > crate::midi::MIDI_CAPACITY * 8 {
            return false;
        }
        if reset {
            self.midi.discontinuity();
        }
        for record in self.input.chunks_exact(8) {
            let wire = crate::midi_ffi::WireMidiEvent {
                sample_offset: u32::from_le_bytes(record[..4].try_into().unwrap()),
                bytes: record[4..7].try_into().unwrap(),
                source: record[7],
            };
            let Ok(event) = wire.decode() else {
                return false;
            };
            self.midi.publish(event);
        }
        true
    }
    pub fn input(&mut self, length: usize) -> *mut u8 {
        self.input.resize(length, 0);
        self.input.as_mut_ptr()
    }
    pub fn output(&self) -> *const u8 {
        self.output.as_ptr()
    }
    pub fn length(&self) -> usize {
        self.output.len()
    }
    pub fn operation(&self) -> u32 {
        self.operation
    }
    pub fn call(&mut self, method: u32, operation: u32) -> i32 {
        let result = if operation == 0 {
            self.instance.call(method, &self.input)
        } else {
            self.instance
                .start(method, u64::from(operation), &self.input)
                .map(|()| Vec::new())
        };
        match result {
            Ok(bytes) => {
                self.output = bytes;
                0
            }
            Err(error) => {
                self.output = error.message().as_bytes().to_vec();
                1
            }
        }
    }
    pub fn cancel(&self, operation: u32) {
        self.instance.cancel(u64::from(operation));
    }
    pub fn run(&mut self) -> i32 {
        match self.instance.run() {
            Ok(Ran::Nothing) => 0,
            Ok(Ran::Task) => 1,
            Ok(Ran::Completion { operation, result }) => {
                self.operation = operation as u32;
                match result {
                    Ok(bytes) => {
                        self.output = bytes;
                        2
                    }
                    Err(message) => {
                        self.output = message.into_bytes();
                        3
                    }
                }
            }
            Err(error) => {
                self.output = error.message().as_bytes().to_vec();
                4
            }
            Ok(Ran::HookFailed(message)) => {
                self.output = message.into_bytes();
                5
            }
        }
    }
    fn told(&mut self, outcome: Result<(), CallError>) -> i32 {
        match outcome {
            Ok(()) => 0,
            Err(error) => {
                self.output = error.message().into_bytes();
                1
            }
        }
    }
    /// The controller's `initialized`, once.
    pub fn initialized(&mut self) -> i32 {
        let outcome = self.instance.initialized();
        self.told(outcome)
    }
    /// An editor's event; its state is the input, twelve float64s in
    /// `SoundorEditorState`'s order (none when it closed).
    pub fn editor(&mut self, event: u32, editor: u32) -> i32 {
        let mut values = [0.0; 12];
        for (value, bytes) in values.iter_mut().zip(self.input.chunks_exact(8)) {
            *value = f64::from_le_bytes(bytes.try_into().unwrap());
        }
        let flag = |value: f64| u32::from(value != 0.0);
        let state = SoundorEditorState {
            width: values[0],
            height: values[1],
            view_width: values[2],
            view_height: values[3],
            view_scale: values[4],
            safe_x: values[5],
            safe_y: values[6],
            safe_width: values[7],
            safe_height: values[8],
            resizable: flag(values[9]),
            visible: flag(values[10]),
            focused: flag(values[11]),
        };
        let outcome = editor_event_of(event, u64::from(editor), &state)
            .ok_or_else(|| CallError::Failed("unknown editor event".into()))
            .and_then(|event| self.instance.notify(event));
        self.told(outcome)
    }
    /// A preset was loaded: its ref's JSON is the input.
    pub fn preset_loaded(&mut self) -> i32 {
        let outcome = crate::presets::parse_ref(&String::from_utf8_lossy(&self.input))
            .map_err(|error| CallError::Failed(error.message().to_owned()))
            .and_then(|preset| self.instance.notify(Event::PresetLoaded(preset)));
        self.told(outcome)
    }
    /// An audition started, changed or ended: its JSON is the input, null for none.
    pub fn audition_changed(&mut self) -> i32 {
        let outcome = crate::presets::parse_audition(&String::from_utf8_lossy(&self.input))
            .map_err(|error| CallError::Failed(error.message().to_owned()))
            .and_then(|audition| self.instance.notify(Event::AuditionChanged(audition)));
        self.told(outcome)
    }
    /// A saved document was restored: its report's JSON is the input.
    pub fn restored(&mut self) -> i32 {
        match self.instance.restored(&self.input) {
            Ok(()) => 0,
            Err(error) => {
                self.output = error.message().as_bytes().to_vec();
                1
            }
        }
    }
    pub fn resources(&mut self) {
        self.output = self.slots.take_publications();
    }
}

pub fn instance_descriptor() -> &'static [u8] {
    WEB_INSTANCE_DESCRIPTOR
}

pub fn descriptor() -> &'static [u8] {
    DESCRIPTOR
}

thread_local! {
    // A migration's document in, and its result out: the browser calls one
    // export at a time, on one thread.
    static MIGRATION: std::cell::RefCell<(Vec<u8>, Vec<u8>)> = const {
        std::cell::RefCell::new((Vec::new(), Vec::new()))
    };
}

/// Room for a migration's document of `length` bytes.
pub fn migration_input(length: usize) -> *mut u8 {
    MIGRATION.with_borrow_mut(|(input, _)| {
        input.resize(length, 0);
        input.as_mut_ptr()
    })
}

/// The last migration's output: its pointer and length.
pub fn migration_output() -> (*const u8, usize) {
    MIGRATION.with_borrow(|(_, output)| (output.as_ptr(), output.len()))
}

/// Migrates the input document, written with schema `from`.
pub fn migrate(migrate: Option<fn(u32, &mut crate::Document)>, from: u32) -> i32 {
    let Some(migrate) = migrate else {
        return crate::controller_ffi::status::ABSENT;
    };
    MIGRATION.with_borrow_mut(|(input, output)| {
        let text = String::from_utf8_lossy(input).into_owned();
        match crate::document::run(migrate, from, &text) {
            Ok(migrated) => {
                *output = migrated.into_bytes();
                crate::controller_ffi::status::OK
            }
            Err(message) => {
                *output = message.into_bytes();
                crate::controller_ffi::status::FAILED
            }
        }
    })
}
