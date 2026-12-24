//! `ctx.editors`: what the processing knows of the instance's editors,
//! through each way a block reaches it.

use soundor::prelude::*;
use soundor::testing::{CountingAllocator, NativeProcessor, TestProcessor};
use soundor::wasm::{Status as WasmStatus, WasmHandle};

#[global_allocator]
static ALLOCATOR: CountingAllocator = CountingAllocator;

/// Says on `level` what it sees: 0 nothing, 1 open, 3 open and visible; and
/// each sample of the main output is that, so that a chunk that saw something
/// else shows.
#[derive(Default)]
struct Watcher;

impl Processor for Watcher {
    fn prepare(&mut self, _: &PrepareContext) {}

    fn process(&mut self, ctx: &mut ProcessContext) {
        let seen = f32::from(u8::from(ctx.editors.open()) + 2 * u8::from(ctx.editors.visible()));
        for channel in ctx.audio.channels() {
            channel.fill(seen);
        }
        ctx.streams.level.publish(seen);
    }
}

#[path = "support/controller.rs"]
mod controller;
use controller::PluginController;
soundor::export!(Watcher, PluginController);

#[test]
fn a_test_opens_hides_and_closes_an_editor() {
    let mut processor = TestProcessor::<Watcher>::new().block_size(16).build();
    // Several blocks, all alike.
    let expect = |processor: &mut TestProcessor<Watcher>, seen: f32| {
        assert_eq!(processor.process(&[vec![0.5; 40]])[0], [seen; 40]);
    };
    // No editor to start with, as in an offline render.
    expect(&mut processor, 0.0);
    processor.open_editor();
    expect(&mut processor, 3.0);
    processor.hide_editor();
    expect(&mut processor, 1.0);
    // Shown again, and kept when prepared again.
    processor.open_editor();
    processor.prepare(44_100.0, 32);
    expect(&mut processor, 3.0);
    processor.close_editor();
    expect(&mut processor, 0.0);
    assert_eq!(processor.allocations(), 0);
}

#[test]
#[should_panic(expected = "no editor is open to hide")]
fn a_test_cannot_hide_an_editor_that_is_not_open() {
    TestProcessor::<Watcher>::new().build().hide_editor();
}

#[test]
fn the_c_abi_passes_the_editors_with_each_block() {
    let mut processor = NativeProcessor::new(__soundor_exports::exports());
    // More frames than prepared for: every part of the block sees the same.
    assert_eq!(processor.prepare(48_000.0, 16, &[1, 0], &[1]), 0);
    // Visible without open is nothing, and a bit of a later version is
    // ignored.
    for (flags, seen) in [
        (0, 0.0),
        (1, 1.0),
        (3, 3.0),
        (2, 0.0),
        (0x81, 1.0),
        (0, 0.0),
    ] {
        processor.editors = flags;
        let mut channels = vec![vec![0.5f32; 40]];
        assert_eq!(processor.process_in_place(&mut channels, &[]), 0);
        assert_eq!(channels[0], [seen; 40], "flags {flags}");
    }
    assert_eq!(processor.allocations(), 0);
}

#[test]
fn the_wasm_glue_keeps_the_editors_until_told_again() {
    let mut handle = WasmHandle::<Watcher>::new();
    assert_eq!(handle.prepare(48_000.0, 16), WasmStatus::Ok);
    let mut seen = |flags: Option<u32>| {
        if let Some(flags) = flags {
            handle.editors(flags);
        }
        assert_eq!(handle.process(8), WasmStatus::Ok);
        handle.stream_value(1)
    };
    assert_eq!(seen(None), 0.0);
    assert_eq!(seen(Some(3)), 3.0);
    assert_eq!(seen(None), 3.0);
    assert_eq!(seen(Some(1)), 1.0);
    assert_eq!(seen(Some(0)), 0.0);
}
