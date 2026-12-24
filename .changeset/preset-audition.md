---
'@soundor/core': minor
'@soundor/environment': minor
'soundor': minor
'@soundor/react': minor
'@soundor/vitest': minor
'@soundor/devtools-protocol': minor
'@soundor/devtools-client': minor
'@soundor/devtools-server': minor
'@soundor/engine': minor
'@soundor/vst3-runtime': minor
'@soundor/web-runtime': minor
---

Audition a preset: the user hears it, and the plugin's settings stay as they are.

```ts
presets.audition.start({ source: 'factory', id: 'warm' });
presets.audition.start(state.compareOther.get()!, { name: 'B' }); // or a `preset` value
presets.audition.stop();
```

The processor gets the preset's parameters and state in `ctx.params` and `ctx.state`, with no code of its own. The controls, the host, automation, saved projects, History, the selection and `modified` keep the plugin's settings. An audition ends with `stop()`, a load, an edit of a value it replaces, a restored project, or when the editor that started it closes. Offline renders ignore it.

In React, `useAudition(presets)` returns what plays. The Rust controller has the same in `ctx.presets` (`start_audition()`, `start_audition_value()`, `stop_audition()`, `audition()`), and a hook, `audition_changed`, to load what the processor cannot get from its state, such as a file. DevTools shows an active audition.
