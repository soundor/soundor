//! A plugin's controller: the Rust behind its `soundor:native` methods, on
//! the control thread beside the UI, as the processor is the Rust on the
//! audio thread.
//!
//! [`Controller`] names a plugin instance's two stores: [`Controller::Local`],
//! the control thread's own, and [`Controller::Shared`], which async tasks
//! share. soundor.config's `native.methods` are generated as the
//! [`NativeMethods`](crate::NativeMethods) trait, which the controller type
//! implements, each method an associated function taking its context:
//!
//! - a synchronous method gets a [`TaskContext`], scoped to the call: the
//!   stores, parameters, persistent state, History, presets and the
//!   processor's resources;
//! - an `async: true` one gets an [`AsyncTaskContext`], owned and `Send`:
//!   the shared store, the processor's resources, and
//!   [`schedule`](AsyncTaskContext::schedule), which runs a callback with a
//!   fresh `TaskContext` on the control thread and returns what it returns.
//!
//! The runtime owns the stores, one of each per plugin instance, from its
//! creation to its destruction, whether or not an editor is open.

use std::cell::{Cell, RefCell};
use std::collections::{HashMap, VecDeque};
use std::future::Future;
use std::marker::PhantomData;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::pin::Pin;
use std::rc::Rc;
use std::sync::Arc;
use std::task::{Context, Poll};

use crate::editor::{Editor, EditorState, Editors};
use crate::error::{Error, panic_message};
use crate::executor::{Executor, Task, TaskFuture};
use crate::host::{HistoryAction, Host, Wake};
use crate::json::{Json, StateValue};
use crate::plugin::{
    self, EventPublishers, NativeMethods, ParameterAccess, ResourcePublishers, ResourceSlots,
    StateAccess,
};
use crate::presets::{Audition, Preset, PresetOperation, PresetRef, PresetSelection, PresetValue};
use crate::schedule::{ControlItem, ControlQueue, Schedule, ScheduleError};

