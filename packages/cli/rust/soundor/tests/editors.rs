//! The controller's lifecycle hooks and its editors: the registry, the order
//! and number of the hooks, size requests, and a host that calls back while
//! it is called.

use std::cell::{Cell, RefCell};
use std::ffi::c_void;

use soundor::ffi::controller::{
    SoundorControllerHost, SoundorEditorState, SoundorWriter, editor_event, editor_request, ran,
    status,
};
use soundor::prelude::*;
use soundor::testing::{TestController, TestEditor};
use soundor::types::{Analysis, Curve};

thread_local! {
    // What the hooks saw, one line each: it outlives the controller.
    static LOG: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
    // What a hook does besides: its name, and the action.
    static ACTION: Cell<Option<(&'static str, Action)>> = const { Cell::new(None) };
}

#[derive(Clone, Copy)]
enum Action {
    Resize(f64, f64),
    Load,
    Panic,
}

fn log() -> Vec<String> {
    LOG.with_borrow_mut(std::mem::take)
}

fn told(ctx: &mut TaskContext<PluginController>, hook: &'static str, editor: Option<&Editor>) {
    let open: Vec<_> = ctx.editors().iter().map(|editor| editor.id).collect();
    let mut line = format!("{hook} {open:?}");
    if let Some(editor) = editor {
        line.push_str(&format!(" #{}", editor.id));
        ctx.store.local.last = Some(editor.clone());
    }
    LOG.with_borrow_mut(|log| log.push(line));
    let Some((wanted, action)) = ACTION.get() else {
        return;
    };
    if wanted != hook {
        return;
    }
    ACTION.set(None);
    match action {
        Action::Resize(width, height) => {
            let result = editor.unwrap().request_size(width, height);
            LOG.with_borrow_mut(|log| log.push(format!("requested {result:?}")));
        }
        Action::Load => ctx.presets.load(&PresetRef::factory("warm")).unwrap(),
        Action::Panic => panic!("{hook} panicked"),
    }
}

#[derive(Default)]
struct LocalStore {
    last: Option<Editor>,
}
struct PluginController;

impl Controller for PluginController {
    type Local = LocalStore;
    type Shared = ();

    fn initialized(ctx: &mut TaskContext<Self>) {
        told(ctx, "initialized", None);
    }
    fn shutdown(ctx: &mut TaskContext<Self>) {
        // The runtime's services still answer.
        assert!(ctx.params.gain.get().is_finite());
        told(ctx, "shutdown", None);
    }
    fn restored(ctx: &mut TaskContext<Self>, _: &RestoreReport) {
        told(ctx, "restored", None);
    }
    fn preset_loaded(ctx: &mut TaskContext<Self>, preset: &PresetRef) {
        assert_eq!(
            ctx.presets.selection().unwrap().selected.as_ref(),
            Some(preset)
        );
        told(ctx, "preset_loaded", None);
    }
    fn audition_changed(ctx: &mut TaskContext<Self>, audition: Option<&Audition>) {
        assert_eq!(ctx.presets.audition().unwrap().as_ref(), audition);
        let name = audition.map(|audition| audition.name.clone().unwrap_or_default());
        told(ctx, "audition", None);
        LOG.with_borrow_mut(|log| log.push(format!("plays {name:?}")));
    }
    fn editor_opened(ctx: &mut TaskContext<Self>, editor: &Editor) {
        told(ctx, "opened", Some(editor));
    }
    fn editor_closed(ctx: &mut TaskContext<Self>, editor: &Editor) {
        assert!(ctx.editor(editor.id).is_none());
        assert_eq!(editor.request_size(900, 600), Err(EditorError::Closed));
        told(ctx, "closed", Some(editor));
    }
    fn editor_visibility_changed(ctx: &mut TaskContext<Self>, editor: &Editor) {
        told(ctx, "visibility", Some(editor));
    }
    fn editor_focus_changed(ctx: &mut TaskContext<Self>, editor: &Editor) {
        told(ctx, "focus", Some(editor));
    }
    fn editor_geometry_changed(ctx: &mut TaskContext<Self>, editor: &Editor) {
        // The registry has what the hook is given.
        assert_eq!(ctx.editor(editor.id).unwrap().size, editor.size);
        told(ctx, "geometry", Some(editor));
    }
}

impl NativeMethods for PluginController {
    fn analyze(_: &mut TaskContext<Self>, _: Vec<f32>) -> Analysis {
        unimplemented!()
    }
    fn describe(_: &mut TaskContext<Self>, _: f32, _: u64, _: Vec<String>) -> String {
        unimplemented!()
    }
    async fn fail(_: AsyncTaskContext<Self>, _: String) -> Result<(), Error> {
        unimplemented!()
    }
    fn increment(ctx: &mut TaskContext<Self>) -> i32 {
        // Requests a size of every editor, inside a native call.
        for editor in ctx.editors() {
            editor.request_size(1000, 700).unwrap();
        }
        ctx.editor_count() as i32
    }
    async fn increment_later(_: AsyncTaskContext<Self>) -> Result<i32, Error> {
        unimplemented!()
    }
    async fn load_table(_: AsyncTaskContext<Self>, _: u32) -> Result<Vec<f32>, Error> {
        unimplemented!()
    }
    fn pick(_: &mut TaskContext<Self>, _: Option<Curve>) -> Curve {
        unimplemented!()
    }
    fn reset(_: &mut TaskContext<Self>) {
        unimplemented!()
    }
}

#[derive(Default)]
struct PluginProcessor;
impl Processor for PluginProcessor {
    fn prepare(&mut self, _: &PrepareContext) {}
    fn process(&mut self, _: &mut ProcessContext) {}
}

soundor::export!(PluginProcessor, PluginController);

fn controller() -> TestController<PluginController> {
    log();
    TestController::new()
}

#[test]
fn a_controller_starts_without_editors_and_begins_and_ends_once() {
    let controller = controller();
    assert_eq!(log(), ["initialized []"]);
    controller.task(|ctx| {
        assert!(ctx.editors().is_empty());
        assert_eq!(ctx.editor_count(), 0);
        assert!(ctx.editor(1).is_none());
        assert!(!ctx.is_editor_visible());
        assert!(!ctx.is_editor_focused());
    });
    controller.open_editor(TestEditor::default());
    controller.close_editor(1);
    controller.open_editor(TestEditor::default());
    log();
    controller.shutdown();
    controller.shutdown();
    drop(controller);
    // An editor still open closes first.
    assert_eq!(log(), ["closed [] #2", "shutdown []"]);
}

#[test]
fn editors_are_found_told_apart_and_never_share_an_id() {
    let controller = controller();
    let a = controller.open_editor(TestEditor::new(800.0, 600.0));
    let b = controller.open_editor(TestEditor::new(400.0, 300.0));
    controller.task(|ctx| {
        let ids: Vec<_> = ctx.editors().iter().map(|editor| editor.id).collect();
        assert_eq!(ids, [a, b]);
        assert_eq!(ctx.editor(b).unwrap().size.width, 400.0);
        assert_eq!(ctx.editor(b).unwrap().view_size.scale, 1.0);
        assert!(ctx.is_editor_visible());
        assert!(!ctx.is_editor_focused());
    });
    controller.close_editor(a);
    assert!(controller.task(|ctx| ctx.editor(a).is_none() && ctx.editor(b).is_some()));
    controller.close_editor(b);
    assert_eq!(controller.task(|ctx| ctx.editor_count()), 0);
    let c = controller.open_editor(TestEditor::default());
    assert!(c != a && c != b);
    assert_eq!(
        log(),
        [
            "initialized []".into(),
            format!("opened [{a}] #{a}"),
            format!("opened [{a}, {b}] #{b}"),
            format!("closed [{b}] #{a}"),
            format!("closed [] #{b}"),
            format!("opened [{c}] #{c}"),
        ]
    );
}

#[test]
fn controllers_have_editors_of_their_own() {
    let (a, b) = (controller(), controller());
    a.open_editor(TestEditor::default());
    assert_eq!(a.editors().len(), 1);
    assert!(b.editors().is_empty());
}

#[test]
fn a_change_reaches_the_hook_of_what_changed_once() {
    let controller = controller();
    let a = controller.open_editor(TestEditor::default());
    let b = controller.open_editor(TestEditor::default());
    log();
    controller.update_editor(b, |editor| editor.focused = true);
    controller.update_editor(b, |editor| editor.focused = true);
    assert!(controller.task(|ctx| ctx.is_editor_focused() && !ctx.editor(a).unwrap().focused));
    controller.update_editor(a, |editor| editor.visible = false);
    controller.update_editor(b, |_| {});
    // Hidden is not closed.
    assert_eq!(controller.editors().len(), 2);
    assert!(controller.task(|ctx| ctx.is_editor_visible()));
    controller.update_editor(b, |editor| editor.resize(640.0, 480.0));
    controller.update_editor(b, |editor| editor.view_size.scale = 2.0);
    assert_eq!(
        log(),
        [
            "focus [1, 2] #2",
            "visibility [1, 2] #1",
            "geometry [1, 2] #2",
            "geometry [1, 2] #2"
        ]
    );
    controller.update_editor(a, |editor| {
        editor.visible = true;
        editor.focused = true;
        editor.resize(100.0, 100.0);
    });
    assert_eq!(
        log(),
        [
            "visibility [1, 2] #1",
            "focus [1, 2] #1",
            "geometry [1, 2] #1"
        ]
    );
}

#[test]
fn a_size_is_requested_not_set() {
    let controller = controller();
    let id = controller.open_editor(TestEditor::new(800.0, 600.0));
    log();
    controller.task(|ctx| {
        let editor = ctx.editor(id).unwrap();
        editor.request_size(900, 600).unwrap();
        editor.request_size(editor.size.width * 1.5, 599.6).unwrap();
        // The size is the host's to change.
        assert_eq!(ctx.editor(id).unwrap().size.width, 800.0);
    });
    assert_eq!(
        controller.host().editor_requests(),
        [(id, 900.0, 600.0), (id, 1200.0, 600.0)]
    );
    assert!(log().is_empty());
    // The host answers with a size of its own.
    controller.update_editor(id, |editor| editor.resize(1100.0, 600.0));
    assert_eq!(log(), ["geometry [1] #1"]);
    assert_eq!(controller.editors()[0].size.width, 1100.0);
}

#[test]
fn a_request_that_cannot_be_made_says_why() {
    let controller = controller();
    let mut fixed = TestEditor::default();
    fixed.size.resizable = false;
    let fixed = controller.open_editor(fixed);
    let id = controller.open_editor(TestEditor::default());
    let kept = controller.task(|ctx| {
        assert_eq!(
            ctx.editor(fixed).unwrap().request_size(900, 600),
            Err(EditorError::NotResizable)
        );
        let editor = ctx.editor(id).unwrap();
        for (width, height) in [
            (0.0, 600.0),
            (900.0, -1.0),
            (f64::NAN, 600.0),
            (900.0, f64::INFINITY),
        ] {
            assert_eq!(
                editor.request_size(width, height),
                Err(EditorError::InvalidSize)
            );
        }
        editor
    });
    controller.close_editor(id);
    // Another editor opens: the old handle never reaches it.
    controller.open_editor(TestEditor::default());
    assert_eq!(kept.request_size(900, 600), Err(EditorError::Closed));
    drop(controller);
    assert_eq!(kept.request_size(900, 600), Err(EditorError::Closed));
    assert!(!EditorError::Closed.to_string().is_empty());
}

#[test]
fn an_opened_editor_takes_requests() {
    let controller = controller();
    ACTION.set(Some(("opened", Action::Resize(1000.0, 600.0))));
    let id = controller.open_editor(TestEditor::default());
    assert_eq!(controller.host().editor_requests(), [(id, 1000.0, 600.0)]);
}

#[test]
fn a_loaded_preset_is_told_and_a_failed_load_is_not() {
    let controller = controller();
    log();
    controller.load_preset(&PresetRef::factory("warm")).unwrap();
    assert_eq!(log(), ["preset_loaded []"]);
    controller
        .load_preset(&PresetRef::factory("gone"))
        .unwrap_err();
    // The controller's own load: told after the call that made it.
    controller.task(|ctx| {
        ctx.presets.load(&PresetRef::factory("gone")).unwrap_err();
        ctx.presets.load(&PresetRef::factory("warm")).unwrap();
        assert!(log().is_empty());
    });
    assert_eq!(log(), ["preset_loaded []"]);
    // No load: a save, an edit, undo and redo, a restore.
    controller.task(|ctx| {
        ctx.presets.save("Mine", None).unwrap();
        ctx.params.gain.set(0.25);
        assert!(ctx.history.undo());
        assert!(ctx.history.redo());
    });
    controller.restored(&RestoreReport::default());
    assert_eq!(log(), ["restored []"]);
}

#[test]
fn a_failed_hook_leaves_the_others_and_the_controller_working() {
    let controller = controller();
    let id = controller.open_editor(TestEditor::default());
    log();
    ACTION.set(Some(("focus", Action::Panic)));
    let failed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        controller.update_editor(id, |editor| {
            editor.focused = true;
            editor.resize(500.0, 500.0);
        });
    }));
    assert!(failed.is_err());
    assert_eq!(log(), ["focus [1] #1", "geometry [1] #1"]);
    controller.close_editor(id);
    assert_eq!(log(), ["closed [] #1"]);
}

