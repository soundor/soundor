//! Tests of a controller in plain Rust: [`TestController`] runs the very
//! controller a runtime runs (its stores, control queue, worker and
//! dispatch), with a [`TestHost`] standing in for the runtime's services.

use std::ffi::c_void;
use std::future::Future;
use std::pin::pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, Wake, Waker};
use std::thread::Thread;
use std::time::{Duration, Instant};

use crate::controller::{AsyncTaskContext, CallError, Event, Instance, Ran, TaskContext};
use crate::editor::{Editor, EditorSize, EditorState, LayoutRect, ViewSize};
use crate::host::{
    CONTROLLER_ABI_VERSION, HistoryAction, Host, SoundorControllerHost, SoundorWriter,
    editor_request,
};
use crate::json::{self, Json};
use crate::plugin::{
    METHODS, NativeMethods, PARAMETER_IDS, PARAMETER_KINDS, PRESET_PARAMETERS, PRESET_STATE,
    PRESET_VALUES, PRESETS, Parameters, RESET_PARAMETERS, RESET_STATE, ResourceSlots,
    SCHEMA_VERSION, STATE_DEFAULTS, STATE_FIELDS, STATE_LIFETIMES, STATE_MAX_LENGTHS,
};
use crate::presets::{Audition, ParameterKind, PresetRef, PresetSource, PresetValue};
use crate::processor::Processor;
use crate::state::StateLifetime;
use crate::testing::TestProcessor;

/// What the controller changed, as [`TestHost`] records it for undo.
#[derive(Clone, Debug, PartialEq)]
enum Change {
    Parameter {
        index: usize,
        before: f64,
        after: f64,
    },
    State {
        index: usize,
        before: String,
        after: String,
    },
    /// A recorded `presets.apply_recorded()`: everything it changed.
    Applied {
        before: Box<Settings>,
        after: Box<Settings>,
    },
}

/// What a preset value sets.
#[derive(Clone, Debug, PartialEq)]
struct Settings {
    parameters: Vec<f64>,
    state: Vec<String>,
    selected: Option<PresetRef>,
    selected_name: String,
}

#[derive(Default)]
struct Services {
    parameters: Vec<f64>,
    state: Vec<String>,
    undo: Vec<Change>,
    redo: Vec<Change>,
    history: Vec<HistoryAction>,
    presets: Vec<PresetRef>,
    selected: Option<PresetRef>,
    // The name an applied value had for it, should it not be in the list.
    selected_name: String,
    audition: Option<Audition>,
    // Loads and auditions the controller is still to be told of.
    news: std::collections::VecDeque<Event>,
    // The open editors, and whether each can be resized.
    editors: Vec<(u64, bool)>,
    resizes: Vec<(u64, f64, f64)>,
    // User presets: id and name.
    user: Vec<(String, String)>,
    // Their values, by id: as they were saved.
    user_values: std::collections::HashMap<String, Json>,
}

impl Services {
    fn settings(&self) -> Settings {
        Settings {
            parameters: self.parameters.clone(),
            state: self.state.clone(),
            selected: self.selected.clone(),
            selected_name: self.selected_name.clone(),
        }
    }

    fn set_settings(&mut self, settings: &Settings) {
        self.parameters.clone_from(&settings.parameters);
        self.state.clone_from(&settings.state);
        self.selected.clone_from(&settings.selected);
        self.selected_name.clone_from(&settings.selected_name);
    }

    fn set_audition(&mut self, next: Option<Audition>) {
        if self.audition == next {
            return;
        }
        self.audition.clone_from(&next);
        match self.news.back_mut() {
            Some(Event::AuditionChanged(last)) => *last = next,
            _ => self.news.push_back(Event::AuditionChanged(next)),
        }
    }

    /// A user preset was overwritten, renamed or deleted: what plays follows
    /// it to `preset`, or ends.
    fn follow_audition(
        &mut self,
        from: &PresetRef,
        preset: Option<&PresetRef>,
    ) -> Result<(), String> {
        let playing = self
            .audition
            .as_ref()
            .and_then(|audition| audition.preset.as_ref());
        if playing != Some(from) {
            return Ok(());
        }
        let next = preset.map(|preset| audition_of(self, preset)).transpose()?;
        self.set_audition(next);
        Ok(())
    }

    /// What a preset load sets back to its default.
    fn reset_for_preset(&mut self) {
        let defaults = default_parameters();
        for index in RESET_PARAMETERS {
            self.parameters[*index] = defaults[*index];
        }
        for index in RESET_STATE {
            self.state[*index] = STATE_DEFAULTS[*index].to_owned();
        }
    }

    /// What presets carry, as a preset value's `parameters` and `state`.
    fn carried(&self) -> Result<Vec<(String, Json)>, String> {
        let parameters = PRESET_PARAMETERS
            .iter()
            .map(|&index| {
                let plain = self.parameters[index];
                let value = match PARAMETER_KINDS[index] {
                    ParameterKind::Number => Json::from(plain),
                    ParameterKind::Boolean => Json::Bool(plain >= 0.5),
                    ParameterKind::Choice(values) => values
                        .get(plain.max(0.0) as usize)
                        .map_or(Json::Null, |value| Json::from(*value)),
                };
                (PARAMETER_IDS[index].to_owned(), value)
            })
            .collect();
        let state = PRESET_STATE
            .iter()
            .map(|&index| {
                json::parse(&self.state[index])
                    .map(|value| (STATE_FIELDS[index].to_owned(), value))
                    .map_err(|error| error.0)
            })
            .collect::<Result<_, _>>()?;
        Ok(vec![
            ("parameters".into(), Json::Object(parameters)),
            ("state".into(), Json::Object(state)),
        ])
    }