/// A plugin's controller: the type that implements its generated
/// [`NativeMethods`](crate::NativeMethods). It is never constructed: its
/// methods take no `self`, and what it keeps between calls lives in its two
/// stores, which Soundor creates (with [`Default`]) once per plugin instance.
///
/// ```
/// use soundor::prelude::*;
/// use std::sync::atomic::AtomicU64;
///
/// #[derive(Default)]
/// pub struct LocalStore {
///     selected: Option<String>,
/// }
///
/// #[derive(Default)]
/// pub struct SharedStore {
///     requests: AtomicU64,
/// }
///
/// pub struct PluginController;
///
/// impl Controller for PluginController {
///     type Local = LocalStore;
///     type Shared = SharedStore;
/// }
/// ```
///
/// Neither store is persistent: nothing in them is saved with the plugin,
/// recorded in History or seen by the processor. Data the UI, the processor
/// or a saved project needs belongs in soundor.config's `schema.state`, whose
/// `lifetime` says how long it lasts, and which [`TaskContext::state`] reads
/// and writes.
pub trait Controller: 'static {
    /// Opts into explicitly published processor MIDI. Called through the
    /// existing controller task pump on the control thread, without an editor.
    const MIDI_INPUT: bool = false;
    /// Receives one ordered bounded batch. Override together with MIDI_INPUT.
    /// A reset batch means discard MIDI learn/active-note analysis state.
    fn midi(_ctx: &mut TaskContext<'_, Self>, _batch: crate::midi::MidiBatch)
    where
        Self: Sized,
    {
    }

    /// Called once, when the controller was created and its context is
    /// available, before any other of its hooks and methods: prepare what
    /// the controller keeps. No editor is open yet, and a saved document is
    /// restored later or, when it already was, told by
    /// [`restored`](Self::restored) right after. Does nothing by default.
    fn initialized(_ctx: &mut TaskContext<'_, Self>)
    where
        Self: Sized,
    {
    }

    /// Called once, when the plugin instance is being destroyed, while the
    /// context still works: after every editor closed, before async tasks
    /// are dropped and the stores with them. Tell what must end that it
    /// does; what the stores own is freed by its own `Drop`. It must not
    /// wait: nothing scheduled runs any more, and the host's thread is held
    /// meanwhile. Do not count on what it changes being saved: the host has
    /// already saved its project. Does nothing by default.
    fn shutdown(_ctx: &mut TaskContext<'_, Self>)
    where
        Self: Sized,
    {
    }

    /// Called after a preset was loaded, by the UI, the host page or the
    /// controller itself: its values are in place, and it is the selection
    /// ([`PresetsAccess::selection`] has its name, and
    /// [`list`](PresetsAccess::list) its metadata). What soundor.config
    /// declares `preset: 'reset'` is back at its default: declare that
    /// rather than resetting it here. A load inside a History
    /// transaction counts once the transaction ended, and not if it failed.
    ///
    /// Not called for a load that failed, a preset saved, undo and redo, or
    /// a restored project, even one that selects a preset: that is
    /// [`restored`](Self::restored). What it changes is an edit like any
    /// other, recorded in History after the load. Loading a preset here
    /// calls it again. Does nothing by default.
    fn preset_loaded(_ctx: &mut TaskContext<'_, Self>, _preset: &PresetRef)
    where
        Self: Sized,
    {
    }

    /// Called when an audition (`presets.audition`) starts, plays something
    /// else, or ends (`None`), whoever did it and also when it ends by
    /// itself: a load, an edit of a value it replaces, a restored project,
    /// its editor closed. The processor has the auditioned parameters and
    /// state already; [`TaskContext::params`] and [`TaskContext::state`]
    /// stay the plugin's own. This is for what the processor cannot get from
    /// them: a file to read, an impulse response, a table to publish, for the
    /// audition's `value`, and for the plugin's own settings again after it.
    ///
    /// A user moving through a list changes it faster than files load: when
    /// a load finishes, compare what it was for with
    /// [`PresetsAccess::audition`], and drop it when it is out of date.
    /// Changes told during one of the controller's own calls run it once,
    /// with the last. Does nothing by default.
    fn audition_changed(_ctx: &mut TaskContext<'_, Self>, _audition: Option<&Audition>)
    where
        Self: Sized,
    {
    }

    /// Called once for each editor that opens, before its UI's code runs:
    /// it is in [`TaskContext::editors`], with the size it opens at, and
    /// takes requests. The first one to open begins the editor session:
    /// editor state (`lifetime: 'editor'`) is at its defaults, and takes
    /// writes from now on. Does nothing by default.
    fn editor_opened(_ctx: &mut TaskContext<'_, Self>, _editor: &Editor)
    where
        Self: Sized,
    {
    }

    /// Called once for each editor that closed, by the runtime, whatever
    /// became of its JavaScript: it is no longer in
    /// [`TaskContext::editors`], `editor` is as last known, and requests to
    /// it fail. The controller and the audio go on, with
    /// [`editor_count`](TaskContext::editor_count) editors left. After the
    /// last one, editor state (`lifetime: 'editor'`) is already back at its
    /// defaults, and keeps them until an editor opens. Does nothing by
    /// default.
    fn editor_closed(_ctx: &mut TaskContext<'_, Self>, _editor: &Editor)
    where
        Self: Sized,
    {
    }

    /// Called when an editor was shown or hidden, where the runtime can
    /// tell. A hidden editor is still open. Does nothing by default.
    fn editor_visibility_changed(_ctx: &mut TaskContext<'_, Self>, _editor: &Editor)
    where
        Self: Sized,
    {
    }

    /// Called when the keyboard focus entered or left an editor; not when it
    /// moves between its controls. Does nothing by default.
    fn editor_focus_changed(_ctx: &mut TaskContext<'_, Self>, _editor: &Editor)
    where
        Self: Sized,
    {
    }

    /// Called when an editor's actual geometry changed, whoever asked: its
    /// size, whether it can be resized, its view's size, scale or safe
    /// area. Does nothing by default.
    fn editor_geometry_changed(_ctx: &mut TaskContext<'_, Self>, _editor: &Editor)
    where
        Self: Sized,
    {
    }

    /// Called after the runtime restored a saved document (a project the
    /// host loaded), on the control thread, with what restoring it replaced
    /// and ignored: the values are already in place, and instance and editor
    /// state declared `preset: 'reset'` is back at its default. Repair what matters, or
    /// remember to tell the user. Also called, with the last report, when the
    /// controller is created after a restore. Does nothing by default.
    fn restored(_ctx: &mut TaskContext<'_, Self>, _report: &crate::restore::RestoreReport)
    where
        Self: Sized,
    {
    }

    /// The control thread's store: only synchronous methods and scheduled
    /// callbacks reach it, one at a time, so it needs no locks and need not
    /// be `Send`.
    type Local: Default + 'static;
    /// The store async tasks share with the control thread, from any
    /// thread: atomics, locks, channels.
    type Shared: Default + Send + Sync + 'static;
}

/// The plugin's identity, from soundor.config.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PluginInfo {
    /// `plugin.id`.
    pub id: &'static str,
    /// `plugin.name`.
    pub name: &'static str,
}

impl PluginInfo {
    pub(crate) const CURRENT: Self = Self {
        id: plugin::PLUGIN_ID,
        name: plugin::PLUGIN_NAME,
    };
}

/// The processor's side a controller reaches: its audio resources, through
/// the same real-time-safe publication `prepare` uses. Never the processor
/// itself.
#[derive(Clone)]
pub struct ProcessorHandle {
    slots: Arc<ResourceSlots>,
}

impl ProcessorHandle {
    pub(crate) fn new(slots: Arc<ResourceSlots>) -> Self {
        Self { slots }
    }

    /// The config's audio resources, to publish: the processing reads a
    /// publication from its next block, and the one it replaces is freed
    /// off the audio thread (`ctx.processor.resources().wavetable.publish(table)`).
    pub fn resources(&self) -> ResourcePublishers<'_> {
        ResourcePublishers::new(&self.slots)
    }
}

/// A controller's stores, as a synchronous task reaches them.
pub struct TaskStore<'a, C: Controller> {
    /// The control thread's store.
    pub local: &'a mut C::Local,
    /// The store async tasks share.
    pub shared: &'a C::Shared,
}

/// What a synchronous native method, or a callback
/// [`schedule`](AsyncTaskContext::schedule)d onto the control thread, is
/// given: borrowed for that one call, on the control thread.
///
/// It is neither `Send` nor `Sync`, and its lifetime ends with the call: it
/// cannot be kept, moved to another thread, or held across an `.await`. A
/// synchronous method that needs to wait starts nothing; it is an
/// `async: true` method instead.
///
/// ```compile_fail
/// # use soundor::prelude::*;
/// fn keep<C: Controller>(ctx: &mut TaskContext<'_, C>) -> std::thread::JoinHandle<()> {
///     std::thread::spawn(move || drop(ctx)) // `TaskContext` is not `Send`
/// }
/// ```
///
/// ```compile_fail
/// # use soundor::prelude::*;
/// fn escape<'a, C: Controller>(ctx: &mut TaskContext<'a, C>) -> &'static C::Local {
///     ctx.store.local // borrowed for the call only
/// }
/// ```
pub struct TaskContext<'a, C: Controller> {
    /// The controller's stores.
    pub store: TaskStore<'a, C>,
    /// The parameters, typed as soundor.config declares them: `get()` and
    /// `set()`, which edits one as the UI does (constrained, recorded in
    /// History, told to the host).
    pub params: ParameterAccess<'a>,
    /// The state (`schema.state`), typed as declared, through the state store
    /// the UI uses: a change reaches the UI, History and the processor's
    /// snapshot as the UI's own do.
    pub state: StateAccess<'a>,
    /// Publishes typed native events to open editors on their next delivery.
    pub events: EventPublishers<'a>,
    /// The plugin's History: undo and redo.
    pub history: HistoryAccess<'a>,
    /// The plugin's presets, as `soundor:presets` has them.
    pub presets: PresetsAccess<'a>,
    /// The processor's audio resources.
    pub processor: &'a ProcessorHandle,
    /// Nonblocking messages to the processor, at the next block.
    pub midi: crate::midi::MidiSender,
    /// The plugin's identity.
    pub plugin: PluginInfo,
    editors: &'a Rc<Editors>,
    _control_thread: PhantomData<*const ()>,
}

/// The plugin instance's open editors. What changes of them during a call
/// shows after it, with the hook that tells of it.
impl<C: Controller> TaskContext<'_, C> {
    /// Every open editor, in the order they opened.
    pub fn editors(&self) -> Vec<Editor> {
        self.editors.list()
    }

    /// The editor `id`, while it is open.
    pub fn editor(&self, id: u64) -> Option<Editor> {
        self.editors.get(id)
    }

    /// How many editors are open.
    pub fn editor_count(&self) -> usize {
        self.editors.count()
    }

    /// Whether at least one editor is visible.
    pub fn is_editor_visible(&self) -> bool {
        self.editors.any(|editor| editor.visible)
    }

    /// Whether at least one editor has the keyboard focus.
    pub fn is_editor_focused(&self) -> bool {
        self.editors.any(|editor| editor.focused)
    }
}

/// The plugin's History, from the control thread.
pub struct HistoryAccess<'a> {
    host: &'a Host,
}

impl HistoryAccess<'_> {
    /// Undoes the last entry; false when there was none or it failed.
    pub fn undo(&self) -> bool {
        self.host.history(HistoryAction::Undo) == 0
    }

    /// Redoes the last undone entry; false when there was none or it failed.
    pub fn redo(&self) -> bool {
        self.host.history(HistoryAction::Redo) == 0
    }

    /// Whether there is an entry to undo.
    pub fn can_undo(&self) -> bool {
        self.host.history(HistoryAction::CanUndo) == 1
    }

    /// Whether there is an entry to redo.
    pub fn can_redo(&self) -> bool {
        self.host.history(HistoryAction::CanRedo) == 1
    }
}

/// The plugin's presets, from the control thread: the list, loads and the
/// selection of `soundor:presets`, the same ones the UI sees.
pub struct PresetsAccess<'a> {
    host: &'a Host,
}

impl PresetsAccess<'_> {
    /// Every preset: the factory ones in the config's order, then the
    /// user's.
    pub fn list(&self) -> Result<Vec<Preset>, Error> {
        crate::presets::parse_list(&self.host.presets(PresetOperation::List, "")?)
    }

    /// Loads a preset, as `soundor:presets` does: what presets carry, and
    /// the selection, without a History entry. An unknown preset is an
    /// error.
    pub fn load(&self, preset: &PresetRef) -> Result<(), Error> {
        self.host.presets(
            PresetOperation::Load,
            &crate::presets::load_request(preset, None),
        )?;
        Ok(())
    }

    /// Loads a preset as one History entry, labelled `label`.
    pub fn load_recorded(&self, preset: &PresetRef, label: &str) -> Result<(), Error> {
        self.host.presets(
            PresetOperation::Load,
            &crate::presets::load_request(preset, Some(label)),
        )?;
        Ok(())
    }

    /// What presets carry as it is now, and the selected preset, as a value:
    /// to keep in a state field of type `preset`, or to
    /// [`apply`](Self::apply) later.
    pub fn capture(&self) -> Result<PresetValue, Error> {
        crate::presets::parse_value(&self.host.presets(PresetOperation::Capture, "")?)
    }

    /// A preset's values, without loading it. An unknown preset is an error.
    pub fn read(&self, preset: &PresetRef) -> Result<PresetValue, Error> {
        crate::presets::parse_value(
            &self
                .host
                .presets(PresetOperation::Read, &preset.to_json())?,
        )
    }

    /// Sets a value as [`load`](Self::load) sets a preset, without a History
    /// entry: what it lacks goes to its default, what is declared
    /// `preset: 'reset'` too, and the preset that was selected is selected
    /// again. [`Controller::preset_loaded`] is not called.
    pub fn apply(&self, value: &PresetValue) -> Result<(), Error> {
        self.host.presets(
            PresetOperation::Apply,
            &crate::presets::apply_request(value, None),
        )?;
        Ok(())
    }

    /// Applies a value as one History entry, labelled `label`.
    pub fn apply_recorded(&self, value: &PresetValue, label: &str) -> Result<(), Error> {
        self.host.presets(
            PresetOperation::Apply,
            &crate::presets::apply_request(value, Some(label)),
        )?;
        Ok(())
    }

    /// Plays a preset in place of the plugin's settings, which stay as they
    /// are (`presets.audition.start()`), until
    /// [`stop_audition`](Self::stop_audition) or until it ends by itself:
    /// started here, when the last editor closes. An error without an open
    /// editor, and for an unknown preset.
    pub fn start_audition(&self, preset: &PresetRef) -> Result<(), Error> {
        self.host
            .presets(PresetOperation::AuditionStart, &preset.to_json())?;
        Ok(())
    }

    /// Plays a value, as [`start_audition`](Self::start_audition) plays a
    /// preset, under the name the UI is to show for it, if any.
    pub fn start_audition_value(
        &self,
        value: &PresetValue,
        name: Option<&str>,
    ) -> Result<(), Error> {
        self.host.presets(
            PresetOperation::AuditionStart,
            &crate::presets::audition_request(value, name),
        )?;
        Ok(())
    }

    /// Plays the plugin's own settings again, as they are by now.
    pub fn stop_audition(&self) -> Result<(), Error> {
        self.host.presets(PresetOperation::AuditionStop, "")?;
        Ok(())
    }

    /// What is auditioned, or `None`.
    pub fn audition(&self) -> Result<Option<Audition>, Error> {
        crate::presets::parse_audition(&self.host.presets(PresetOperation::Audition, "")?)
    }

    /// The selected preset, its name and whether it was modified or is
    /// missing.
    pub fn selection(&self) -> Result<PresetSelection, Error> {
        crate::presets::parse_selection(&self.host.presets(PresetOperation::Selection, "")?)
    }

    /// Saves what presets carry as a new user preset named `name` (with
    /// `metadata`, a JSON object, when given) and selects it. The list
    /// changes at once; the file is written after the call returns. A name
    /// another user preset has gets a number.
    pub fn save(&self, name: &str, metadata: Option<&Json>) -> Result<PresetRef, Error> {
        let mut request = String::from("{");
        request.push_str(&crate::presets::details(Some(name), metadata)[1..]);
        request.push('}');
        crate::presets::parse_ref(&self.host.presets(PresetOperation::Save, &request)?)
    }

    /// Replaces a user preset's values with the current ones, and selects
    /// it.
    pub fn overwrite(&self, preset: &PresetRef) -> Result<PresetRef, Error> {
        crate::presets::parse_ref(&self.host.presets(
            PresetOperation::Overwrite,
            &crate::presets::ref_request(preset, ""),
        )?)
    }

    /// Renames a user preset; its new ref.
    pub fn rename(&self, preset: &PresetRef, name: &str) -> Result<PresetRef, Error> {
        crate::presets::parse_ref(&self.host.presets(
            PresetOperation::Rename,
            &crate::presets::ref_request(preset, &crate::presets::details(Some(name), None)),
        )?)
    }

    /// Deletes a user preset. Selected, it stays selected, missing.
    pub fn delete(&self, preset: &PresetRef) -> Result<(), Error> {
        self.host.presets(
            PresetOperation::Delete,
            &crate::presets::ref_request(preset, ""),
        )?;
        Ok(())
    }

    /// A preset's file text, as user preset files hold it.
    pub fn export(&self, preset: &PresetRef) -> Result<String, Error> {
        crate::presets::parse_string(&self.host.presets(
            PresetOperation::Export,
            &crate::presets::ref_request(preset, ""),
        )?)
    }
}

/// How a parameter's plain value reads as its Rust type.
#[doc(hidden)]
pub trait ParameterValue: Copy {
    fn from_plain(plain: f64) -> Self;
    fn to_plain(self) -> f64;
}

impl ParameterValue for f32 {
    fn from_plain(plain: f64) -> Self {
        plain as f32
    }
    fn to_plain(self) -> f64 {
        f64::from(self)
    }
}

// Every integer type a parameter may have (soundor.config's int8 … uint32).
macro_rules! integer_parameter_value {
    ($($integer:ty),*) => {$(
        impl ParameterValue for $integer {
            fn from_plain(plain: f64) -> Self {
                plain.round() as $integer
            }
            fn to_plain(self) -> f64 {
                f64::from(self)
            }
        }
    )*};
}
integer_parameter_value!(i8, u8, i16, u16, i32, u32);

impl ParameterValue for bool {
    fn from_plain(plain: f64) -> Self {
        plain >= 0.5
    }
    fn to_plain(self) -> f64 {
        if self { 1.0 } else { 0.0 }
    }
}

/// A parameter the controller edits.
pub struct Parameter<'a, T> {
    host: &'a Host,
    index: u32,
    _type: PhantomData<T>,
}