// ── A host that calls back while it is called, through the exported ABI ──────

/// Answers a size request at once, before it returns, as some hosts resize.
struct SyncHost {
    handle: Cell<*mut c_void>,
    close: Cell<bool>,
    wakes: Cell<usize>,
}

fn state(width: f64) -> SoundorEditorState {
    SoundorEditorState {
        width,
        height: 600.0,
        view_width: width,
        view_height: 600.0,
        view_scale: 1.0,
        safe_width: width,
        safe_height: 600.0,
        resizable: 1,
        visible: 1,
        ..SoundorEditorState::default()
    }
}

const SILENT: SoundorWriter = SoundorWriter {
    user: std::ptr::null_mut(),
    write: None,
};

fn tell(handle: *mut c_void, event: u32, id: u64, state: &SoundorEditorState) -> i32 {
    let exports = __soundor_controller_exports::exports();
    // SAFETY: the handle is live, and the state valid for the call.
    unsafe { (exports.editor)(handle, event, id, state, SILENT) }
}

unsafe extern "C" fn sync_wake(user: *mut c_void) {
    // SAFETY: the table's own `user`; no controller thread is started here.
    let host = unsafe { &*user.cast::<SyncHost>() };
    host.wakes.set(host.wakes.get() + 1);
}

unsafe extern "C" fn sync_request(user: *mut c_void, editor: u64, width: f64, _: f64) -> i32 {
    // SAFETY: as `sync_wake`.
    let host = unsafe { &*user.cast::<SyncHost>() };
    // Two sizes, as a host that adjusts: one consistent notification.
    assert_eq!(
        tell(
            host.handle.get(),
            editor_event::CHANGED,
            editor,
            &state(width)
        ),
        status::OK
    );
    assert_eq!(
        tell(
            host.handle.get(),
            editor_event::CHANGED,
            editor,
            &state(width - 10.0)
        ),
        status::OK
    );
    if host.close.get() {
        let closed = SoundorEditorState::default();
        assert_eq!(
            tell(host.handle.get(), editor_event::CLOSED, editor, &closed),
            status::OK
        );
    }
    editor_request::OK
}

