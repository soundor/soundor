use std::sync::atomic::{AtomicU64, Ordering};

use crate::audio::Audio;
use crate::layout::Layout;
use crate::plugin::{
    LAYOUTS, Parameters, Publish, ResourcePublishers, Resources, StateSnapshot, Streams,
};
use crate::transport::Transport;

/// The audio layout the host negotiated, among those soundor.config
/// supports: how many channels each bus has.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ActiveLayout<'a> {
    pub(crate) inputs: &'a [usize],
    pub(crate) outputs: &'a [usize],
}

impl<'a> ActiveLayout<'a> {
    /// Channels of each input bus, in the config's order (0 when disabled).
    pub fn inputs(&self) -> &'a [usize] {
        self.inputs
    }

    /// Channels of each output bus, in the config's order.
    pub fn outputs(&self) -> &'a [usize] {
        self.outputs
    }

    /// Channels of the main input bus.
    pub fn main_input_channels(&self) -> usize {
        self.inputs.first().copied().unwrap_or(0)
    }

    /// Channels of the main output bus.
    pub fn main_output_channels(&self) -> usize {
        self.outputs.first().copied().unwrap_or(0)
    }

    /// The config's layout (`audio.layouts`) this one is, by name: the first
    /// that accepts it. `None` when the config declares no `audio`.
    pub fn name(&self) -> Option<&'static str> {
        self.config().map(|layout| layout.name)
    }

    /// The config's layout this one is, the first that accepts it.
    pub fn config(&self) -> Option<&'static Layout> {
        LAYOUTS
            .iter()
            .find(|layout| layout.accepts(self.inputs, self.outputs))
    }
}

/// Whether anyone can see what the processing publishes: the plugin
/// instance's editors, all of them together.
///
/// It is for work only a display needs, such as an analyzer's FFT or a
/// scope's points. The output must not depend on it: an offline render may
/// have no editor, and has to sound the same.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct EditorPresence {
    flags: u32,
}

impl EditorPresence {
    /// `SOUNDOR_EDITORS_OPEN`.
    const OPEN: u32 = 1;
    /// `SOUNDOR_EDITORS_VISIBLE`.
    const VISIBLE: u32 = 2;

    pub(crate) const HIDDEN: Self = Self { flags: Self::OPEN };
    pub(crate) const SHOWN: Self = Self {
        flags: Self::OPEN | Self::VISIBLE,
    };

    /// As a runtime passes it: bits this version does not know are ignored.
    pub(crate) fn from_flags(flags: u32) -> Self {
        Self { flags }
    }

    /// Whether at least one editor is open, visible or not.
    pub fn open(&self) -> bool {
        self.flags & Self::OPEN != 0
    }

    /// Whether at least one open editor is visible. Where the runtime cannot
    /// tell, an open editor counts as visible.
    pub fn visible(&self) -> bool {
        self.open() && self.flags & Self::VISIBLE != 0
    }
}

/// What [`prepare`](crate::Processor::prepare) is given.
#[non_exhaustive]
pub struct PrepareContext<'a> {
    /// The sample rate, in hertz.
    pub sample_rate: f64,
    /// The most frames a block will hold until the next `prepare`.
    pub max_frames: usize,
    /// The bus arrangement every block will have until the next `prepare`.
    pub layout: ActiveLayout<'a>,
    /// The parameters' current values.
    pub params: &'a Parameters,
    /// The state the processing reads (`audio: true`), as it is
    /// now.
    pub state: &'a StateSnapshot,
    /// The config's audio resources, to publish: prepare a wavetable or an
    /// impulse response here, outside the audio thread, and `process` reads
    /// it from the next block (`ctx.resources.wavetable.publish(table)`).
    pub resources: ResourcePublishers<'a>,
    pub(crate) tail_seconds: &'a AtomicU64,
}

impl PrepareContext<'_> {
    /// Reports the initial tail duration for a dynamically configured VST3
    /// plugin. See [`ProcessContext::report_tail_seconds`].
    pub fn report_tail_seconds(&self, seconds: f64) {
        report_tail_seconds(self.tail_seconds, seconds);
    }
}

/// What [`process`](crate::Processor::process) is given for one block.
///
/// Its fields are borrowed apart, so a processor can read `ctx.params` while
/// it writes `ctx.audio`.
#[non_exhaustive]
pub struct ProcessContext<'a> {
    /// The parameters' values for this block, typed as soundor.config
    /// declares them. Automation reaches the processing once a block.
    pub params: &'a Parameters,
    /// The state the processing reads (`audio: true`), typed as
    /// soundor.config declares it. The block sees one snapshot from start to
    /// end, every field as of the same state change: a change reaches the
    /// processing at the next block, and changes in between are coalesced.
    pub state: &'a StateSnapshot,
    /// The block's audio.
    pub audio: Audio<'a>,
    /// Sample-timed MIDI input, explicit host output and observer publication.
    pub midi: crate::midi::Midi<'a>,
    /// The host's transport at the start of the block.
    pub transport: &'a Transport,
    /// Sets the config's read-only parameters (meters) the processing owns.
    pub publish: Publish<'a>,
    /// The config's native streams, to publish to editors.
    pub streams: Streams<'a>,
    /// The config's audio resources, as published before this block: each
    /// the same throughout the block (`ctx.resources.wavetable.get()`).
    pub resources: Resources<'a>,
    /// Whether an editor is open, and visible: the same throughout the block,
    /// a change reaches the processing at the next one. Only for work a
    /// display needs; see [`EditorPresence`].
    pub editors: EditorPresence,
    /// The sample rate, in hertz, as prepared.
    pub sample_rate: f64,
    pub(crate) tail_seconds: &'a AtomicU64,
}

impl ProcessContext<'_> {
    /// Reports how long this processor can produce audio after its input
    /// goes silent. Call when the tail changes. The VST3 runtime uses the
    /// latest value for `audio.tail: { mode: 'dynamic' }`.
    ///
    /// Finite, nonnegative seconds are accepted. Invalid values leave the
    /// previous report in effect. Zero clears the tail. Reporting requires
    /// no allocation or lock.
    pub fn report_tail_seconds(&self, seconds: f64) {
        report_tail_seconds(self.tail_seconds, seconds);
    }
}

fn report_tail_seconds(tail_seconds: &AtomicU64, seconds: f64) {
    if seconds.is_finite() && seconds >= 0.0 {
        tail_seconds.store(seconds.to_bits(), Ordering::Relaxed);
    }
}