impl<'a, T: ParameterValue> Parameter<'a, T> {
    // Unused by a plugin without parameters of its kind.
    #[allow(dead_code)]
    pub(crate) fn new(host: &'a Host, index: u32) -> Self {
        Self {
            host,
            index,
            _type: PhantomData,
        }
    }

    /// Its current value.
    pub fn get(&self) -> T {
        T::from_plain(self.host.parameter(self.index))
    }

    /// Sets it as the UI does: constrained to its range and steps, recorded
    /// in History, and told to the host and to every editor.
    pub fn set(&self, value: T) {
        self.host.set_parameter(self.index, value.to_plain());
    }
}

/// A read-only parameter (a meter the processing publishes).
pub struct ReadOnlyParameter<'a, T> {
    host: &'a Host,
    index: u32,
    _type: PhantomData<T>,
}

impl<'a, T: ParameterValue> ReadOnlyParameter<'a, T> {
    // Unused by a plugin without parameters of its kind.
    #[allow(dead_code)]
    pub(crate) fn new(host: &'a Host, index: u32) -> Self {
        Self {
            host,
            index,
            _type: PhantomData,
        }
    }

    /// Its current value.
    pub fn get(&self) -> T {
        T::from_plain(self.host.parameter(self.index))
    }
}

/// A state field, through the runtime's state store.
pub struct StateField<'a, T> {
    host: &'a Host,
    index: u32,
    name: &'static str,
    _type: PhantomData<T>,
}