fn with_sync_host(body: impl FnOnce(&SyncHost, *mut c_void)) {
    log();
    let host = SyncHost {
        handle: Cell::new(std::ptr::null_mut()),
        close: Cell::new(false),
        wakes: Cell::new(0),
    };
    let services = TestController::<PluginController>::new();
    log();
    let exports = __soundor_controller_exports::exports();
    let table = SoundorControllerHost {
        user: (&host as *const SyncHost).cast_mut().cast(),
        wake: Some(sync_wake),
        parameter_get: Some(zero),
        parameter_set: None,
        state_get: None,
        state_set: None,
        history: None,
        presets: None,
        request_editor_size: Some(sync_request),
        ..services.host().table()
    };
    // SAFETY: the table and the host outlive the handle.
    let handle = unsafe { (exports.create)(&table, std::ptr::null_mut()) };
    assert!(!handle.is_null());
    host.handle.set(handle);
    // SAFETY: the handle is live until `destroy`.
    unsafe {
        assert_eq!((exports.initialized)(handle, SILENT), status::OK);
        assert_eq!((exports.initialized)(handle, SILENT), status::OK);
    }
    assert_eq!(log(), ["initialized []"]);
    body(&host, handle);
    let handle = host.handle.get();
    if !handle.is_null() {
        // SAFETY: the handle came from `create`, and is not used again.
        unsafe { (exports.destroy)(handle) };
        assert_eq!(log().last().unwrap(), "shutdown []");
    }
}

