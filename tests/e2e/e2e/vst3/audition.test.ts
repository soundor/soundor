// Auditions in a real host: a preset heard in place of the plugin's settings,
// which stay as they are for the host, the saved session and the UI, until
// something ends it. (The host opens one editor: two of them are in the
// adapter's own tests.)
import { launchPlugin, noise, type Vst3Plugin } from '@soundor/vitest-e2e';
import { expect, test } from 'vitest';

const input = noise({ seconds: 0.1, amplitude: 0.5, seed: 5 });
const scaled = (factor: number) => input.map((sample) => sample * factor);
/** Quiet invert: gain 0.5, level 0.5, inverted. */
const QUIET = -0.25;

const button = (plugin: Vst3Plugin, name: string) =>
  plugin.getByRole('button', { name, exact: true });
const listening = (plugin: Vst3Plugin) => plugin.getByDebugId('listen');
async function play(plugin: Vst3Plugin) {
  const { outputs } = await plugin.host.process({ inputs: [[input, input]] });
  return outputs[0]![0]!;
}
async function saved(plugin: Vst3Plugin) {
  const { component } = await plugin.host.getState();
  return new TextDecoder().decode(component);
}
/** Launched, with `Quiet invert` playing. */
async function listen() {
  const plugin = await launchPlugin();
  await button(plugin, 'Listen').click();
  await expect(listening(plugin)).toHaveText('Plays Quiet invert, gain 0.5');
  return plugin;
}

test('a preset plays whole, and nothing of the plugin changes', async () => {
  const plugin = await launchPlugin();
  await plugin.parameter('Trim').set(0.5);
  const before = await saved(plugin);
  await button(plugin, 'Listen').click();
  await expect(listening(plugin)).toHaveText('Plays Quiet invert, gain 0.5');

  // With what a load resets: Trim.
  expect(await play(plugin)).toBeCloseToAudio(scaled(QUIET));
  await expect(plugin.parameter('Gain')).toHaveNormalizedValue(0.5);
  await expect(plugin.getByDebugId('preset.current')).toHaveText('Unity');
  await expect(plugin.getByDebugId('note')).toHaveText('Note: none');
  await expect(plugin.getByDebugId('history')).toHaveText(
    'Undo nothing, redo nothing',
  );
  expect(await saved(plugin)).toBe(before);

  await button(plugin, 'Stop listening').click();
  await expect(listening(plugin)).toHaveText('Plays its own');
  expect(await play(plugin)).toBeCloseToAudio(scaled(0.5));
  expect(await saved(plugin)).toBe(before);
  await button(plugin, 'Hooks').click();
  await expect(plugin.getByDebugId('lifecycle')).toHaveText(
    /plays Quiet invert; plays its own$/,
  );
});

test("the other side of A/B plays, the host's automation and bypass go on", async () => {
  const plugin = await launchPlugin();
  await button(plugin, 'A/B').click();
  await expect(plugin.getByDebugId('compare')).toHaveText(/^B, other 1.00/);
  await plugin.parameter('Gain').set(0.25);
  await button(plugin, 'Listen to B').click();
  await expect(listening(plugin)).toHaveText('Plays B, gain 1');

  await plugin.parameter('Gain').set(0.125);
  expect(await play(plugin)).toBeCloseToAudio(input);
  await button(plugin, 'Listen').click();
  await expect(listening(plugin)).toHaveText('Plays Quiet invert, gain 0.5');
  await plugin.parameter('Bypass').set(1);
  expect(await play(plugin)).toBeCloseToAudio(input);
  await plugin.parameter('Bypass').set(0);
  expect(await play(plugin)).toBeCloseToAudio(scaled(QUIET));

  // Back to where the automation is by then.
  await button(plugin, 'Stop listening').click();
  await expect(listening(plugin)).toHaveText('Plays its own');
  expect(await play(plugin)).toBeCloseToAudio(scaled(0.25));
});

test('an edit in the UI, an undo and a restored project end it', async () => {
  const plugin = await listen();
  // Not what the audition has nothing of.
  await button(plugin, 'Keep').click();
  await expect(plugin.getByDebugId('compare')).toHaveText(/slots 1.00/);
  await expect(listening(plugin)).toHaveText('Plays Quiet invert, gain 0.5');

  await button(plugin, 'Quiet invert').click();
  await button(plugin, 'Listen').click();
  await expect(listening(plugin)).toHaveText('Plays Quiet invert, gain 0.5');
  await button(plugin, 'Undo').click();
  await expect(listening(plugin)).toHaveText('Plays its own');
  expect(await play(plugin)).toBeCloseToAudio(input);

  const gain = plugin.getByRole('adjustable', { name: 'Gain' });
  await button(plugin, 'Listen').click();
  await expect(listening(plugin)).toHaveText('Plays Quiet invert, gain 0.5');
  await gain.press('ArrowLeft');
  await expect(listening(plugin)).toHaveText('Plays its own');
  const { normalized } = await plugin.parameter('Gain').get();
  expect(normalized).toBeLessThan(0.5);
  expect(await play(plugin)).toBeCloseToAudio(scaled(2 * normalized));

  const state = await plugin.host.getState();
  await button(plugin, 'Listen').click();
  await expect(listening(plugin)).toHaveText('Plays Quiet invert, gain 0.5');
  await plugin.host.setState(state);
  await expect(listening(plugin)).toHaveText('Plays its own');
  expect(await play(plugin)).toBeCloseToAudio(scaled(2 * normalized));
});

test('loading what plays never lets the settings before through', async () => {
  const plugin = await listen();
  let clicked = false;
  const click = button(plugin, 'Quiet invert')
    .click()
    .then(() => {
      clicked = true;
    });
  // Every block from before the click to after it.
  while (!clicked) expect(await play(plugin)).toBeCloseToAudio(scaled(QUIET));
  await click;
  await expect(listening(plugin)).toHaveText('Plays its own');
  await expect(plugin.getByDebugId('preset.current')).toHaveText(
    'Quiet invert',
  );
  expect(await play(plugin)).toBeCloseToAudio(scaled(QUIET));
  await expect(plugin.getByDebugId('history')).toHaveText(
    'Undo Load Quiet invert, redo nothing',
  );
  // The host is heard again at once.
  await plugin.parameter('Gain').set(0.5);
  expect(await play(plugin)).toBeCloseToAudio(scaled(-0.5));
});

test('its editor closed ends it; an offline render never has it', async () => {
  const plugin = await listen();
  expect(await play(plugin)).toBeCloseToAudio(scaled(QUIET));
  await plugin.host.configure({ processMode: 'offline' });
  expect(await play(plugin)).toBeCloseToAudio(input);
  await plugin.host.configure({ processMode: 'realtime' });
  expect(await play(plugin)).toBeCloseToAudio(scaled(QUIET));

  await plugin.host.closeEditor();
  expect(await play(plugin)).toBeCloseToAudio(input);
  await plugin.openEditor();
  await expect(listening(plugin)).toHaveText('Plays its own');
});