impl<'a, T: StateValue> StateField<'a, T> {
    // Unused by a plugin without state.
    #[allow(dead_code)]
    pub(crate) fn new(host: &'a Host, index: u32, name: &'static str) -> Self {
        Self {
            host,
            index,
            name,
            _type: PhantomData,
        }
    }

    /// Its current value, an open History gesture's included.
    pub fn get(&self) -> T {
        self.try_get()
            .unwrap_or_else(|error| panic!("state.{}: {error}", self.name))
    }

    /// Its current value, or why the runtime could not give it.
    pub fn try_get(&self) -> Result<T, Error> {
        let json = self.host.state(self.index)?;
        crate::json::from_json(&json).map_err(Error::from)
    }

    /// Sets it as the UI does: checked against its declaration (an array's
    /// `maxLength`), recorded in History, and published to the UI and, for
    /// an `audio: true` field, to the processing. Panics with the reason
    /// when the value is refused; [`try_set`](Self::try_set) returns it.
    ///
    /// Editor state (`lifetime: 'editor'`) keeps its default while no editor
    /// is open: any other value is refused then. So is a write
    /// [`schedule`](AsyncTaskContext::schedule)d by an async task that
    /// outlived the editor session it was started in, which must not reach
    /// a later one: use `try_set` there.
    pub fn set(&self, value: impl Into<T>) {
        if let Err(error) = self.try_set(value) {
            panic!("state.{}: {error}", self.name);
        }
    }

