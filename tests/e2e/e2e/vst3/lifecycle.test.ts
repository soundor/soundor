// The Rust controller's lifecycle in a real host: its hooks for the editors
// the host opens, resizes and closes, for preset loads and restores, and the
// sizes it asks the host for.
import { launchPlugin, type Vst3Plugin } from '@soundor/vitest-e2e';
import { expect, test } from 'vitest';

/** Shows the hooks so far, as the controller wrote them down. */
async function hooks(plugin: Vst3Plugin) {
  await plugin.getByRole('button', { name: 'Hooks' }).click();
  return plugin.getByDebugId('lifecycle');
}
// The host hands a new controller the component's state, as hosts do.
const told = (...lines: string[]) =>
  ['initialized', 'restored', ...lines].join('; ');

test('each editor opens and closes once, numbered anew', async () => {
  const plugin = await launchPlugin();
  await expect(await hooks(plugin)).toHaveText(told('opened 1 of 1'));

  await plugin.host.closeEditor();
  await plugin.openEditor();
  await expect(await hooks(plugin)).toHaveText(
    told('opened 1 of 1', 'closed 1, 0 open', 'opened 2 of 1'),
  );

  await plugin.host.closeEditor();
  await plugin.openEditor();
  await expect(await hooks(plugin)).toHaveText(
    told(
      'opened 1 of 1',
      'closed 1, 0 open',
      'opened 2 of 1',
      'closed 2, 0 open',
      'opened 3 of 1',
    ),
  );
});

test('a size the controller asks for, and one the host sets, are told as they are', async () => {
  const plugin = await launchPlugin();

  await plugin.getByRole('button', { name: 'Ask size' }).click();
  await expect(plugin.getByDebugId('lifecycle')).toHaveText('asked');
  await expect(plugin.getByDebugId('view.size')).toHaveText('900×600');
  await expect(await hooks(plugin)).toHaveText(
    told('opened 1 of 1', 'size 900x600 view 900x600'),
  );

  await plugin.host.resizeEditor(960, 720);
  await expect(plugin.getByDebugId('view.size')).toHaveText('960×720');
  await expect(await hooks(plugin)).toHaveText(
    told(
      'opened 1 of 1',
      'size 900x600 view 900x600',
      'size 960x720 view 960x720',
    ),
  );
});

test('a preset load is told as one, and a restore as a restore', async () => {
  const plugin = await launchPlugin();
  await plugin.getByRole('button', { name: 'Quiet invert' }).click();
  await plugin.parameter('Gain').set(0.75);
  await expect(await hooks(plugin)).toHaveText(
    told('opened 1 of 1', 'loaded quiet-invert'),
  );

  await plugin.host.setState(await plugin.host.getState());

  await expect(await hooks(plugin)).toHaveText(
    told('opened 1 of 1', 'loaded quiet-invert', 'restored'),
  );
});