    /// Sets what presets carry, as a runtime applies a value.
    fn apply_value(&mut self, value: &PresetValue) -> Result<(), String> {
        let document = value.document();
        let known = |section: &str, carried: &[usize], names: &[&str]| match document
            .member(section)
        {
            Some(Json::Object(members)) => match members
                .iter()
                .find(|(key, _)| !carried.iter().any(|&index| names[index] == key))
            {
                Some((key, _)) => Err(format!("preset.{section}.{key}: presets do not carry it")),
                None => Ok(()),
            },
            _ => Ok(()),
        };
        known("parameters", PRESET_PARAMETERS, PARAMETER_IDS)?;
        known("state", PRESET_STATE, &STATE_FIELDS)?;
        if let Some(schema) = document.member("schema") {
            if *schema != Json::Number(SCHEMA_VERSION.to_string()) {
                return Err("preset.schema: not the plugin's schema version".into());
            }
        }
        let mut next = self.settings();
        let defaults = default_parameters();
        for &index in PRESET_PARAMETERS {
            let id = PARAMETER_IDS[index];
            let given = match (document.parameter(id), PARAMETER_KINDS[index]) {
                (None, _) => Some(defaults[index]),
                (Some(Json::Number(text)), ParameterKind::Number) => text
                    .parse()
                    .ok()
                    .and_then(|plain| constrain_parameter(index, plain)),
                (Some(Json::Bool(on)), ParameterKind::Boolean) => Some(f64::from(u8::from(*on))),
                (Some(Json::String(value)), ParameterKind::Choice(values)) => values
                    .iter()
                    .position(|candidate| candidate == value)
                    .map(|at| at as f64),
                _ => None,
            };
            next.parameters[index] =
                given.ok_or_else(|| format!("preset.parameters.{id}: invalid value"))?;
        }
        for &index in PRESET_STATE {
            next.state[index] = match document.state(STATE_FIELDS[index]) {
                Some(value) => {
                    let mut text = String::new();
                    json::write(value, &mut text);
                    check_length(index, value)?;
                    text
                }
                None => STATE_DEFAULTS[index].to_owned(),
            };
        }
        next.selected = value.selected();
        next.selected_name = value.name().unwrap_or_default().to_owned();
        self.set_settings(&next);
        self.reset_for_preset();
        self.set_audition(None);
        Ok(())
    }
}

fn default_parameters() -> Vec<f64> {
    let mut defaults = vec![0.0; PARAMETER_IDS.len()];
    Parameters::default().write(&mut defaults);
    defaults
}

/// Parameter `index`'s nearest legal value; `None` for a number that is none.
fn constrain_parameter(index: usize, plain: f64) -> Option<f64> {
    let &(min, max, integer) = Parameters::RANGES.get(index)?;
    if !plain.is_finite() {
        return None;
    }
    let value = plain.clamp(min, max);
    Some(if integer { value.round() } else { value })
}

fn check_length(index: usize, value: &Json) -> Result<(), String> {
    match (STATE_MAX_LENGTHS[index], value) {
        (Some(max), Json::Array(values)) if values.len() > max => Err(format!(
            "state.{}: at most {max} elements",
            STATE_FIELDS[index]
        )),
        _ => Ok(()),
    }
}

/// A runtime's services for a controller under test: the parameters (at
/// their config defaults, constrained to their ranges), the persistent
/// state (as state JSON, checked against each field's `maxLength`), a
/// History of their edits, and the factory presets (whose loads it
/// records: they set back what is declared `preset: 'reset'`, without
/// applying the preset's values, which
/// [`read`](crate::PresetsAccess::read) and
/// [`apply`](crate::PresetsAccess::apply) do). Editor state (`lifetime: 'editor'`) lasts
/// as long as the [`TestController`] has an editor open. Its C table is what a native runtime
/// passes, so the controller reaches it as it reaches a runtime's.
pub struct TestHost {
    services: Mutex<Services>,
    wakes: AtomicUsize,
    waiter: Mutex<Option<Thread>>,
}

impl Default for TestHost {
    fn default() -> Self {
        let parameters = default_parameters();
        Self {
            services: Mutex::new(Services {
                parameters,
                state: STATE_DEFAULTS
                    .iter()
                    .map(|json| (*json).to_owned())
                    .collect(),
                ..Services::default()
            }),
            wakes: AtomicUsize::new(0),
            waiter: Mutex::new(None),
        }
    }
}

fn index_of(names: &[&str], name: &str, what: &str) -> usize {
    names
        .iter()
        .position(|candidate| *candidate == name)
        .unwrap_or_else(|| panic!("soundor.config declares no {what} {name:?}"))
}