    /// As [`set`](Self::set), returning why a value was refused.
    pub fn try_set(&self, value: impl Into<T>) -> Result<(), Error> {
        let json = crate::json::to_json(&value.into())?;
        self.host.set_state(self.index, &json)
    }
}

/// A controller's shared store, owned: what an async task keeps across its
/// `.await`s. Dereferences to [`Controller::Shared`].
pub struct SharedStore<C: Controller> {
    core: Arc<Core<C>>,
}

impl<C: Controller> Clone for SharedStore<C> {
    fn clone(&self) -> Self {
        Self {
            core: self.core.clone(),
        }
    }
}

impl<C: Controller> std::ops::Deref for SharedStore<C> {
    type Target = C::Shared;

    fn deref(&self) -> &C::Shared {
        &self.core.shared
    }
}

/// A controller's stores, as an async task reaches them: the shared one
/// only. The local store is the control thread's; reach it with
/// [`AsyncTaskContext::schedule`].
pub struct AsyncStore<C: Controller> {
    /// The store async tasks share.
    pub shared: SharedStore<C>,
}

impl<C: Controller> Clone for AsyncStore<C> {
    fn clone(&self) -> Self {
        Self {
            shared: self.shared.clone(),
        }
    }
}

/// What an `async: true` native method is given: owned, `Send` and `Sync`,
/// to keep across `.await`s and on any thread. It reaches what is safe off
/// the control thread (the shared store, the processor's resources), and
/// [`schedule`](Self::schedule)s the rest onto it.
///
/// It refers to nothing an editor owns: it stays valid after the editor
/// that called the method closed, and after the plugin instance is
/// destroyed, when `schedule` fails with [`ScheduleError::ShutDown`].
pub struct AsyncTaskContext<C: Controller> {
    /// The controller's shared store.
    pub store: AsyncStore<C>,
    /// The processor's audio resources.
    pub processor: ProcessorHandle,
    /// Nonblocking messages to the processor, at the next block.
    pub midi: crate::midi::MidiSender,
    /// The plugin's identity.
    pub plugin: PluginInfo,
    core: Arc<Core<C>>,
    // The editor session it was made in; 0 when no editor was open.
    session: u64,
}

impl<C: Controller> Clone for AsyncTaskContext<C> {
    fn clone(&self) -> Self {
        Self {
            store: self.store.clone(),
            processor: self.processor.clone(),
            midi: self.midi.clone(),
            plugin: self.plugin,
            core: self.core.clone(),
            session: self.session,
        }
    }
}

impl<C: Controller> AsyncTaskContext<C> {
    pub(crate) fn new(core: &Arc<Core<C>>, session: u64) -> Self {
        Self {
            store: AsyncStore {
                shared: SharedStore { core: core.clone() },
            },
            processor: core.processor.clone(),
            midi: core.midi.clone(),
            plugin: PluginInfo::CURRENT,
            core: core.clone(),
            session,
        }
    }