unsafe extern "C" fn zero(_: *mut c_void, _: u32) -> f64 {
    0.0
}

fn run(handle: *mut c_void) -> i32 {
    let exports = __soundor_controller_exports::exports();
    let mut operation = 0;
    // SAFETY: the handle is live.
    unsafe { (exports.run)(handle, &mut operation, SILENT) }
}

#[test]
fn a_host_that_resizes_during_the_request_reaches_the_hook_after_it() {
    with_sync_host(|host, handle| {
        ACTION.set(Some(("opened", Action::Resize(900.0, 600.0))));
        assert_eq!(
            tell(handle, editor_event::OPENED, 7, &state(800.0)),
            status::OK
        );
        // Never inside the hook that asked: the two sizes wait as one.
        assert_eq!(log(), ["opened [7] #7", "requested Ok(())"]);
        assert!(host.wakes.get() > 0);
        assert_eq!(run(handle), ran::TASK);
        assert_eq!(log(), ["geometry [7] #7"]);
        assert_eq!(run(handle), ran::NOTHING);
        assert!(log().is_empty());
        assert_eq!(
            tell(handle, editor_event::CHANGED, 7, &state(890.0)),
            status::OK
        );
        assert!(log().is_empty(), "the size it already had");
    });
}

#[test]
fn an_editor_closed_during_a_call_closes_after_it() {
    with_sync_host(|host, handle| {
        host.close.set(true);
        ACTION.set(Some(("opened", Action::Resize(900.0, 600.0))));
        tell(handle, editor_event::OPENED, 1, &state(800.0));
        log();
        // Another event comes first: the ones that waited go before it.
        tell(handle, editor_event::OPENED, 2, &state(800.0));
        assert_eq!(log(), ["geometry [1] #1", "closed [] #1", "opened [2] #2"]);
        assert_eq!(run(handle), ran::NOTHING);
    });
}