impl TestHost {
    fn services(&self) -> std::sync::MutexGuard<'_, Services> {
        self.services
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }

    /// Parameter `id`'s plain value.
    pub fn parameter(&self, id: &str) -> f64 {
        self.services().parameters[index_of(PARAMETER_IDS, id, "parameter")]
    }

    /// Sets parameter `id`, as the host (automation) would: not in History.
    pub fn set_parameter(&self, id: &str, plain: f64) {
        self.services().parameters[index_of(PARAMETER_IDS, id, "parameter")] = plain;
    }

    /// State field `name`'s value, as state JSON.
    pub fn state_json(&self, name: &str) -> String {
        self.services().state[index_of(&STATE_FIELDS, name, "state field")].clone()
    }

    /// Sets state field `name` from its JSON, unchecked and not in History,
    /// as a restored session would for persistent state.
    pub fn set_state_json(&self, name: &str, json: &str) {
        self.services().state[index_of(&STATE_FIELDS, name, "state field")] = json.to_owned();
    }

    /// The History actions the controller took, in order.
    pub fn history_actions(&self) -> Vec<HistoryAction> {
        self.services().history.clone()
    }

    /// The user presets the controller saved (and did not delete): each
    /// one's id and name, in the order saved.
    pub fn user_presets(&self) -> Vec<(String, String)> {
        self.services().user.clone()
    }

    /// The presets the controller loaded, in order.
    pub fn loaded_presets(&self) -> Vec<PresetRef> {
        self.services().presets.clone()
    }

    /// The sizes the controller asked of its editors, in order: each one's
    /// id, width and height. Nothing resizes them:
    /// [`TestController::update_editor`] answers, as a host would.
    pub fn editor_requests(&self) -> Vec<(u64, f64, f64)> {
        self.services().resizes.clone()
    }

    /// How many times the controller asked to be run.
    pub fn wakes(&self) -> usize {
        self.wakes.load(Ordering::SeqCst)
    }

    /// The C table a native runtime would pass, on `self`.
    pub fn table(&self) -> SoundorControllerHost {
        SoundorControllerHost {
            size: std::mem::size_of::<SoundorControllerHost>() as u32,
            abi_version: CONTROLLER_ABI_VERSION,
            user: (self as *const Self).cast_mut().cast(),
            wake: Some(wake),
            parameter_get: Some(parameter_get),
            parameter_set: Some(parameter_set),
            state_get: Some(state_get),
            state_set: Some(state_set),
            history: Some(history),
            presets: Some(presets),
            publish_event: None,
            request_editor_size: Some(request_editor_size),
        }
    }

    /// Editor state back to its defaults, as a runtime sets it before the
    /// first editor and after the last.
    fn reset_editor_state(&self) {
        let mut services = self.services();
        for (index, lifetime) in STATE_LIFETIMES.iter().enumerate() {
            if *lifetime == StateLifetime::Editor {
                services.state[index] = STATE_DEFAULTS[index].to_owned();
            }
        }
    }

    /// Instance and editor state declared `preset: 'reset'` back to its
    /// default, as a runtime sets it with the values it restores.
    fn reset_for_restore(&self) {
        let mut services = self.services();
        for index in RESET_STATE {
            if STATE_LIFETIMES[*index] != StateLifetime::Persistent {
                services.state[*index] = STATE_DEFAULTS[*index].to_owned();
            }
        }
    }

    fn apply(&self, change: &Change, forward: bool) {
        let mut services = self.services();
        // An undo or a redo of what an audition replaces ends it.
        if match change {
            Change::Parameter { index, .. } => {
                PRESET_PARAMETERS.contains(index) || RESET_PARAMETERS.contains(index)
            }
            Change::State { index, .. } => {
                PRESET_STATE.contains(index) || RESET_STATE.contains(index)
            }
            Change::Applied { .. } => true,
        } {
            services.set_audition(None);
        }
        match change {
            Change::Parameter {
                index,
                before,
                after,
            } => {
                services.parameters[*index] = if forward { *after } else { *before };
            }
            Change::State {
                index,
                before,
                after,
            } => {
                services.state[*index] = if forward { after } else { before }.clone();
            }
            Change::Applied { before, after } => {
                services.set_settings(if forward { after } else { before });
            }
        }
    }
}

/// # Safety
///
/// `user` is the `TestHost` whose `table()` the runtime passes.
unsafe fn host<'a>(user: *mut c_void) -> &'a TestHost {
    // SAFETY: as the caller promises.
    unsafe { &*user.cast::<TestHost>() }
}

unsafe extern "C" fn wake(user: *mut c_void) {
    // SAFETY: the table's own `user`.
    let host = unsafe { host(user) };
    host.wakes.fetch_add(1, Ordering::SeqCst);
    if let Some(thread) = host
        .waiter
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .as_ref()
    {
        thread.unpark();
    }
}

unsafe extern "C" fn parameter_get(user: *mut c_void, index: u32) -> f64 {
    // SAFETY: as `wake`.
    let host = unsafe { host(user) };
    host.services()
        .parameters
        .get(index as usize)
        .copied()
        .unwrap_or(f64::NAN)
}

unsafe extern "C" fn parameter_set(user: *mut c_void, index: u32, plain: f64) -> i32 {
    // SAFETY: as `wake`.
    let host = unsafe { host(user) };
    let index = index as usize;
    let Some(value) = constrain_parameter(index, plain) else {
        return 1;
    };
    let mut services = host.services();
    let before = services.parameters[index];
    services.parameters[index] = value;
    services.undo.push(Change::Parameter {
        index,
        before,
        after: value,
    });
    services.redo.clear();
    0
}

unsafe extern "C" fn state_get(user: *mut c_void, index: u32, out: SoundorWriter) -> i32 {
    // SAFETY: as `wake`.
    let host = unsafe { host(user) };
    match host.services().state.get(index as usize) {
        Some(json) => {
            out.send(json.as_bytes());
            0
        }
        None => {
            out.send(b"no such state field");
            1
        }
    }
}