    /// Runs `callback` on the control thread, with a [`TaskContext`] of its
    /// own, and resolves to what it returns.
    ///
    /// Lazy, as Rust futures are: nothing is queued until the returned
    /// future is first polled (awaited). The callback then runs at the
    /// control thread's next opportunity, never inside another call, and
    /// alone: no JavaScript or other callback runs meanwhile.
    ///
    /// Dropping the future before the callback started cancels it: it never
    /// runs. Once it started it runs to its end, and what it returns is
    /// dropped. Cancellation undoes nothing a callback did.
    ///
    /// Fails with [`ScheduleError::ShutDown`] when the plugin instance shut
    /// down before the callback ran, and [`ScheduleError::Panicked`] when it
    /// panicked. A callback's own errors are its return value:
    /// `ctx.schedule(|ctx| ctx.presets.load(&PresetRef::factory("warm"))).await??`.
    ///
    /// The editors may have closed meanwhile. The callback runs all the
    /// same, but editor state refuses what a task of an earlier editor
    /// session writes ([`StateField::try_set`] returns why).
    pub fn schedule<R, F>(&self, callback: F) -> Schedule<C, F, R>
    where
        F: FnOnce(&mut TaskContext<'_, C>) -> R + Send + 'static,
        R: Send + 'static,
    {
        Schedule::new(self.core.clone(), self.session, callback)
    }
}

/// What a plugin instance's controller shares with its tasks.
pub(crate) struct Core<C: Controller> {
    pub shared: C::Shared,
    pub control: ControlQueue<C>,
    pub executor: Executor,
    pub processor: ProcessorHandle,
    pub midi: crate::midi::MidiSender,
}

/// Why a native call did not run.
#[derive(Debug)]
pub(crate) enum CallError {
    NoSuchMethod,
    /// A synchronous call of an async method, or the other way around.
    // Never made by a config whose methods are all of one kind.
    #[allow(dead_code)]
    WrongKind,
    Malformed(crate::wire::WireError),
    /// A call while another holds the local store (a service calling back
    /// into the controller).
    Reentrant,
    ShutDown,
    Panicked(String),
    Failed(String),
}

impl CallError {
    pub fn message(&self) -> String {
        match self {
            Self::NoSuchMethod => "the controller has no such method".into(),
            Self::WrongKind => "called as the other kind of method (sync or async)".into(),
            Self::Malformed(error) => error.to_string(),
            Self::Reentrant => "the controller was called again during one of its own calls".into(),
            Self::ShutDown => "the plugin instance has shut down".into(),
            Self::Panicked(message) => format!("the controller panicked: {message}"),
            Self::Failed(message) => message.clone(),
        }
    }
}

impl From<crate::wire::WireError> for CallError {
    fn from(error: crate::wire::WireError) -> Self {
        Self::Malformed(error)
    }
}

/// A method's future, its result encoded.
pub(crate) type NativeFuture = Pin<Box<dyn Future<Output = Result<Vec<u8>, Error>> + Send>>;

/// What [`Instance::run`] did.
pub(crate) enum Ran {
    Nothing,
    Task,
    Completion {
        operation: u64,
        result: Result<Vec<u8>, String>,
    },
    /// A hook that had to wait ran, and failed; its message.
    HookFailed(String),
}

/// What the runtime tells the controller, for its hooks.
#[derive(Debug)]
pub(crate) enum Event {
    PresetLoaded(PresetRef),
    AuditionChanged(Option<Audition>),
    EditorOpened(u64, EditorState),
    EditorChanged(u64, EditorState),
    EditorClosed(u64),
}

/// One plugin instance's controller: its stores, its control queue and its
/// executor. Owned by the runtime, on the control thread.
pub(crate) struct Instance<C: NativeMethods> {
    core: Arc<Core<C>>,
    local: RefCell<C::Local>,
    host: Host,
    operations: RefCell<HashMap<u64, Arc<Task>>>,
    shut_down: Cell<bool>,
    initialized: Cell<bool>,
    editors: Rc<Editors>,
    sessions: RefCell<Sessions>,
    // Events whose hooks are still to run: they came during a call.
    events: RefCell<VecDeque<Event>>,
    wake: Wake,
    midi: RefCell<Option<crate::midi::MidiReceiver>>,
}

/// The editor sessions: one lasts from the first editor that opens to the
/// last that closes. Kept as the runtime tells, ahead of the hooks, which
/// may have to wait.
#[derive(Default)]
struct Sessions {
    open: Vec<u64>,
    last: u64,
}

impl Sessions {
    fn told(&mut self, event: &Event) {
        match event {
            Event::EditorOpened(id, _) if !self.open.contains(id) => {
                if self.open.is_empty() {
                    self.last += 1;
                }
                self.open.push(*id);
            }
            Event::EditorClosed(id) => self.open.retain(|open| open != id),
            _ => {}
        }
    }

    /// The session there is, or 0: a number never used before.
    fn current(&self) -> u64 {
        if self.open.is_empty() { 0 } else { self.last }
    }
}

/// Polls a method's future, turning a panic into its failure.
struct Guarded(NativeFuture);

impl Future for Guarded {
    type Output = Result<Vec<u8>, String>;

    fn poll(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<Self::Output> {
        match catch_unwind(AssertUnwindSafe(|| self.0.as_mut().poll(context))) {
            Ok(Poll::Pending) => Poll::Pending,
            Ok(Poll::Ready(result)) => {
                Poll::Ready(result.map_err(|error| error.message().to_owned()))
            }
            Err(panic) => Poll::Ready(Err(format!("panicked: {}", panic_message(&*panic)))),
        }
    }
}

impl<C: NativeMethods> Instance<C> {
    pub fn new(
        host: Host,
        wake: Wake,
        slots: Arc<ResourceSlots>,
        midi: Arc<crate::midi::MidiInbox>,
    ) -> Self {
        let receiver = if C::MIDI_INPUT {
            Some(
                midi.subscribe(true)
                    .expect("one MIDI controller per processor instance"),
            )
        } else {
            None
        };
        let sender = crate::midi::MidiSender {
            inbox: midi,
            source: crate::midi::MidiSource::Controller,
            lifetime: Some(Arc::new(std::sync::atomic::AtomicBool::new(true))),
        };
        Self {
            core: Arc::new(Core {
                shared: C::Shared::default(),
                control: ControlQueue::new(wake.clone()),
                executor: Executor::new(wake.clone()),
                processor: ProcessorHandle::new(slots),
                midi: sender,
            }),
            local: RefCell::new(C::Local::default()),
            editors: Editors::new(host.clone()),
            sessions: RefCell::new(Sessions::default()),
            events: RefCell::new(VecDeque::new()),
            wake,
            initialized: Cell::new(false),
            host,
            operations: RefCell::new(HashMap::new()),
            shut_down: Cell::new(false),
            midi: RefCell::new(receiver),
        }
    }

