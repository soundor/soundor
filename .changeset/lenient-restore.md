---
'@soundor/core': minor
'@soundor/react': minor
'@soundor/test-runtime': minor
'@soundor/testing-library': minor
'soundor': minor
'@soundor/vst3-runtime': minor
'@soundor/web-runtime': minor
'@soundor/engine': minor
---

A saved project that no longer fits the plugin's declarations loads as far as it can instead of being rejected whole. Unknown parameters, state fields and struct members are ignored; a missing parameter or field takes its default and a missing struct member its type's zero value; numbers out of range are clamped, parameters off their step grid snapped, fractions for integer types rounded, arrays longer than their `maxLength` truncated; an unknown choice or enum value, or a value of the wrong type, takes the default. Unknown snapshot envelope keys are ignored. Only a document that is not a Soundor snapshot is still rejected. The VST3 adapter and `@soundor/core` (the Web runtime and the test runtime) follow the same rules, checked against one corpus.

Each restore reports what it replaced and ignored: `state.onRestored` listeners receive the report, `state.lastRestore()` returns the last one, React's `useLastRestore(state)` re-renders with it, and a Rust controller receives it in the new `Controller::restored(ctx, report)` (a default method that does nothing), also when it is created after the restore. Testing Library's `testState.restore(document)` restores a saved document in a test and returns the report; `TestController::restored` runs the hook in Rust tests.

Breaking: the Rust controller ABI is version 3 (the `soundor_controller_restored` export). Rebuild a plugin's `lib/` with `soundor build`; a runtime refuses a controller built for version 2. `lastRestore` is now a reserved state field name.
