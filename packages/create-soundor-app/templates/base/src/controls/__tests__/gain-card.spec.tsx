// The gain controls, tested in Soundor's simulated runtime: `pnpm test`.
// The tests find controls as a user does, by role and name, and use them
// with the pointer and the keyboard.

import {
  fireEvent,
  render,
  screen,
  testParameters,
  userEvent,
} from '@soundor/testing-library/react';
import { parameters } from 'soundor:parameters';
import { expect, test } from 'vitest';

import { GainCard } from '../gain-card';

test('shows the gain, formatted as the config says', async () => {
  await render(<GainCard />);
  expect(screen.getByText('0.0 dB')).toBeDefined();
  expect(
    screen.getByRole('adjustable', { name: 'Gain' }).accessibility.value?.text,
  ).toBe('0.0 dB');
});

test('the arrow keys move the gain, Shift in bigger steps', async () => {
  await render(<GainCard />);
  const user = userEvent.setup();
  screen.getByRole('adjustable', { name: 'Gain' }).focus();

  // The range is 72 dB, crossed in 72 steps.
  await user.keyboard('{ArrowLeft}');
  expect(parameters.gain.get()).toBe(-1);
  await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
  expect(parameters.gain.get()).toBe(-7);
  expect(screen.getByText('-7.0 dB')).toBeDefined();
});

test('scrolling on the slider, or a screen reader, nudges the gain', async () => {
  await render(<GainCard />);
  const user = userEvent.setup();
  const slider = screen.getByRole('adjustable', { name: 'Gain' });

  await user.wheel(slider, { deltaY: -1 });
  expect(parameters.gain.get()).toBe(1);
  fireEvent.accessibilityAction(slider, { actionName: 'decrement' });
  expect(parameters.gain.get()).toBe(0);
});

// Dragging needs layout, which the simulated runtime has none of: the
// end-to-end tests drag the slider, in e2e/vst3/ui.test.ts.

test('Reset brings back the default', async () => {
  testParameters.set('gain', -24);
  await render(<GainCard />);
  expect(screen.getByText('-24.0 dB')).toBeDefined();

  await userEvent
    .setup()
    .click(screen.getByRole('button', { name: 'Reset Gain' }));

  expect(parameters.gain.get()).toBe(parameters.gain.info.default);
});

test('automation from the host moves the slider', async () => {
  await render(<GainCard />);

  testParameters.set('gain', 12);

  expect(screen.getByText('12.0 dB')).toBeDefined();
  expect(
    screen.getByRole('adjustable', { name: 'Gain' }).accessibility.value?.now,
  ).toBe(1);
});