unsafe extern "C" fn state_set(
    user: *mut c_void,
    index: u32,
    json: *const u8,
    length: usize,
    error: SoundorWriter,
) -> i32 {
    // SAFETY: as `wake`; `json` is valid for `length` bytes.
    let (host, json) = unsafe { (host(user), std::slice::from_raw_parts(json, length)) };
    let index = index as usize;
    let Ok(json) = std::str::from_utf8(json) else {
        error.send(b"invalid UTF-8");
        return 1;
    };
    if index >= STATE_FIELDS.len() {
        error.send(b"no such state field");
        return 1;
    }
    if let Err(message) = json::parse(json)
        .map_err(|error| error.0)
        .and_then(|value| check_length(index, &value))
    {
        error.send(message.as_bytes());
        return 1;
    }
    let mut services = host.services();
    let lifetime = STATE_LIFETIMES[index];
    if lifetime == StateLifetime::Editor
        && services.editors.is_empty()
        && crate::json::parse(json) != crate::json::parse(STATE_DEFAULTS[index])
    {
        error.send(
            format!(
                "state.{}: editor state keeps its default while no editor is open",
                STATE_FIELDS[index]
            )
            .as_bytes(),
        );
        return 1;
    }
    let before = std::mem::replace(&mut services.state[index], json.to_owned());
    if lifetime != StateLifetime::Persistent {
        return 0;
    }
    services.undo.push(Change::State {
        index,
        before,
        after: json.to_owned(),
    });
    services.redo.clear();
    0
}

unsafe extern "C" fn history(user: *mut c_void, action: u32) -> i32 {
    // SAFETY: as `wake`.
    let host = unsafe { host(user) };
    let action = match action {
        0 => HistoryAction::Undo,
        1 => HistoryAction::Redo,
        2 => HistoryAction::CanUndo,
        3 => HistoryAction::CanRedo,
        _ => return -1,
    };
    let mut services = host.services();
    match action {
        HistoryAction::CanUndo => i32::from(!services.undo.is_empty()),
        HistoryAction::CanRedo => i32::from(!services.redo.is_empty()),
        HistoryAction::Undo | HistoryAction::Redo => {
            services.history.push(action);
            let undo = action == HistoryAction::Undo;
            let change = if undo {
                services.undo.pop()
            } else {
                services.redo.pop()
            };
            let Some(change) = change else {
                return 1;
            };
            if undo {
                services.redo.push(change.clone());
            } else {
                services.undo.push(change.clone());
            }
            drop(services);
            host.apply(&change, !undo);
            0
        }
    }
}

unsafe extern "C" fn request_editor_size(
    user: *mut c_void,
    editor: u64,
    width: f64,
    height: f64,
) -> i32 {
    // SAFETY: as `wake`.
    let host = unsafe { host(user) };
    let mut services = host.services();
    match services.editors.iter().find(|(id, _)| *id == editor) {
        None => editor_request::CLOSED,
        Some((_, false)) => editor_request::NOT_RESIZABLE,
        Some((_, true)) => {
            services.resizes.push((editor, width, height));
            editor_request::OK
        }
    }
}

// The presets: loads are recorded, select the preset and reset what they
// reset, without writing the preset's values; user presets are kept by name, without files.
unsafe extern "C" fn presets(
    user: *mut c_void,
    operation: u32,
    input: *const u8,
    length: usize,
    out: SoundorWriter,
) -> i32 {
    // SAFETY: as `state_set`.
    let (host, input) = unsafe { (host(user), std::slice::from_raw_parts(input, length)) };
    let input = String::from_utf8_lossy(input).into_owned();
    match preset_operation(&mut host.services(), operation, &input) {
        Ok(answer) => {
            out.send(answer.as_bytes());
            0
        }
        Err(error) => {
            out.send(error.as_bytes());
            1
        }
    }
}

/// A preset value's JSON: `values`, its `parameters` and `state`, after the
/// rest.
fn preset_value(
    values: Vec<(String, Json)>,
    selected: Option<(PresetRef, String)>,
) -> Result<String, String> {
    let mut members = vec![
        ("version".into(), Json::from(1)),
        ("kind".into(), Json::from("preset")),
        ("schema".into(), Json::Number(SCHEMA_VERSION.to_string())),
        (
            "preset".into(),
            match selected {
                Some((preset, name)) => {
                    let Json::Object(mut members) =
                        json::parse(&preset.to_json()).map_err(|error| error.0)?
                    else {
                        return Err("a preset ref is an object".into());
                    };
                    members.push(("name".into(), Json::String(name)));
                    Json::Object(members)
                }
                None => Json::Null,
            },
        ),
    ];
    members.extend(values);
    let mut out = String::new();
    json::write(&Json::Object(members), &mut out);
    Ok(out)
}

/// What a preset plays.
fn audition_of(services: &mut Services, preset: &PresetRef) -> Result<Audition, String> {
    let value = preset_operation(services, 9, &preset.to_json())?;
    let value = crate::presets::parse_value(&value).map_err(|error| error.message().to_owned())?;
    Ok(Audition {
        preset: Some(preset.clone()),
        name: value.name().map(str::to_owned),
        value,
    })
}

