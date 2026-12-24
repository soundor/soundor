//! The E2E plugin's Rust: a processor whose output a test can predict
//! exactly, and a controller with one of each kind of native method.

use soundor::choices::Mode;
use soundor::prelude::*;
use soundor::types::Pad;

fn pad(pad: Pad) -> f32 {
    match pad {
        Pad::None => 1.0,
        Pad::Half => 0.5,
        Pad::Tenth => 0.1,
    }
}

/// How many samples of each block the `scope` stream carries.
pub const SCOPE: usize = 64;

/// output = input × gain × level × trim × the pads, inverted in `invert` mode, untouched
/// when bypassed; with `delta`, what that takes away from the input. Publishes the block's peak (`peak`) and its first samples of
/// the left channel (`scope`). With `watch`, it plays what it sees of the editors
/// instead, which only a test wants: no output may depend on them. Memoryless, so any block size plays the same.
#[derive(Default)]
pub struct PluginProcessor;

impl Processor for PluginProcessor {
    fn prepare(&mut self, _ctx: &PrepareContext) {}

    fn process(&mut self, ctx: &mut ProcessContext) {
        let mut factor = ctx.params.gain * ctx.state.level * ctx.params.trim;
        factor *= pad(ctx.state.pad);
        for &each in ctx.state.pads.iter() {
            factor *= pad(each);
        }
        if ctx.params.mode == Mode::Invert {
            factor = -factor;
        }
        if ctx.state.delta {
            factor = 1.0 - factor;
        }
        let bypass = ctx.params.bypass;
        let watched = ctx.params.watch.then(|| {
            0.25 * f32::from(u8::from(ctx.editors.open()) + 2 * u8::from(ctx.editors.visible()))
        });
        let mut peak = 0.0f32;
        for channel in ctx.audio.channels() {
            for sample in channel {
                if let Some(level) = watched {
                    *sample = level;
                } else if !bypass {
                    *sample *= factor;
                }
                peak = peak.max(sample.abs());
            }
        }
        ctx.streams.peak.publish(peak);
        let mut written = 0;
        if let Some(left) = ctx.audio.channels().next() {
            let scope = ctx.streams.scope.buffer_mut();
            written = left.len().min(SCOPE).min(scope.len());
            scope[..written].copy_from_slice(&left[..written]);
        }
        ctx.streams.scope.commit(written);
    }
}

/// What the controller keeps between calls: how often countLater ran, and
/// the lifecycle's hooks as they ran.
#[derive(Default)]
pub struct LocalStore {
    count: i32,
    hooks: Vec<String>,
}

pub struct PluginController;

impl Controller for PluginController {
    type Local = LocalStore;
    type Shared = ();

    fn initialized(ctx: &mut TaskContext<Self>) {
        ctx.store.local.hooks.push("initialized".into());
    }

    fn restored(ctx: &mut TaskContext<Self>, _: &RestoreReport) {
        ctx.store.local.hooks.push("restored".into());
    }

    fn preset_loaded(ctx: &mut TaskContext<Self>, preset: &PresetRef) {
        ctx.store.local.hooks.push(format!("loaded {}", preset.id));
    }

    fn audition_changed(ctx: &mut TaskContext<Self>, audition: Option<&Audition>) {
        let name = audition.and_then(|audition| audition.name.as_deref());
        let line = format!("plays {}", name.unwrap_or("its own"));
        ctx.store.local.hooks.push(line);
    }

    fn editor_opened(ctx: &mut TaskContext<Self>, editor: &Editor) {
        let line = format!("opened {} of {}", editor.id, ctx.editor_count());
        ctx.store.local.hooks.push(line);
    }

    fn editor_closed(ctx: &mut TaskContext<Self>, editor: &Editor) {
        let line = format!("closed {}, {} open", editor.id, ctx.editor_count());
        ctx.store.local.hooks.push(line);
        // Its state is over before this hook runs.
        assert!(ctx.editor_count() > 0 || !ctx.state.delta.get());
    }

    fn editor_geometry_changed(ctx: &mut TaskContext<Self>, editor: &Editor) {
        let (size, view) = (editor.size, editor.view_size);
        ctx.store.local.hooks.push(format!(
            "size {}x{} view {}x{}",
            size.width, size.height, view.width, view.height
        ));
    }
}

impl NativeMethods for PluginController {
    /// The text backwards, by characters: strings cross both ways intact.
    fn reverse(_ctx: &mut TaskContext<Self>, text: String) -> String {
        text.chars().rev().collect()
    }

    /// The lifecycle's hooks so far (not the focus's and the visibility's,
    /// which are the desktop's to decide).
    fn hooks(ctx: &mut TaskContext<Self>) -> String {
        ctx.store.local.hooks.join("; ")
    }

    /// Asks every open editor for a size.
    fn ask_size(ctx: &mut TaskContext<Self>, width: f32, height: f32) -> String {
        let answers = ctx
            .editors()
            .iter()
            .map(|editor| match editor.request_size(width, height) {
                Ok(()) => "asked".to_owned(),
                Err(error) => error.to_string(),
            })
            .collect::<Vec<_>>();
        answers.join("; ")
    }

    /// Counts on the control thread, from an async task, and tells the UI
    /// with the `counted` event before the promise settles.
    async fn count_later(ctx: AsyncTaskContext<Self>) -> Result<i32, Error> {
        let count = ctx
            .schedule(|ctx| {
                ctx.store.local.count += 1;
                let count = ctx.store.local.count;
                ctx.events.counted(events::CountedEvent { count });
                count
            })
            .await?;
        Ok(count)
    }
}

/// Schema 2 renamed `volume` to `gain`. A document with `broken` cannot be
/// migrated.
fn migrate(from: u32, doc: &mut Document) {
    assert!(doc.parameter("broken").is_none(), "a broken document");
    if from < 2 {
        doc.rename_parameter("volume", "gain");
    }
}

soundor::export!(PluginProcessor, PluginController, migrate);
