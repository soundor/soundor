// What lasts beyond one look at the editor: the saved session (parameters
// and the UI's state), factory presets (parameters and audio state), the
// editor closed and opened again, and instances that do not share a thing.
import { launchPlugin, noise } from '@soundor/vitest-e2e';
import { expect, test } from 'vitest';

import {
  olderCompare,
  olderProject,
  olderReport,
} from '../support/older-project';

test('a saved session comes back in the UI of a new instance', async () => {
  const first = await launchPlugin();
  await first.parameter('Gain').set(0.25);
  const note = first.getByRole('textinput', { name: 'Note' });
  await note.type('saved with the session');
  await note.press('Enter');
  await expect(first.getByDebugId('note')).toHaveText(
    'Note: saved with the session',
  );
  const state = await first.host.getState();

  const second = await launchPlugin();
  await expect(second.getByDebugId('note')).toHaveText('Note: none');
  await second.host.setState(state);

  await expect(
    second.getByRole('adjustable', { name: 'Gain' }),
  ).toHaveValueText('0.50x');
  await expect(second.getByDebugId('note')).toHaveText(
    'Note: saved with the session',
  );
});

test('a factory preset sets parameters, the UI state and the audio state', async () => {
  const plugin = await launchPlugin();

  await plugin.getByRole('button', { name: 'Quiet invert' }).click();

  await expect(plugin.getByDebugId('preset.current')).toHaveText(
    'Quiet invert',
  );
  await expect(plugin.getByDebugId('note')).toHaveText('Note: Quiet invert');
  await expect(plugin.parameter('Mode')).toHaveNormalizedValue(1);
  expect((await plugin.parameter('Gain').get()).normalized).toBeCloseTo(
    0.25,
    5,
  );
  // Gain 0.5, level 0.5, inverted.
  const input = noise({ seconds: 0.1, amplitude: 0.5, seed: 2 });
  const { outputs } = await plugin.host.process({ inputs: [[input, input]] });
  expect(outputs[0]![0]).toBeCloseToAudio(
    input.map((sample) => -0.25 * sample),
  );

  // Changed after, it is still the preset, modified.
  await plugin.parameter('Gain').set(0.5);
  await expect(plugin.getByDebugId('preset.current')).toHaveText(
    'Quiet invert (modified)',
  );
});

test('a restored project leaves nothing of the one before to undo or redo', async () => {
  const plugin = await launchPlugin();
  const history = plugin.getByDebugId('history');
  const state = await plugin.host.getState();
  const load = plugin.getByRole('button', { name: 'Quiet invert' });

  await load.click();
  await expect(history).toHaveText('Undo Load Quiet invert, redo nothing');
  await plugin.host.setState(state);
  await expect(history).toHaveText('Undo nothing, redo nothing');

  await load.click();
  await plugin.getByRole('button', { name: 'Undo' }).click();
  await expect(history).toHaveText('Undo nothing, redo Load Quiet invert');
  await plugin.host.setState(state);
  await expect(history).toHaveText('Undo nothing, redo nothing');
});

test('the editor closed and opened again shows the plugin as it is', async () => {
  const plugin = await launchPlugin();
  await plugin.getByRole('button', { name: 'Count later' }).click();
  await expect(plugin.getByDebugId('native.count')).toHaveText('Counted 1');

  await plugin.host.closeEditor();
  await plugin.parameter('Gain').set(0.75);
  await plugin.openEditor();

  await expect(
    plugin.getByRole('adjustable', { name: 'Gain' }),
  ).toHaveValueText('1.50x');
  // The controller outlives the editor; the UI's own React state does not.
  await expect(plugin.getByDebugId('native.count')).toHaveText('Not counted');
  await plugin.getByRole('button', { name: 'Count later' }).click();
  await expect(plugin.getByDebugId('native.count')).toHaveText('Counted 2');
});

test('every editor opened again is a working one', async () => {
  const plugin = await launchPlugin();
  const bypass = plugin.getByRole('togglebutton', { name: 'Bypass' });

  for (let round = 1; round <= 5; round += 1) {
    await plugin.host.closeEditor();
    await plugin.openEditor();

    await bypass.click();
    await expect(plugin.parameter('Bypass')).toHaveNormalizedValue(round % 2);
    await expect(plugin.getByDebugId('checks')).toHaveText(/passed$/, {
      timeout: 10_000,
    });
  }
});

test('two instances keep apart', async () => {
  const first = await launchPlugin();
  const second = await launchPlugin();

  await first.getByRole('togglebutton', { name: 'Bypass' }).click();
  await first.getByRole('button', { name: 'Count later' }).click();

  await expect(first.getByDebugId('native.count')).toHaveText('Counted 1');
  await expect(first.parameter('Bypass')).toHaveNormalizedValue(1);
  await expect(second.parameter('Bypass')).toHaveNormalizedValue(0);
  await second.getByRole('button', { name: 'Count later' }).click();
  await expect(second.getByDebugId('native.count')).toHaveText('Counted 1');
});