fn preset_operation(
    services: &mut Services,
    operation: u32,
    input: &str,
) -> Result<String, String> {
    let request = || json::parse(input).map_err(|error| error.0);
    let preset =
        || request().and_then(|value| PresetRef::from_json(&value).map_err(|error| error.0));
    let name_of = |value: &Json| match value {
        Json::Object(members) => match json::member(members, "name") {
            Ok(Json::String(name)) if !name.trim().is_empty() => Ok(name.trim().to_owned()),
            _ => Err("A preset name is a nonempty string".to_owned()),
        },
        _ => Err("expected a request object".to_owned()),
    };
    let name = |services: &Services, preset: &PresetRef| match preset.source {
        PresetSource::Factory => PRESETS
            .iter()
            .find(|(id, _, _)| *id == preset.id)
            .map(|(_, name, _)| (*name).to_owned()),
        PresetSource::User => services
            .user
            .iter()
            .find(|(id, _)| *id == preset.id)
            .map(|(_, name)| name.clone()),
    };
    let unique = |services: &Services, wanted: &str, except: Option<&str>| {
        let taken = |id: &str| {
            services
                .user
                .iter()
                .any(|(other, _)| Some(other.as_str()) != except && other.eq_ignore_ascii_case(id))
        };
        let mut id = wanted.to_owned();
        let mut n = 2;
        while taken(&id) {
            id = format!("{wanted} {n}");
            n += 1;
        }
        id
    };
    let user_preset = |services: &Services, preset: &PresetRef| {
        if preset.source == PresetSource::Factory {
            return Err(format!("The factory preset '{}' is read-only", preset.id));
        }
        if name(services, preset).is_none() {
            return Err(format!("Unknown user preset '{}'", preset.id));
        }
        Ok(())
    };
    match operation {
        0 => {
            let mut answer = String::from("[");
            let mut first = true;
            let mut entry = |preset: PresetRef, name: &str, metadata: &str| {
                if !first {
                    answer.push(',');
                }
                first = false;
                answer.push_str("{\"ref\":");
                answer.push_str(&preset.to_json());
                answer.push_str(",\"name\":");
                json::write_string(name, &mut answer);
                answer.push_str(",\"metadata\":");
                answer.push_str(metadata);
                answer.push('}');
            };
            for (id, name, metadata) in PRESETS {
                entry(PresetRef::factory(*id), name, metadata);
            }
            for (id, name) in &services.user {
                entry(PresetRef::user(id.clone()), name, "{}");
            }
            answer.push(']');
            Ok(answer)
        }
        1 => {
            let preset = preset()?;
            if name(services, &preset).is_none() {
                return Err(format!("Unknown preset '{}'", preset.id));
            }
            services.reset_for_preset();
            services.presets.push(preset.clone());
            services.set_audition(None);
            services.news.push_back(Event::PresetLoaded(preset.clone()));
            services.selected = Some(preset);
            Ok(String::new())
        }
        2 => {
            let mut answer = String::from("{\"selected\":");
            match &services.selected {
                Some(preset) => {
                    let found = name(services, preset);
                    answer.push_str(&preset.to_json());
                    answer.push_str(",\"name\":");
                    json::write_string(
                        found.as_deref().unwrap_or(&services.selected_name),
                        &mut answer,
                    );
                    answer.push_str(",\"modified\":false,\"missing\":");
                    answer.push_str(if found.is_some() { "false" } else { "true" });
                }
                None => answer.push_str("null,\"name\":null,\"modified\":false,\"missing\":false"),
            }
            answer.push('}');
            Ok(answer)
        }
        3 => {
            let wanted = name_of(&request()?)?;
            let id = unique(services, &wanted, None);
            services.user.push((id.clone(), id.clone()));
            let values = Json::Object(services.carried()?);
            services.user_values.insert(id.clone(), values);
            let preset = PresetRef::user(id);
            services.selected = Some(preset.clone());
            Ok(preset.to_json())
        }
        4 => {
            let preset = preset()?;
            user_preset(services, &preset)?;
            let values = Json::Object(services.carried()?);
            services.user_values.insert(preset.id.clone(), values);
            services.selected = Some(preset.clone());
            services.follow_audition(&preset, Some(&preset))?;
            Ok(preset.to_json())
        }
        5 => {
            let preset = preset()?;
            user_preset(services, &preset)?;
            let wanted = name_of(&request()?)?;
            let id = unique(services, &wanted, Some(&preset.id));
            for entry in &mut services.user {
                if entry.0 == preset.id {
                    *entry = (id.clone(), id.clone());
                }
            }
            if let Some(values) = services.user_values.remove(&preset.id) {
                services.user_values.insert(id.clone(), values);
            }
            let renamed = PresetRef::user(id);
            if services.selected.as_ref() == Some(&preset) {
                services.selected = Some(renamed.clone());
            }
            services.follow_audition(&preset, Some(&renamed))?;
            Ok(renamed.to_json())
        }
        6 => {
            let preset = preset()?;
            user_preset(services, &preset)?;
            services.user.retain(|(id, _)| *id != preset.id);
            services.user_values.remove(&preset.id);
            services.follow_audition(&preset, None)?;
            Ok(String::new())
        }
        7 => {
            let preset = preset()?;
            let found = name(services, &preset).ok_or_else(|| {
                format!(
                    "Unknown {} preset '{}'",
                    if preset.source == PresetSource::User {
                        "user"
                    } else {
                        "factory"
                    },
                    preset.id
                )
            })?;
            let mut document = String::from("{\"version\":1,\"kind\":\"preset\",\"name\":");
            json::write_string(&found, &mut document);
            document.push('}');
            let mut answer = String::new();
            json::write_string(&document, &mut answer);
            Ok(answer)
        }
        8 => {
            let selected = services.selected.clone().map(|preset| {
                let name =
                    name(services, &preset).unwrap_or_else(|| services.selected_name.clone());
                (preset, name)
            });
            preset_value(services.carried()?, selected)
        }
        9 => {
            let preset = preset()?;
            let found =
                name(services, &preset).ok_or_else(|| format!("Unknown preset '{}'", preset.id))?;
            let values = match preset.source {
                PresetSource::Factory => PRESETS
                    .iter()
                    .position(|(id, _, _)| *id == preset.id)
                    .map(|at| json::parse(PRESET_VALUES[at]).map_err(|error| error.0))
                    .transpose()?,
                PresetSource::User => services.user_values.get(&preset.id).cloned(),
            };
            let Some(Json::Object(values)) = values else {
                return Err(format!("Unknown preset '{}'", preset.id));
            };
            preset_value(values, Some((preset, found)))
        }
        10 => {
            let Json::Object(members) = request()? else {
                return Err("expected a request object".to_owned());
            };
            let value = json::member(&members, "value")
                .and_then(<PresetValue as json::StateValue>::read_json)
                .map_err(|error| error.0)?;
            let before = Box::new(services.settings());
            services.apply_value(&value)?;
            if json::member(&members, "history").is_ok() {
                let after = Box::new(services.settings());
                services.undo.push(Change::Applied { before, after });
                services.redo.clear();
            }
            Ok(String::new())
        }
        11 => {
            let request = request()?;
            let value = match &request {
                Json::Object(members) => json::member(members, "value").ok(),
                _ => None,
            };
            let next = match value {
                Some(value) => {
                    let value = <PresetValue as json::StateValue>::read_json(value)
                        .map_err(|error| error.0)?;
                    // Checked and completed as a runtime does, on a copy.
                    let settings = services.settings();
                    let mut other = Services::default();
                    other.set_settings(&settings);
                    other.apply_value(&value)?;
                    let selected = value
                        .selected()
                        .map(|preset| (preset, value.name().unwrap_or_default().to_owned()));
                    let value = preset_value(other.carried()?, selected)?;
                    Audition {
                        preset: None,
                        name: name_of(&request).ok(),
                        value: crate::presets::parse_value(&value)
                            .map_err(|error| error.message().to_owned())?,
                    }
                }
                None => audition_of(services, &preset()?)?,
            };
            if services.editors.is_empty() {
                return Err("An audition needs an open editor".to_owned());
            }
            services.set_audition(Some(next));
            Ok(String::new())
        }
        12 => {
            services.set_audition(None);
            Ok(String::new())
        }
        13 => {
            let Some(audition) = &services.audition else {
                return Ok("null".to_owned());
            };
            let mut answer = String::from("{\"ref\":");
            match &audition.preset {
                Some(preset) => answer.push_str(&preset.to_json()),
                None => answer.push_str("null"),
            }
            answer.push_str(",\"name\":");
            match &audition.name {
                Some(name) => json::write_string(name, &mut answer),
                None => answer.push_str("null"),
            }
            answer.push_str(",\"value\":");
            answer.push_str(&audition.value.document().to_json());
            answer.push('}');
            Ok(answer)
        }
        _ => Err("Unknown presets operation".to_owned()),
    }
}