    pub fn async_context(&self) -> AsyncTaskContext<C> {
        AsyncTaskContext::new(&self.core, self.sessions.borrow().current())
    }

    /// Runs `body` with a fresh [`TaskContext`].
    pub fn with_context<R>(
        &self,
        body: impl FnOnce(&mut TaskContext<'_, C>) -> R,
    ) -> Result<R, CallError> {
        self.with_host(&self.host, body)
    }

    fn with_host<R>(
        &self,
        host: &Host,
        body: impl FnOnce(&mut TaskContext<'_, C>) -> R,
    ) -> Result<R, CallError> {
        if self.shut_down.get() {
            return Err(CallError::ShutDown);
        }
        let mut local = self
            .local
            .try_borrow_mut()
            .map_err(|_| CallError::Reentrant)?;
        let mut ctx = TaskContext {
            store: TaskStore {
                local: &mut *local,
                shared: &self.core.shared,
            },
            params: ParameterAccess::new(host),
            state: StateAccess::new(host),
            events: plugin::event_publishers(host),
            history: HistoryAccess { host },
            presets: PresetsAccess { host },
            processor: &self.core.processor,
            midi: self.core.midi.clone(),
            plugin: PluginInfo::CURRENT,
            editors: &self.editors,
            _control_thread: PhantomData,
        };
        catch_unwind(AssertUnwindSafe(|| body(&mut ctx)))
            .map_err(|panic| CallError::Panicked(panic_message(&*panic)))
    }

    /// A synchronous method: its encoded result.
    pub fn call(&self, method: u32, args: &[u8]) -> Result<Vec<u8>, CallError> {
        self.with_context(|ctx| plugin::call::<C>(method, ctx, args))?
    }

    /// A saved document was restored: the controller's
    /// [`restored`](Controller::restored), with the report's JSON.
    pub fn restored(&self, report: &[u8]) -> Result<(), CallError> {
        let report = std::str::from_utf8(report)
            .ok()
            .and_then(|text| crate::restore::RestoreReport::from_json(text).ok())
            .ok_or_else(|| CallError::Failed("malformed restore report".into()))?;
        self.with_context(|ctx| C::restored(ctx, &report))
    }

    /// The controller's [`initialized`](Controller::initialized), the first
    /// time.
    pub fn initialized(&self) -> Result<(), CallError> {
        if self.initialized.replace(true) {
            return Ok(());
        }
        self.with_context(C::initialized)
    }

    /// Runs `event`'s hooks: now, or when the runtime told of it during one
    /// of the controller's own calls (a host that resizes an editor before
    /// it answers the request), at the control thread's next opportunity.
    /// Events keep their order either way.
    pub fn notify(&self, event: Event) -> Result<(), CallError> {
        if self.shut_down.get() {
            return Err(CallError::ShutDown);
        }
        self.sessions.borrow_mut().told(&event);
        {
            let mut events = self.events.borrow_mut();
            match (events.back_mut(), &event) {
                // Still to be told: once, as it is now.
                (Some(Event::EditorChanged(last, known)), Event::EditorChanged(id, state))
                    if last == id =>
                {
                    *known = *state;
                }
                (Some(Event::AuditionChanged(last)), Event::AuditionChanged(audition)) => {
                    last.clone_from(audition);
                }
                _ => events.push_back(event),
            }
        }
        if self.local.try_borrow_mut().is_err() {
            self.wake.wake();
            return Ok(());
        }
        self.deliver()
    }

    /// Runs the hooks of the events there are; one they cause waits for the
    /// next [`run`](Self::run). Every hook runs, and the first failure is
    /// returned.
    fn deliver(&self) -> Result<(), CallError> {
        let count = self.events.borrow().len();
        let mut outcome = Ok(());
        for _ in 0..count {
            let result = self.deliver_next();
            outcome = outcome.and(result);
        }
        outcome
    }

    // The registry changes first, and no borrow of it is held by a hook.
    fn deliver_next(&self) -> Result<(), CallError> {
        let Some(event) = self.events.borrow_mut().pop_front() else {
            return Ok(());
        };
        match event {
            Event::PresetLoaded(preset) => self.with_context(|ctx| C::preset_loaded(ctx, &preset)),
            Event::AuditionChanged(audition) => {
                self.with_context(|ctx| C::audition_changed(ctx, audition.as_ref()))
            }
            Event::EditorOpened(id, state) => {
                let editor = self.editors.insert(id, state).ok_or_else(|| {
                    CallError::Failed(format!("the runtime opened editor {id} twice"))
                })?;
                self.with_context(|ctx| C::editor_opened(ctx, &editor))
            }
            Event::EditorChanged(id, state) => {
                let Some((editor, changes)) = self.editors.update(id, state) else {
                    return Ok(());
                };
                type Hook<C> = fn(&mut TaskContext<'_, C>, &Editor);
                let hooks: [(bool, Hook<C>); 3] = [
                    (changes.visibility, C::editor_visibility_changed),
                    (changes.focus, C::editor_focus_changed),
                    (changes.geometry, C::editor_geometry_changed),
                ];
                let mut outcome = Ok(());
                for (changed, hook) in hooks {
                    if changed {
                        let result = self.with_context(|ctx| hook(ctx, &editor));
                        outcome = outcome.and(result);
                    }
                }
                outcome
            }
            Event::EditorClosed(id) => {
                let Some(editor) = self.editors.remove(id) else {
                    return Ok(());
                };
                self.with_context(|ctx| C::editor_closed(ctx, &editor))
            }
        }
    }

    /// Starts an async method as `operation`, whose completion
    /// [`run`](Self::run) hands back.
    pub fn start(&self, method: u32, operation: u64, args: &[u8]) -> Result<(), CallError> {
        if self.shut_down.get() {
            return Err(CallError::ShutDown);
        }
        let context = self.async_context();
        let future = catch_unwind(AssertUnwindSafe(|| {
            plugin::start::<C>(method, context, args)
        }))
        .map_err(|panic| CallError::Panicked(panic_message(&*panic)))??;
        let core = self.core.clone();
        let task: TaskFuture = Box::pin(async move {
            let result = Guarded(future).await;
            // Dropped when the instance has shut down meanwhile.
            let _ = core
                .control
                .push(ControlItem::Completion { operation, result });
        });
        let task = self.core.executor.spawn(task).ok_or(CallError::ShutDown)?;
        self.operations.borrow_mut().insert(operation, task);
        Ok(())
    }

    /// Cancels `operation`: its completion is never handed back, and its
    /// future is dropped at its next suspension point.
    pub fn cancel(&self, operation: u64) {
        let task = self.operations.borrow_mut().remove(&operation);
        if let Some(task) = task {
            self.core.executor.cancel(&task);
        }
    }

    /// Runs the next item of the control thread's: an event's hooks that had
    /// to wait, processor MIDI, a scheduled callback, or an async method's completion, which the runtime then delivers.
    pub fn run(&self) -> Result<Ran, CallError> {
        if self.shut_down.get() {
            return Ok(Ran::Nothing);
        }
        if self.local.try_borrow_mut().is_err() {
            return Err(CallError::Reentrant);
        }
        if !self.events.borrow().is_empty() {
            return Ok(match self.deliver_next() {
                Ok(()) => Ran::Task,
                Err(error) => Ran::HookFailed(error.message()),
            });
        }
        let batch = self
            .midi
            .borrow_mut()
            .as_mut()
            .map(|receiver| receiver.receive());
        if let Some(batch) = batch {
            if !batch.events.is_empty() || batch.reset {
                self.with_context(|ctx| C::midi(ctx, batch))?;
                return Ok(Ran::Task);
            }
        }
        loop {
            match self.core.control.pop() {
                None => {
                    // Browser futures and scheduled control callbacks get
                    // separate turns; neither executes inside the other.
                    #[cfg(target_arch = "wasm32")]
                    if self.core.executor.poll_one() {
                        return Ok(Ran::Task);
                    }
                    return Ok(Ran::Nothing);
                }
                // A cancelled callback is dropped: it never runs, and is no
                // task of the control thread's.
                Some(ControlItem::Task { task, .. }) if !task.pending() => {}
                Some(ControlItem::Task { task, session }) => {
                    // A callback's panic is its future's error, not ours. Its
                    // future may cancel it between `pending` and here: `run`
                    // decides under the slot's lock.
                    if session == self.sessions.borrow().current() {
                        self.with_context(|ctx| task.run(ctx))?;
                    } else {
                        self.with_host(&self.host.expired(), |ctx| task.run(ctx))?;
                    }
                    return Ok(Ran::Task);
                }
                Some(ControlItem::Completion { operation, result }) => {
                    // A cancelled operation's completion is dropped.
                    if self.operations.borrow_mut().remove(&operation).is_some() {
                        return Ok(Ran::Completion { operation, result });
                    }
                }
            }
        }
    }

    /// Tells the controller of the editors still open, and of its end, then
    /// invalidates every queued callback (their futures fail with
    /// [`ScheduleError::ShutDown`]), drops every task on the worker, and
    /// waits for it. Afterwards nothing of the controller runs again.
    pub fn shutdown(&self) {
        if self.shut_down.get() {
            return;
        }
        // A failed hook has told its own part; nobody is left to be told.
        let _ = self.deliver();
        for editor in self.editors.list() {
            let _ = self.notify(Event::EditorClosed(editor.id));
        }
        if self.initialized.get() {
            let _ = self.with_context(C::shutdown);
        }
        self.shut_down.set(true);
        self.editors.shut_down();
        self.events.borrow_mut().clear();
        if let Some(live) = &self.core.midi.lifetime {
            live.store(false, std::sync::atomic::Ordering::Release);
        }
        self.midi.borrow_mut().take();
        for item in self.core.control.close() {
            match item {
                ControlItem::Task { task, .. } => task.shut_down(),
                ControlItem::Completion { .. } => {}
            }
        }
        self.core.executor.shutdown();
        self.operations.borrow_mut().clear();
        // What tasks dropped meanwhile queued, discarded.
        for item in self.core.control.close() {
            if let ControlItem::Task { task, .. } = item {
                task.shut_down();
            }
        }
    }
}

impl<C: NativeMethods> Drop for Instance<C> {
    fn drop(&mut self) {
        self.shutdown();
    }
}

// Unused while a crate's controller methods use none of them.
#[allow(dead_code)]
fn _assert_contexts() {
    fn send_sync<T: Send + Sync>() {}
    fn contexts<C: Controller>() {
        send_sync::<AsyncTaskContext<C>>();
    }
}

/// Converts a `ScheduleError` into the [`Error`] a method fails with.
impl From<ScheduleError> for CallError {
    fn from(error: ScheduleError) -> Self {
        Self::Failed(error.to_string())
    }
}