#[test]
fn what_waits_at_shutdown_is_told_before_it() {
    let expected = RefCell::new(Vec::new());
    with_sync_host(|host, handle| {
        host.close.set(true);
        ACTION.set(Some(("opened", Action::Resize(900.0, 600.0))));
        tell(handle, editor_event::OPENED, 1, &state(800.0));
        log();
        let exports = __soundor_controller_exports::exports();
        // SAFETY: the handle is destroyed here only: `with_sync_host` is
        // given a null one, which `destroy` ignores.
        unsafe { (exports.destroy)(handle) };
        host.handle.set(std::ptr::null_mut());
        expected.replace(log());
    });
    assert_eq!(
        expected.into_inner(),
        ["geometry [1] #1", "closed [] #1", "shutdown []"]
    );
}

#[test]
fn a_hook_that_waited_and_failed_is_reported_by_run() {
    with_sync_host(|_, handle| {
        ACTION.set(Some(("opened", Action::Resize(900.0, 600.0))));
        tell(handle, editor_event::OPENED, 1, &state(800.0));
        ACTION.set(Some(("geometry", Action::Panic)));
        assert_eq!(run(handle), ran::HOOK_FAILED);
        assert_eq!(run(handle), ran::NOTHING);
    });
}

#[test]
fn malformed_events_are_refused() {
    with_sync_host(|_, handle| {
        let exports = __soundor_controller_exports::exports();
        assert_eq!(tell(handle, 9, 1, &state(800.0)), status::INVALID);
        // SAFETY: a null state is allowed for a close only.
        unsafe {
            assert_eq!(
                (exports.editor)(handle, editor_event::OPENED, 1, std::ptr::null(), SILENT),
                status::INVALID
            );
            assert_eq!(
                (exports.preset_loaded)(handle, b"{".as_ptr(), 1, SILENT),
                status::FAILED
            );
            assert_eq!(
                (exports.audition_changed)(handle, b"{}".as_ptr(), 2, SILENT),
                status::FAILED
            );
            assert_eq!(
                (exports.audition_changed)(std::ptr::null_mut(), b"null".as_ptr(), 4, SILENT),
                status::INVALID
            );
        }
        tell(handle, editor_event::OPENED, 1, &state(800.0));
        assert_eq!(
            tell(handle, editor_event::OPENED, 1, &state(800.0)),
            status::FAILED
        );
        // Neither open nor known: nothing to tell.
        log();
        assert_eq!(
            tell(handle, editor_event::CLOSED, 5, &state(0.0)),
            status::OK
        );
        assert_eq!(
            tell(handle, editor_event::CHANGED, 5, &state(0.0)),
            status::OK
        );
        assert!(log().is_empty());
    });
}