/// An editor of a [`TestController`], as its runtime would describe it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TestEditor {
    /// Whether it is shown.
    pub visible: bool,
    /// Whether it has the keyboard focus.
    pub focused: bool,
    /// The editor's own size, and whether it takes size requests.
    pub size: EditorSize,
    /// The size its UI is laid out at.
    pub view_size: ViewSize,
}

impl TestEditor {
    /// A shown, resizable editor `width`×`height` in size, its view filling
    /// it at a scale of 1.
    pub fn new(width: f64, height: f64) -> Self {
        let mut editor = Self {
            visible: true,
            focused: false,
            size: EditorSize {
                resizable: true,
                ..EditorSize::default()
            },
            view_size: ViewSize {
                scale: 1.0,
                ..ViewSize::default()
            },
        };
        editor.resize(width, height);
        editor
    }

    /// Gives it another size, its view filling it.
    pub fn resize(&mut self, width: f64, height: f64) {
        self.size.width = width;
        self.size.height = height;
        self.view_size.width = width;
        self.view_size.height = height;
        self.view_size.safe_area = LayoutRect {
            x: 0.0,
            y: 0.0,
            width,
            height,
        };
    }

    fn state(&self) -> EditorState {
        EditorState {
            visible: self.visible,
            focused: self.focused,
            size: self.size,
            view_size: self.view_size,
        }
    }
}

impl Default for TestEditor {
    fn default() -> Self {
        Self::new(800.0, 600.0)
    }
}

/// A plugin instance's controller, run as a runtime runs it, with a
/// [`TestHost`]'s services.
///
/// ```ignore
/// use soundor::testing::TestController;
///
/// #[test]
/// fn counts() {
///     let controller = TestController::<PluginController>::new();
///     assert_eq!(controller.task(|ctx| PluginController::increment(ctx)), 1);
///     let later = PluginController::increment_later(controller.async_context());
///     assert_eq!(controller.block_on(later).unwrap(), 2);
/// }
/// ```
pub struct TestController<C: NativeMethods> {
    // Dropped first: it calls into `host` until it is shut down.
    instance: Instance<C>,
    editors: std::cell::RefCell<Vec<(u64, TestEditor)>>,
    next_editor: std::cell::Cell<u64>,
    host: Box<TestHost>,
}