test('editor state ends with the editor, instance state with the instance', async () => {
  const plugin = await launchPlugin();
  const input = noise({ seconds: 0.1, amplitude: 0.5, seed: 3 });
  const play = async () => {
    const { outputs } = await plugin.host.process({ inputs: [[input, input]] });
    return outputs[0]![0]!;
  };
  const audition = plugin.getByDebugId('audition');
  await plugin.getByRole('button', { name: 'Audition' }).click();
  await expect(audition).toHaveText('Takes 1, delta on');
  // At unity, the processor changes nothing: the difference is silence.
  await expect.poll(async () => Math.max(...(await play()))).toBe(0);
  const saved = new TextDecoder().decode(
    (await plugin.host.getState()).component,
  );
  expect(saved).toContain('"level"');
  expect(saved).not.toMatch(/"takes"|"delta"/);

  await plugin.host.closeEditor();
  // The processor has it back without an editor.
  expect(await play()).toBeCloseToAudio(input);

  await plugin.openEditor();
  await expect(audition).toHaveText('Takes 1, delta off');
  await plugin.getByRole('button', { name: 'Audition' }).click();
  await expect(audition).toHaveText('Takes 2, delta on');
  await expect.poll(async () => Math.max(...(await play()))).toBe(0);
  // A project restored into the instance keeps the takes, and ends delta,
  // declared `preset: 'reset'`: in the UI and in the processor.
  await plugin.host.setState(await plugin.host.getState());
  await expect(audition).toHaveText('Takes 2, delta off');
  expect(await play()).toBeCloseToAudio(input);
});

test('every preset load resets what is declared so, and automation goes on', async () => {
  const plugin = await launchPlugin();
  const audition = plugin.getByDebugId('audition');
  for (let round = 1; round <= 2; round += 1) {
    await plugin.parameter('Trim').set(0.5);
    await plugin.getByRole('button', { name: 'Audition' }).click();
    await expect(audition).toHaveText(`Takes ${round}, delta on`);

    await plugin.getByRole('button', { name: 'Quiet invert' }).click();

    await expect(audition).toHaveText(`Takes ${round}, delta off`);
    await expect(plugin.parameter('Trim')).toHaveNormalizedValue(1);
  }
  await plugin.parameter('Trim').set(0.25);
  await expect(plugin.parameter('Trim')).toHaveNormalizedValue(0.25);
  // The host's project has the parameter as it is, and loads no preset.
  const state = await plugin.host.getState();
  const other = await launchPlugin();
  await other.host.setState(state);
  await expect(other.parameter('Trim')).toHaveNormalizedValue(0.25);
});

test('A/B switches the whole sound as one undo step, and is saved with the session', async () => {
  const plugin = await launchPlugin();
  const compare = plugin.getByDebugId('compare');
  const gain = plugin.parameter('Gain');
  const preset = plugin.getByDebugId('preset.current');
  const toggle = plugin.getByRole('button', { name: 'A/B' });
  await plugin.getByRole('button', { name: 'Quiet invert' }).click();
  await toggle.click();
  await expect(compare).toHaveText('B, other 0.50, slots none, versions none');
  await gain.set(1);
  await expect(preset).toHaveText('Quiet invert (modified)');

  await toggle.click();
  await expect(compare).toHaveText('A, other 2.00, slots none, versions none');
  await expect(preset).toHaveText('Quiet invert');
  await expect(gain).toHaveNormalizedValue(0.25);
  await plugin.getByRole('button', { name: 'Undo' }).click();
  await expect(compare).toHaveText('B, other 0.50, slots none, versions none');
  await expect(gain).toHaveNormalizedValue(1);

  await plugin.getByRole('button', { name: 'Keep', exact: true }).click();
  const text = 'B, other 0.50, slots 2.00, versions V1 2.00';
  await expect(compare).toHaveText(text);
  const other = await launchPlugin();
  await other.host.setState(await plugin.host.getState());
  await expect(other.getByDebugId('compare')).toHaveText(text);
  await other.getByRole('button', { name: 'A/B' }).click();
  // The processor plays it: gain 0.5, level 0.5, inverted.
  const input = noise({ seconds: 0.1, amplitude: 0.5, seed: 4 });
  const { outputs } = await other.host.process({ inputs: [[input, input]] });
  expect(outputs[0]![0]).toBeCloseToAudio(
    input.map((sample) => -0.25 * sample),
  );
});

test('an older project comes back migrated, with each preset value in it', async () => {
  const plugin = await launchPlugin();
  const { component, ...rest } = await plugin.host.getState();
  const saved = JSON.parse(new TextDecoder().decode(component)) as object;
  await plugin.host.setState({
    ...rest,
    component: new TextEncoder().encode(
      JSON.stringify({ ...saved, ...olderProject }),
    ),
  });
  await expect(plugin.getByDebugId('compare')).toHaveText(olderCompare);
  await expect(plugin.getByDebugId('restore')).toHaveText(olderReport);
  await expect(plugin.parameter('Gain')).toHaveNormalizedValue(0.75);
});
