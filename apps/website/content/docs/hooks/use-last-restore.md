---
title: useLastRestore
description: The report of the last restore of a saved project, re-rendering the component after each restore.
---

```ts
function useLastRestore<Report>(state: RestoreSource<Report>): Report | null;

interface RestoreReport {
  readonly savedVersion: number;
  readonly currentVersion: number;
  readonly newer: boolean; // saved by a later release
  readonly migrated: boolean;
  readonly migrationError?: string;
  readonly preserved: boolean;
  readonly replaced: readonly { path: string; reason: RestoreReason }[];
  readonly ignored: readonly string[];
}
```

`useLastRestore(state)` returns the [report](/docs/api/state#restore-reports)
of the last restore of a saved project, or `null` when nothing was restored,
and re-renders the component after each restore. A project saved by an earlier
release of the plugin may no longer fit its declarations: `replaced` lists the
values that were clamped, snapped, rounded, truncated or defaulted, and
`ignored` what the plugin no longer declares.

```tsx
import { Text, useLastRestore } from '@soundor/react';
import { state } from 'soundor:state';

function RestoreNotice() {
  const report = useLastRestore(state);
  if (report === null || report.replaced.length === 0) return null;
  return (
    <Text>
      {report.replaced.length} settings from this project were reset to fit this
      version.
    </Text>
  );
}
```

- **It takes `state` from `soundor:state`** rather than importing it, as
  [`usePresetSelection`](/docs/hooks/use-preset-selection) takes `presets`.
- **An editor opened after the restore** gets the report on its first render:
  the host restores a project before it opens the editor.
- **A restore with nothing to report** has both lists empty.
- **A project saved by a later release** has `newer: true`: say that some of
  its settings may need that release.
