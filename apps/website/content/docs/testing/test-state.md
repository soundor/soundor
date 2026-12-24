---
title: 'testState'
description: 'Restores a saved project in a test, as the host would, and returns what restoring it replaced and ignored.'
---

```ts
testState.restore(document: string | SoundorDocument): RestoreReport;
```

Restores a saved document (its JSON text, or the object) as the host does
when it loads a project: values that no longer fit the plugin's declarations
are replaced, what it no longer declares is ignored, and the
[report](/docs/api/state#restore-reports) is returned. `state.onRestored`
listeners receive it, and components using
[`useLastRestore`](/docs/hooks/use-last-restore) re-render.

Keep a document each release saved as a fixture, and check that the current
build still restores it to what you expect. A project cannot be saved again by
an old release later: the fixture is the proof that its saves still load.

```ts
import saved from './fixtures/state-0.1.0.json';

test('restores a 0.1.0 project', async () => {
  const report = testState.restore(saved);
  expect(report.ignored).toEqual(['parameters.band1Solo']);
  expect(state.compareOther.get()?.bands).toHaveLength(24);
  await render(<App />);
  expect(screen.getByText('Some settings were reset')).toBeDefined();
});
```

## Good to know

- **The plugin's rules:** each runtime restores a document the same way, so
  what the test sees is what a host loading the project gets.
- **Not a Soundor document** (not JSON, not an object, another `version`)
  throws, and nothing changes.
- **Persistent state only:** a value the document holds for instance or editor
  state is in `ignored`. That state goes back to its default when it declares
  [`preset: 'reset'`](/docs/api/state#saving-and-restoration), and keeps its
  value otherwise.
- **An editor is open** throughout a test, so state with
  [`lifetime: 'editor'`](/docs/api/state#editor-state) can be written. Test what
  closing the editor does in [Rust](/docs/rust-controller#testing) or
  [end to end](/docs/testing).
- **History is cleared,** as after a host's restore.
- **No Rust runs:** a document older than `schema.version` is restored as it
  is, without the plugin's `migrate`. Test the migration in Rust, and pass
  this the migrated document (see
  [Schema versions](/docs/schema-versions#testing)).