impl<C: NativeMethods> Default for TestController<C> {
    fn default() -> Self {
        Self::new()
    }
}

struct Unpark(Thread);

impl Wake for Unpark {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
    }

    fn wake_by_ref(self: &Arc<Self>) {
        self.0.unpark();
    }
}

impl<C: NativeMethods> TestController<C> {
    /// A controller, with stores of their [`Default`], whose resources no
    /// processor reads. Its [`initialized`](crate::Controller::initialized)
    /// ran.
    pub fn new() -> Self {
        Self::with_resources(
            Arc::new(ResourceSlots::default()),
            Arc::new(crate::midi::MidiInbox::default()),
        )
    }

    /// A controller of the same plugin instance as `processor`: what it
    /// publishes, `processor` reads from its next block.
    pub fn for_processor<P: Processor>(processor: &TestProcessor<P>) -> Self {
        Self::with_resources(processor.resource_slots(), processor.midi_inbox())
    }

    fn with_resources(slots: Arc<ResourceSlots>, midi: Arc<crate::midi::MidiInbox>) -> Self {
        let host = Box::new(TestHost::default());
        let services = Host::new(host.table()).expect("the test host's table");
        let wake = services.waker();
        let controller = Self {
            instance: Instance::new(services, wake, slots, midi),
            editors: Default::default(),
            next_editor: std::cell::Cell::new(1),
            host,
        };
        told(controller.instance.initialized());
        controller.tell_news();
        controller
    }

    // What the controller loaded and auditioned meanwhile, told as a runtime
    // tells of it: after the call.
    fn tell_news(&self) {
        let count = self.host.services().news.len();
        for _ in 0..count {
            let event = self.host.services().news.pop_front();
            if let Some(event) = event {
                told(self.instance.notify(event));
            }
        }
    }

    /// Opens an editor, as the host does: its id. The controller's
    /// [`editor_opened`](crate::Controller::editor_opened) runs.
    pub fn open_editor(&self, editor: TestEditor) -> u64 {
        let id = self.next_editor.replace(self.next_editor.get() + 1);
        if self.editors.borrow().is_empty() {
            self.host.reset_editor_state();
        }
        self.host
            .services()
            .editors
            .push((id, editor.size.resizable));
        self.editors.borrow_mut().push((id, editor));
        told(
            self.instance
                .notify(Event::EditorOpened(id, editor.state())),
        );
        self.tell_news();
        id
    }

    /// Changes an open editor, as the host or the user does (it is resized,
    /// hidden, focused): the hooks of what differs run, each once.
    pub fn update_editor(&self, id: u64, change: impl FnOnce(&mut TestEditor)) {
        let editor = {
            let mut editors = self.editors.borrow_mut();
            let (_, editor) = editors
                .iter_mut()
                .find(|(open, _)| *open == id)
                .unwrap_or_else(|| panic!("no editor {id} is open"));
            change(editor);
            *editor
        };
        for (open, resizable) in &mut self.host.services().editors {
            if *open == id {
                *resizable = editor.size.resizable;
            }
        }
        told(
            self.instance
                .notify(Event::EditorChanged(id, editor.state())),
        );
        self.tell_news();
    }

    /// Closes an open editor, as the host does: the controller's
    /// [`editor_closed`](crate::Controller::editor_closed) runs, for the
    /// last one with editor state back at its defaults.
    pub fn close_editor(&self, id: u64) {
        self.editors.borrow_mut().retain(|(open, _)| *open != id);
        self.host.services().editors.retain(|(open, _)| *open != id);
        if self.editors.borrow().is_empty() {
            self.host.reset_editor_state();
            self.host.services().set_audition(None);
            self.tell_news();
        }
        told(self.instance.notify(Event::EditorClosed(id)));
        self.tell_news();
    }

    /// The open editors, as [`TaskContext::editors`] returns them.
    pub fn editors(&self) -> Vec<Editor> {
        self.task(|ctx| ctx.editors())
    }

    /// Loads a preset as the UI does: recorded as the controller's own loads
    /// are, without writing its values, but resetting what is declared
    /// `preset: 'reset'`. Its
    /// [`preset_loaded`](crate::Controller::preset_loaded) runs; not for an
    /// unknown preset, whose load fails.
    pub fn load_preset(&self, preset: &PresetRef) -> Result<(), String> {
        preset_operation(&mut self.host.services(), 1, &preset.to_json())?;
        self.tell_news();
        Ok(())
    }

    /// Auditions a preset, as the UI does with `presets.audition.start()`:
    /// the controller's
    /// [`audition_changed`](crate::Controller::audition_changed) runs. Fails
    /// for an unknown preset, and without an open editor.
    pub fn start_audition(&self, preset: &PresetRef) -> Result<(), String> {
        preset_operation(&mut self.host.services(), 11, &preset.to_json())?;
        self.tell_news();
        Ok(())
    }

    /// Ends the audition there is, as the UI does.
    pub fn stop_audition(&self) {
        self.host.services().set_audition(None);
        self.tell_news();
    }

    /// The runtime's services.
    pub fn host(&self) -> &TestHost {
        &self.host
    }

