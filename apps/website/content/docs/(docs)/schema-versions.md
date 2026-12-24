---
title: 'Schema versions and migration'
description: 'Change a released plugin without breaking the projects and presets earlier releases saved: what loads on its own, when to bump schema.version, and how to write migrate.'
---

A host saves a plugin's parameters and persistent state in its projects and
presets. Those documents outlive the release that wrote them: a project saved
with 1.0 is opened with 1.3 years later. The config's `schema` is everything
such a document depends on:

```ts
schema: {
  version: 2,
  types: { Band: { struct: { gain: 'float32', q: 'float32' } } },
  parameters: { … },
  state: { … },
},
```

Change anything inside `schema`, and think about the documents earlier
releases saved. Native methods, events and streams are never saved, so they
stay outside it and never need a version.

## What loads on its own

Every runtime restores a document that no longer fits the declarations
[field by field](/docs/api/state#snapshot-compatibility). For many changes that
is all a plugin needs:

| You change                                      | An earlier release's document                                     |
| ----------------------------------------------- | ----------------------------------------------------------------- |
| Add a parameter, a state field, a struct member | loads; the new value takes its default (a member: its zero value) |
| Remove one                                      | loads; the old value is ignored                                   |
| Narrow a range, change a step                   | loads; the value is clamped or snapped                            |
| Remove a choice option or an enum value         | loads; that value becomes the default                             |
| Change a field's type                           | loads; the value becomes the default                              |
| Make state `'instance'` or `'editor'`           | loads; the saved value is ignored                                 |
| Make such state `'persistent'` again            | loads; it takes its default                                       |
| Change `preset` to `false` or `'reset'`         | a project loads as before; a preset file's value is ignored       |
| Change `preset` to `true`                       | a project loads as before; a preset without it sets the default   |

Each restore reports what it [replaced and ignored](/docs/api/state#restore-reports),
so the plugin can tell the user. None of this needs a version bump.
[Compatibility after release](/docs/compatibility) lists every kind of
change, and what it does to automation as well.

## When to bump the version

When a change has to keep an old document _meaning the same_, the defaults are
not enough:

- **A rename.** Restore sees an unknown key and a missing one: the value is
  lost. A migration moves it.
- **A move**, from parameters to state or back: twenty-four `bandNSolo`
  parameters becoming one `soloBand` field.
- **A split or a new meaning**: a gain stored in dB becoming a linear factor.

Bump `schema.version` (an integer, 1 when omitted), and write `migrate`.
Every document is stamped with the version it was written with; one without a
stamp is version 1, so every document saved before versions existed already
has one.

## `migrate`

The plugin's Rust crate rewrites an older document before it is restored. Name
the function as `export!`'s third argument:

```rust
// lib/src/lib.rs
mod migrate;
soundor::export!(PluginProcessor, PluginController, migrate::migrate);
```

```rust
// lib/src/migrate.rs
use soundor::Document;

const BANDS: usize = 24;

pub fn migrate(from: u32, doc: &mut Document) {
    if from < 2 {
        // 24 solo parameters became one state field.
        let soloed = (1..=BANDS).find(|slot| doc.parameter_bool(&format!("band{slot}Solo")) == Some(true));
        doc.set_state("soloBand", soloed.map_or(0u8, |slot| slot as u8));
        for slot in 1..=BANDS {
            doc.remove_parameter(&format!("band{slot}Solo"));
        }
    }
    if from < 3 {
        doc.rename_state("compare", "compareOther");
    }
}
```

- **It runs only for older documents**, with the version the document was
  written with, before every restore of a saved document: a project the host
  loads, a host preset. Write each step as `if from < N`, so a document of any
  older version takes every step after it.
- **`Document` edits JSON**, as the runtimes save it: `parameter`,
  `parameter_f64`, `parameter_bool`, `parameter_str`, `set_parameter`,
  `remove_parameter` and `rename_parameter`; `state`, `state_value::<T>()`,
  `state_mut`, `set_state`, `remove_state`, `rename_state` and
  `remove_state_member` (`"bands[].solo"`). It checks nothing against the
  schema: restore checks what `migrate` leaves, as it checks any document.
- **It is the same everywhere.** The VST3 runtime calls it natively, the Web
  runtime from the plugin's WebAssembly, so a document migrates the same way
  in every runtime.
- **A failure is reported, not fatal.** A panic, or a document that is not an
  object, leaves the document as it was, which is then restored as far as it
  fits; the report's `migrationError` says why.
- **Without `migrate`**, an older document goes straight to restore.

The report says what happened: `savedVersion`, `currentVersion`, `migrated`.
The [Rust controller](/docs/rust-controller)'s `restored` receives it after the
values are in place.

## Presets inside a project

State of type [`preset`](/docs/api/state#presets-as-state) (an A/B side, slots,
saved versions) holds preset documents inside the project, each stamped with
the schema version it was written with. A restore migrates them after the
project, one at a time, with the same `migrate`:

1. `migrate` gets the project, from the project's version.
2. It then gets each older preset the project now holds, as a document of its
   own, from that preset's version.
3. Everything is restored field by field.

**So a `migrate` step on a project must leave the presets inside it alone.** A
step written for a parameter runs once on the project and once on each preset;
one that also reached into `compareOther` would change it twice. A step
that renames a parameter needs nothing more for them:

```rust
if from < 2 {
    doc.rename_parameter("volume", "gain"); // the project's, then each preset's
}
```

Renaming, moving or removing the field that _holds_ presets is the project's
own step: `doc.rename_state("compare", "compareOther")` takes the presets
along, unchanged.

To turn state an earlier release kept its own way into a preset, make one with
`Document::preset(schema)`, where `schema` is the version whose names the code
uses, the one this step moves to:

```rust
use soundor::{Document, json::Json};

if from < 4 {
    // Version 3 kept the other side of A/B as a struct of parameters.
    if let Some(Json::Object(old)) = doc.remove_state("compareOther") {
        let mut preset = Document::preset(4);
        for (id, value) in old {
            preset.set_parameter(&id, value);
        }
        doc.set_state("compareOther", preset);
    }
}
```

What the preset is not given takes its default. Write `4` there, never "the
current version": when version 5 comes, the presets this step makes are then
migrated from 4 as the others are.

**A preset that fails** to migrate is read as it was saved, as far as it fits.
The others, and the project, are not affected. The report has its path in
`replaced`, with the reason `'not migrated'`; `migrated` and `migrationError`
are about the project alone.

## Testing

A saved project cannot be written again by an old release later: keep a
document each release saved as a fixture, and test that the current build
restores it to what you expect.

Test the migration in Rust, where it runs:

```rust
#[test]
fn migrates_a_1_0_project() {
    let mut doc = soundor::Document::from_json(include_str!("../../tests/fixtures/state-1.0.json")).unwrap();
    migrate::migrate(1, &mut doc);
    assert_eq!(doc.state_value::<u8>("soloBand"), Some(3));
    assert_eq!(doc.parameter("band3Solo"), None);
}
```

Test what the UI makes of a restore with Testing Library's
[`testState.restore(document)`](/docs/testing/test-state). It restores a
document as the runtimes do, without running Rust: pass it a document that is
already migrated, or one of the current version.

## A newer release's document

A project saved by 1.3 may be opened with 1.2: its document's version is newer
than the plugin's. It loads as far as this release can (`newer: true` in the
report), and the plugin can tell the user. Until the first edit, saving
returns the document exactly as it was loaded (`preserved: true`), so opening
a project in an older release and saving it without changes keeps what the
newer one wrote.

Releases built before schema versions refuse a document they cannot read
whole. A plugin that must stay readable by them can keep writing a removed
struct member for a while, with a fixed value.

## Automation

Hosts store automation by the parameter's identity and its normalized value.
Renaming or removing a parameter orphans its automation whatever `migrate`
does, and changing its range, its mapping or its choice options moves what
recorded automation plays: see
[Compatibility after release](/docs/compatibility#saved-state-can-be-repaired-automation-cannot).
