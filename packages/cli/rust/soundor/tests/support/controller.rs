//! A real controller of the SDK fixture contract, shared by ABI tests.
use soundor::prelude::*;
use soundor::types::{Analysis, Curve};

#[derive(Default)]
pub struct LocalStore {
    pub counter: i32,
    pub midi: Vec<MidiEvent>,
    pub midi_resets: usize,
    pub midi_thread: Option<std::thread::ThreadId>,
    /// The lifecycle's hooks, as `describe` with the id 0 tells them.
    pub hooks: Vec<String>,
}
pub struct PluginController;
impl Controller for PluginController {
    const MIDI_INPUT: bool = true;
    fn midi(ctx: &mut TaskContext<Self>, batch: soundor::midi::MidiBatch) {
        ctx.store.local.midi_thread = Some(std::thread::current().id());
        if batch.reset {
            ctx.store.local.midi.clear();
            ctx.store.local.midi_resets += 1;
        }
        ctx.store.local.midi.extend(batch.events);
    }
    // Keeps what a restore ignored in `tags`, where tests can read it.
    fn restored(ctx: &mut TaskContext<Self>, report: &soundor::RestoreReport) {
        ctx.state
            .tags
            .set(report.ignored.iter().take(4).cloned().collect::<Vec<_>>());
    }
    fn initialized(ctx: &mut TaskContext<Self>) {
        ctx.store.local.hooks.push("initialized".into());
    }
    fn preset_loaded(ctx: &mut TaskContext<Self>, preset: &PresetRef) {
        ctx.store.local.hooks.push(format!("preset {}", preset.id));
    }
    fn audition_changed(ctx: &mut TaskContext<Self>, audition: Option<&Audition>) {
        let name = audition.and_then(|audition| audition.name.as_deref());
        ctx.store
            .local
            .hooks
            .push(format!("audition {}", name.unwrap_or("none")));
    }
    // An editor 300 wide when it opens asks for another size.
    fn editor_opened(ctx: &mut TaskContext<Self>, editor: &Editor) {
        let mut line = format!("opened {} of {}", editor.id, ctx.editor_count());
        if editor.size.width == 300.0 {
            line += &format!(" {:?}", editor.request_size(900, 600));
        }
        ctx.store.local.hooks.push(line);
    }
    fn editor_closed(ctx: &mut TaskContext<Self>, editor: &Editor) {
        let (count, request) = (ctx.editor_count(), editor.request_size(900, 600));
        ctx.store.local.hooks.push(format!(
            "closed {} of {count} {} {request:?}",
            editor.id, editor.size.width
        ));
    }
    fn editor_visibility_changed(ctx: &mut TaskContext<Self>, editor: &Editor) {
        ctx.store
            .local
            .hooks
            .push(format!("visible {} {}", editor.id, editor.visible));
    }
    fn editor_focus_changed(ctx: &mut TaskContext<Self>, editor: &Editor) {
        ctx.store
            .local
            .hooks
            .push(format!("focused {} {}", editor.id, editor.focused));
    }
    fn editor_geometry_changed(ctx: &mut TaskContext<Self>, editor: &Editor) {
        ctx.store.local.hooks.push(format!(
            "geometry {} {}x{} view {}x{}@{}",
            editor.id,
            editor.size.width,
            editor.size.height,
            editor.view_size.width,
            editor.view_size.height,
            editor.view_size.scale
        ));
    }
    // Where the host can still read it.
    fn shutdown(ctx: &mut TaskContext<Self>) {
        ctx.state
            .tags
            .set(vec!["shutdown".to_owned(), ctx.editor_count().to_string()]);
    }
    type Local = LocalStore;
    type Shared = std::sync::atomic::AtomicU32;
}
impl NativeMethods for PluginController {
    fn analyze(ctx: &mut TaskContext<Self>, samples: Vec<f32>) -> Analysis {
        ctx.events
            .analysis_ready(soundor::events::AnalysisReadyEvent {
                label: Some("analysis".into()),
                curve: Curve::EaseIn,
                samples: samples.clone(),
            });
        ctx.events.ready();
        Analysis {
            peak: samples.iter().fold(0.0f32, |a, b| a.max(b.abs())),
            points: Vec::new(),
            label: None,
        }
    }
    fn describe(ctx: &mut TaskContext<Self>, gain: f32, id: u64, tags: Vec<String>) -> String {
        if id == 0 {
            return std::mem::take(&mut ctx.store.local.hooks).join("; ");
        }
        // Compare: the settings and the other side change places.
        if tags == ["compare"] {
            let current = ctx.presets.capture().unwrap();
            match ctx.state.compare_other.get() {
                Some(other) => ctx.presets.apply_recorded(&other, "Switch").unwrap(),
                None => assert_eq!(current, ctx.presets.capture().unwrap()),
            }
            ctx.state.compare_other.set(Some(current.clone()));
            return current.name().unwrap_or("none").to_owned();
        }
        ctx.params.gain.set(gain);
        ctx.state.tags.set(tags.clone());
        format!("{id}: {} [{}]", ctx.params.gain.get(), tags.join(","))
    }
    async fn fail(_: AsyncTaskContext<Self>, message: String) -> Result<(), Error> {
        Err(Error::new(message))
    }
    fn increment(ctx: &mut TaskContext<Self>) -> i32 {
        ctx.store.local.counter += 1;
        ctx.store.local.counter
    }
    async fn increment_later(ctx: AsyncTaskContext<Self>) -> Result<i32, Error> {
        ctx.store
            .shared
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        Ok(ctx.schedule(Self::increment).await?)
    }
    async fn load_table(ctx: AsyncTaskContext<Self>, length: u32) -> Result<Vec<f32>, Error> {
        if length == u32::MAX {
            std::future::pending::<()>().await;
        }
        let values: Vec<_> = (0..length).map(|i| i as f32).collect();
        ctx.processor.resources().wavetable.publish(values.clone());
        ctx.schedule(move |ctx| {
            ctx.state
                .selected_preset
                .set(Some(format!("table {length}")))
        })
        .await?;
        Ok(values)
    }
    fn pick(_: &mut TaskContext<Self>, curve: Option<Curve>) -> Curve {
        curve.unwrap_or(Curve::EaseIn)
    }
    fn reset(ctx: &mut TaskContext<Self>) {
        if ctx.history.can_undo() {
            assert!(ctx.history.undo());
            assert!(ctx.history.can_redo());
            assert!(ctx.history.redo());
        }
        assert_eq!(ctx.presets.list().unwrap().len(), 1);
        ctx.presets
            .load(&soundor::PresetRef::factory("warm"))
            .unwrap();
        ctx.store.local.counter = 0;
        ctx.params.gain.set(0.5);
        ctx.state.selected_preset.set(Some("Default".into()));
    }
}