#[test]
fn an_audition_is_told_when_it_starts_changes_and_ends() {
    let controller = controller();
    let warm = PresetRef::factory("warm");
    assert_eq!(
        controller.start_audition(&warm).unwrap_err(),
        "An audition needs an open editor"
    );
    let editor = controller.open_editor(TestEditor::default());
    log();
    let gain = controller.host().parameter("gain");
    controller.start_audition(&warm).unwrap();
    controller.start_audition(&warm).unwrap();
    assert_eq!(log(), ["audition [1]", "plays Some(\"Warm\")"]);
    // The controller's own settings, and writes: neither changes the other.
    controller.task(|ctx| {
        assert_eq!(f64::from(ctx.params.gain.get()), gain);
        ctx.params.gain.set(0.25);
        ctx.presets
            .start_audition(&PresetRef::factory("gone"))
            .unwrap_err();
        assert_eq!(ctx.presets.audition().unwrap().unwrap().preset, Some(warm));
    });
    assert!(log().is_empty());
    // Told once, with the last, after the call.
    let value = controller.task(|ctx| {
        let value = ctx.presets.capture().unwrap();
        ctx.presets.stop_audition().unwrap();
        ctx.presets.start_audition_value(&value, Some("B")).unwrap();
        value
    });
    assert_eq!(log(), ["audition [1]", "plays Some(\"B\")"]);
    let playing = controller.task(|ctx| ctx.presets.audition().unwrap().unwrap());
    assert_eq!((playing.preset, playing.value), (None, value));
    controller.stop_audition();
    controller.stop_audition();
    assert_eq!(log(), ["audition [1]", "plays None"]);

    // What ends it: a load, a value applied, an undo, a restore, a delete,
    // the last editor.
    let warm = PresetRef::factory("warm");
    controller.start_audition(&warm).unwrap();
    log();
    controller.load_preset(&warm).unwrap();
    assert_eq!(log(), ["audition [1]", "plays None", "preset_loaded [1]"]);
    let ends: [&dyn Fn(); 4] = [
        &|| {
            controller.task(|ctx| {
                ctx.presets.apply(&ctx.presets.capture().unwrap()).unwrap();
            })
        },
        &|| {
            controller.task(|ctx| assert!(ctx.history.undo()));
        },
        &|| controller.restored(&RestoreReport::default()),
        &|| controller.close_editor(editor),
    ];
    for end in ends {
        controller.start_audition(&warm).unwrap();
        end();
        assert!(controller.task(|ctx| ctx.presets.audition().unwrap().is_none()));
    }
    let lines = log();
    assert_eq!(
        lines[lines.len() - 3..],
        ["audition [1]", "plays None", "closed [] #1"]
    );

    // A user preset's audition follows it.
    controller.open_editor(TestEditor::default());
    let mine = controller.task(|ctx| ctx.presets.save("Mine", None).unwrap());
    controller.start_audition(&mine).unwrap();
    controller.task(|ctx| {
        ctx.params.gain.set(0.75);
        ctx.presets.overwrite(&mine).unwrap();
        let playing = ctx.presets.audition().unwrap().unwrap();
        assert_eq!(playing.value.parameter_f64("gain"), Some(0.75));
        let other = ctx.presets.rename(&mine, "Other").unwrap();
        assert_eq!(
            ctx.presets.audition().unwrap().unwrap().name.as_deref(),
            Some("Other")
        );
        ctx.presets.delete(&other).unwrap();
        assert!(ctx.presets.audition().unwrap().is_none());
    });
}

#[test]
fn a_preset_loaded_by_its_own_hook_is_told_later() {
    let controller = controller();
    log();
    ACTION.set(Some(("preset_loaded", Action::Load)));
    controller.load_preset(&PresetRef::factory("warm")).unwrap();
    controller.run_until_idle();
    controller.task(|_| ());
    assert_eq!(log(), ["preset_loaded []", "preset_loaded []"]);
}

