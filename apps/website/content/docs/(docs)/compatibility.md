---
title: 'Compatibility after release'
description: 'What hosts, projects and preset files remember about a released plugin, and which changes keep them working: saved state and automation, change by change, and how to retire a parameter, a field or an option.'
---

Once a plugin is released, its users' work depends on it: projects that hold
its state and automation, presets they saved, controllers they mapped. A
project saved with 1.0 is opened with 1.3 years later. This page says what
each of those remembers, and what every kind of change does to it.

## What is remembered, and by what

| What                                                                                   | Knows the plugin by                                  | Holds                                                                                                                         |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **The host's plugin list**, and each project's instances                               | its class ids, a hash of `plugin.id`                 | nothing else: a different `plugin.id` is another plugin                                                                       |
| **Saved state**: a project, a host preset (`.vstpreset`), the Web runtime's saved data | the parameter ids and state field names              | each parameter's plain value (a choice's option `value`), each state field's value in its declared shape, the selected preset |
| **Automation** and host mappings (a MIDI learn, a control surface)                     | each parameter's VST3 id, a hash of its id           | normalized values from 0 to 1, which depend on the range, the mapping and the number of choice options                        |
| **User preset files**                                                                  | the plugin's vendor, name, extension and `plugin.id` | what presets carry, as saved state holds it                                                                                   |
| **The selected preset**, in saved state                                                | its source and id (`factory`, `warm`), and its name  |                                                                                                                               |

Saved state and automation depend on different things, so one change can keep
one working and break the other. Saved state stores plain values by id: it
does not care about a range's width or the order of a choice's options.
Automation stores positions from 0 to 1: it does not see ids, only VST3 ids,
and a value's position moves whenever the range, the mapping or the number of
options changes.

A host preset (`.vstpreset`) holds the same document as a project, so what is
said here of saved state applies to it too.

## Change by change

| You change                                           | Saved state                                                                                        | Automation and host mappings                                    |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Add a parameter, a state field or a struct member    | loads; the new value takes its default (a struct member: its type's zero value)                    | unaffected                                                      |
| Reorder parameters, state fields or struct members   | unaffected                                                                                         | unaffected: a VST3 id is a hash, not a position                 |
| Change a label, a unit, `format`/`parse`, a group    | unaffected                                                                                         | unaffected; hosts show the new text                             |
| Change a default                                     | unaffected: saved values are kept; only new instances and older documents use it                   | unaffected                                                      |
| Remove a parameter, a state field or a struct member | loads; the saved value is ignored                                                                  | **broken**: its automation is orphaned                          |
| Rename one (its key)                                 | the value is **lost** (it takes the default), unless [`migrate`](/docs/schema-versions) renames it | **broken**: orphaned, whatever `migrate` does                   |
| Move a value between parameters and state            | **lost**, unless `migrate` moves it                                                                | **broken** for the parameter                                    |
| Widen a range                                        | unaffected                                                                                         | **broken**: recorded positions land on other values             |
| Narrow a range                                       | loads; a value outside is clamped                                                                  | **broken**                                                      |
| Change a `mapping`                                   | unaffected                                                                                         | **broken**                                                      |
| Change a `step`                                      | loads; a value off the new grid is snapped                                                         | plays the recorded values snapped to the new grid               |
| Add a choice option, even at the end                 | unaffected                                                                                         | **broken**: every option's position moves                       |
| Reorder choice options                               | unaffected: saves hold the option's `value`                                                        | **broken**                                                      |
| Remove a choice option, or change its `value`        | loads; that saved value becomes the default, unless `migrate` rewrites it                          | **broken**                                                      |
| Change only an option's `label`                      | unaffected                                                                                         | unaffected                                                      |
| Change a state field's type, or a struct member's    | loads; the value becomes the default (inside a struct or an array: the zero value)                 | not automated                                                   |
| Change a state field's `lifetime`                    | loads; a value saved for state that is no longer persistent is ignored                             | not automated                                                   |
| Change `preset` on a parameter or state field        | unaffected; preset files keep a value presets no longer carry, which is ignored                    | unaffected                                                      |
| Add, reorder or rename (its `name`) factory presets  | unaffected                                                                                         | not automated                                                   |
| Change a factory preset's values                     | unaffected; an instance that selected it now shows it modified                                     | not automated                                                   |
| Remove a factory preset, or change its `id`          | the values load; the selection shows the preset missing, with its saved name                       | not automated                                                   |
| Change `plugin.vendor.name` or `plugin.name`         | unaffected                                                                                         | unaffected; but natively the user's preset folder moves         |
| Change `userPresets.extension`                       | unaffected                                                                                         | unaffected; but the user's existing preset files are not listed |
| Change `plugin.id`                                   | **another plugin**: hosts do not open earlier projects with it                                     | **another plugin**                                              |

What "loads" means: a document that no longer fits the declarations is
restored [field by field](/docs/api/state#snapshot-compatibility), and never
rejected for it. What fits keeps its value; what does not is replaced, and
the [restore report](/docs/api/state#restore-reports) names every value it
replaced and ignored, so the plugin can tell the user. A user preset file is
restored the same way when it is loaded.

**Factory presets are identified by `id`.** They are not a host program list,
so hosts never store their order or index: add them anywhere, and reorder
them freely. A factory preset that carries no value for a parameter loads its
default, so changing a default changes what such a preset loads.

**`plugin.id` is everything.** Besides the class ids, it names the Web
runtime's saved data and user presets (stored per `plugin.id` and site), and
every user preset file is stamped with it: after a change, the plugin leaves
out every file the earlier `plugin.id` wrote, as it does another plugin's.

**The user preset folder** is `Documents/<vendor>/<plugin name>/Presets`.
Renaming the vendor or the plugin starts a new, empty folder; the user's files
stay in the old one, and moving them across brings them back. Changing the
extension leaves them unlisted until they are renamed. Say so in the release
notes.

## Saved state can be repaired; automation cannot

When a change has to keep a saved value meaning the same (a rename, a move
from parameters to state, a gain stored in dB becoming a linear factor), bump
`schema.version` and write [`migrate`](/docs/schema-versions#migrate): it
rewrites an older document, project or preset file, before it is restored.

Nothing rewrites automation. Hosts keep it in their own projects, by VST3 id
and normalized value, and never show it to the plugin. A released parameter's
key, range, mapping and choice options are therefore fixed for as long as its
automation should keep working. A parameter declared `access: 'manual'` is
never automated, so only host mappings depend on these.

## Retiring something

- **A parameter.** Keep it declared and ignore its value: leave it out of the
  UI and the audio processing, and declare `preset: false`. Automation that
  recorded it still plays, and changes nothing. Or remove it, and say in the
  release notes that its automation no longer does anything; saved state
  loads either way.
- **A parameter's range, mapping or options**, when they must change: declare
  a new parameter under a new key, and retire the old one as above. A
  `migrate` can carry the old saved value into the new parameter, converted.
- **A choice option.** Keep it in `options`, and treat it as another one in
  code; automation keeps its positions. To drop it, `migrate` rewrites saved
  documents that hold it to another option's value, and its automation breaks.
- **A state field.** Remove it: its saved value is ignored. If its value is
  still needed, `migrate` moves it where it now belongs.
- **A struct member.** Remove it: it is ignored as well. Releases built before
  [schema versions](/docs/schema-versions#a-newer-releases-document) refuse a
  document a member is missing from, so a plugin that must stay readable by
  them keeps the member for a while, and writes a fixed value.
- **A factory preset.** Remove it: instances that selected it keep their
  values, and show the preset missing. To rename one, change its `name` and
  keep its `id`.

## Test it

A saved project cannot be written again by an old release later. Keep a
document each release saved, a project and a user preset file, as a test
fixture, and test that the current build restores it to the values you expect,
with nothing replaced that you did not mean to (see
[Testing](/docs/schema-versions#testing)).