    /// Runs `body` as a synchronous native method runs, with a fresh
    /// [`TaskContext`]: `controller.task(|ctx| PluginController::reset(ctx))`.
    pub fn task<R>(&self, body: impl FnOnce(&mut TaskContext<'_, C>) -> R) -> R {
        let result = self.instance.with_context(body);
        self.tell_news();
        match result {
            Ok(value) => value,
            Err(error) => panic!("{}", error.message()),
        }
    }

    /// Restores a saved document as far as the runtime would have: instance
    /// and editor state declared `preset: 'reset'` goes back to its default,
    /// then the controller's [`restored`](crate::Controller::restored) runs,
    /// with `report`. Set the values the document restores first, through
    /// [`host`](Self::host).
    pub fn restored(&self, report: &crate::RestoreReport) {
        self.host.reset_for_restore();
        self.host.services().set_audition(None);
        self.tell_news();
        if let Err(error) = self.instance.restored(report.to_json().as_bytes()) {
            panic!("{}", error.message());
        }
        self.tell_news();
    }

    /// An async method's context, as the runtime makes one for each call.
    pub fn async_context(&self) -> AsyncTaskContext<C> {
        self.instance.async_context()
    }

    /// Runs what the control queue holds, one item at a time, until it is
    /// empty: scheduled callbacks, and hooks that had to wait, run, and async methods' completions are
    /// discarded (see [`call_async`](Self::call_async)). Returns how many
    /// callbacks ran.
    pub fn run_until_idle(&self) -> usize {
        let mut ran = 0;
        while let Ok(item) = self.instance.run() {
            self.tell_news();
            match item {
                Ran::HookFailed(message) => panic!("{message}"),
                Ran::Nothing => break,
                Ran::Task => ran += 1,
                Ran::Completion { .. } => {}
            }
        }
        ran
    }

    /// Polls `future` on this thread until it completes, running the
    /// control queue in between, as the control thread would: a future that
    /// awaits [`schedule`](AsyncTaskContext::schedule) completes. Panics
    /// after ten seconds.
    pub fn block_on<F: Future>(&self, future: F) -> F::Output {
        let mut future = pin!(future);
        let current = std::thread::current();
        *self
            .host
            .waiter
            .lock()
            .unwrap_or_else(|poison| poison.into_inner()) = Some(current.clone());
        let waker = Waker::from(Arc::new(Unpark(current)));
        let mut context = Context::from_waker(&waker);
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if let Poll::Ready(value) = future.as_mut().poll(&mut context) {
                return value;
            }
            if self.run_until_idle() == 0 {
                assert!(
                    Instant::now() < deadline,
                    "block_on: the future never completed"
                );
                std::thread::park_timeout(Duration::from_millis(10));
            }
        }
    }

    /// Calls the native method `name` as the runtime does, with its
    /// arguments encoded (`soundor::wire`): a synchronous method's encoded
    /// result, or its failure's message.
    pub fn call(&self, name: &str, args: &[u8]) -> Result<Vec<u8>, String> {
        let result = self.instance.call(method(name), args);
        self.tell_news();
        result.map_err(|error| error.message())
    }

    /// Starts the async native method `name` as the runtime does, on the
    /// controller's worker: its operation, for [`wait`](Self::wait) or
    /// [`cancel`](Self::cancel).
    pub fn start(&self, name: &str, args: &[u8], operation: u64) -> Result<(), String> {
        self.instance
            .start(method(name), operation, args)
            .map_err(|error| error.message())
    }

    /// Runs the control queue until `operation` completes, and returns its
    /// encoded result or its failure's message, as the runtime would hand
    /// them to JavaScript. Panics after ten seconds.
    pub fn wait(&self, operation: u64) -> Result<Vec<u8>, String> {
        *self
            .host
            .waiter
            .lock()
            .unwrap_or_else(|poison| poison.into_inner()) = Some(std::thread::current());
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            let ran = self.instance.run();
            self.tell_news();
            match ran {
                Ok(Ran::HookFailed(message)) => panic!("{message}"),
                Ok(Ran::Completion {
                    operation: done,
                    result,
                }) if done == operation => return result,
                Ok(Ran::Nothing) => {
                    assert!(
                        Instant::now() < deadline,
                        "operation {operation} never completed"
                    );
                    std::thread::park_timeout(Duration::from_millis(10));
                }
                Ok(_) => {}
                Err(error) => panic!("{}", error.message()),
            }
        }
    }

    /// Calls and awaits the async native method `name`.
    pub fn call_async(&self, name: &str, args: &[u8]) -> Result<Vec<u8>, String> {
        static NEXT: AtomicUsize = AtomicUsize::new(1);
        let operation = NEXT.fetch_add(1, Ordering::Relaxed) as u64;
        self.start(name, args, operation)?;
        self.wait(operation)
    }

    /// Cancels `operation`, as the runtime does when its editor closes.
    pub fn cancel(&self, operation: u64) {
        self.instance.cancel(operation);
    }

    /// Shuts the controller down, as the runtime does when the plugin
    /// instance is destroyed: the editors still open close, its
    /// [`shutdown`](crate::Controller::shutdown) runs, queued callbacks never
    /// run, and tasks are dropped.
    pub fn shutdown(&self) {
        self.instance.shutdown();
    }
}

fn told(outcome: Result<(), CallError>) {
    if let Err(error) = outcome {
        panic!("{}", error.message());
    }
}

fn method(name: &str) -> u32 {
    METHODS
        .iter()
        .position(|(candidate, _)| *candidate == name)
        .unwrap_or_else(|| panic!("soundor.config declares no native method {name:?}")) as u32
}