#[test]
fn a_native_call_reaches_the_editors() {
    let controller = controller();
    controller.open_editor(TestEditor::default());
    controller.open_editor(TestEditor::default());
    assert_eq!(controller.task(PluginController::increment), 2);
    assert_eq!(controller.host().editor_requests().len(), 2);
}

#[test]
fn opening_and_closing_many_times_keeps_nothing() {
    let controller = controller();
    for _ in 0..1000 {
        let id = controller.open_editor(TestEditor::default());
        controller.close_editor(id);
    }
    assert!(controller.editors().is_empty());
    assert_eq!(log().len(), 1 + 2000);
    controller.task(|ctx| {
        let last = ctx.store.local.last.as_ref().unwrap();
        assert_eq!((last.id, last.size.width), (1000, 800.0));
    });
}

const NO_EDITOR: &str = "state.soloBand: editor state keeps its default while no editor is open";

#[test]
fn editor_state_lasts_from_the_first_editor_to_the_last() {
    let controller = controller();
    let solo = |controller: &TestController<PluginController>| {
        controller.task(|ctx| ctx.state.solo_band.get())
    };
    controller.task(|ctx| {
        assert_eq!(
            ctx.state.solo_band.try_set(2).unwrap_err().message(),
            NO_EDITOR
        );
        // Its default is what it has.
        ctx.state.solo_band.try_set(None).unwrap();
        ctx.state.scratch.set(7);
    });
    let a = controller.open_editor(TestEditor::default());
    controller.task(|ctx| ctx.state.solo_band.set(2));
    let b = controller.open_editor(TestEditor::default());
    controller.close_editor(a);
    assert_eq!(solo(&controller), Some(2));
    controller.update_editor(b, |editor| editor.visible = false);
    assert_eq!(solo(&controller), Some(2));
    controller.close_editor(b);
    assert_eq!(solo(&controller), None);
    // Instance state goes on; neither is in History.
    controller.task(|ctx| {
        assert_eq!(ctx.state.scratch.get(), 7);
        assert!(!ctx.history.can_undo());
    });
}

#[test]
fn a_late_task_does_not_reach_a_later_editor_session() {
    let controller = controller();
    let a = controller.open_editor(TestEditor::default());
    let ctx = controller.async_context();
    let write = |ctx: &AsyncTaskContext<PluginController>, band: i32| {
        controller
            .block_on(ctx.schedule(move |ctx| {
                ctx.state.scratch.set(band);
                ctx.state
                    .solo_band
                    .try_set(band)
                    .map_err(|error| error.message().to_owned())
            }))
            .unwrap()
    };
    write(&ctx, 1).unwrap();
    // Another editor joins the session: the task may go on.
    let b = controller.open_editor(TestEditor::default());
    controller.close_editor(a);
    write(&ctx, 2).unwrap();
    controller.close_editor(b);
    let over = "the editor session this task was started in is over";
    assert_eq!(write(&ctx, 3).unwrap_err(), over);
    controller.open_editor(TestEditor::default());
    assert_eq!(write(&ctx.clone(), 4).unwrap_err(), over);
    controller.task(|ctx| {
        assert_eq!(ctx.state.solo_band.get(), None);
        // Only editor state is the session's.
        assert_eq!(ctx.state.scratch.get(), 4);
    });
    write(&controller.async_context(), 5).unwrap();
}

#[test]
fn a_preset_load_resets_what_the_config_says() {
    let controller = controller();
    controller.open_editor(TestEditor::default());
    let change = |ctx: &mut TaskContext<PluginController>| {
        ctx.params.steps.set(3);
        ctx.params.gain.set(0.5);
        ctx.state.delta.set(true);
        ctx.state.solo_band.set(1);
        ctx.state.scratch.set(9);
    };
    for _ in 0..2 {
        controller.task(change);
        controller.load_preset(&PresetRef::factory("warm")).unwrap();
        controller.task(|ctx| {
            assert_eq!(ctx.params.steps.get(), 0);
            assert!(!ctx.state.delta.get());
            assert_eq!(ctx.state.solo_band.get(), None);
            assert_eq!(ctx.state.scratch.get(), 9);
        });
    }
    controller.task(change);
    controller
        .load_preset(&PresetRef::factory("gone"))
        .unwrap_err();
    controller.task(|ctx| assert_eq!(ctx.params.steps.get(), 3));
}
