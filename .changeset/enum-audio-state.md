---
'@soundor/core': minor
'soundor': minor
'@soundor/vst3-runtime': minor
'@soundor/web-runtime': minor
---

The audio processor can read enum state. A state field whose type is an enum, or an array of one with a `maxLength`, may be declared `audio: true`, and `ctx.state` has it as the enum in `soundor::types` that the controller already uses:

```ts
types: { FftSize: { enum: ['fft2048', 'fft4096', 'fft8192'] } },
state: { fftSize: { type: 'FftSize', default: 'fft4096', audio: true } },
```

```rust
let size = match ctx.state.fft_size {
    FftSize::Fft2048 => 2048,
    FftSize::Fft4096 => 4096,
    FftSize::Fft8192 => 8192,
};
```

Saved projects and presets are unchanged: they keep the value's name. Nullable enums, structs and strings still cannot be audio state.
