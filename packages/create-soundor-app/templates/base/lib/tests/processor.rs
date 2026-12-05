//! The processor, tested in plain Rust: `cargo test --manifest-path lib/Cargo.toml`.

use plugin::PluginProcessor;
use soundor::testing::TestProcessor;

#[test]
fn leaves_the_signal_unchanged_at_0_db() {
    let mut processor = TestProcessor::<PluginProcessor>::new()
        .parameter("gain", 0.0)
        .build();
    let output = processor.process(&[vec![1.0, 0.5, -1.0]]);
    assert_eq!(output[0], [1.0, 0.5, -1.0]);
}

#[test]
fn applies_the_gain_in_decibels() {
    let mut processor = TestProcessor::<PluginProcessor>::new()
        .sample_rate(48_000.0)
        .block_size(256)
        .parameter("gain", -20.0)
        .build();
    let output = processor.process(&[vec![1.0, 0.5, -1.0]]);
    // -20 dB is a tenth of the amplitude.
    for (sample, expected) in output[0].iter().zip([0.1, 0.05, -0.1]) {
        assert!((sample - expected).abs() < 1e-6, "{sample} != {expected}");
    }
}
