---
'@soundor/config': minor
'@soundor/core': minor
'@soundor/test-runtime': minor
'soundor': minor
'create-soundor-app': minor
'@soundor/vst3-runtime': minor
'@soundor/web-runtime': minor
'@soundor/engine': minor
---

What a saved document depends on is declared in `schema`: `version` (an integer, 1 when omitted), `types` (the structs and enums the state uses), `parameterGroups`, `parameters` and `state`. `native.types` keeps the types only native methods, events and streams use. The two share one namespace: native methods may use schema types, while the state and the schema's types may only use `schema.types`. Each mistake is reported where it is, with where the type goes. The resolved config runtimes receive keeps its shape, with `schemaVersion` and every type in `native.types`.

Every saved document carries the schema version it was written with (`"schema"`; a document without it is version 1). One of an older version is first rewritten by the plugin's Rust `migrate` function, named as `soundor::export!`'s third argument and editing a `soundor::Document`, in the VST3 runtime natively and in the Web runtime from the plugin's WebAssembly. One of a newer version, saved by a later release, loads as far as it can and is saved as it was until the first edit. The restore report adds `savedVersion`, `currentVersion`, `newer`, `migrated`, `migrationError` and `preserved`. A new docs page, Schema versions and migration, says when to bump the version and how to test a migration.

Breaking: top-level `parameters`, `parameterGroups` and `state`, and state types declared in `native.types`, are config errors naming their place in `schema`. Move them into `schema` (and the state's types into `schema.types`). The controller ABI 3 adds `soundor_controller_migrate`: rebuild `lib/` with `soundor build`.
