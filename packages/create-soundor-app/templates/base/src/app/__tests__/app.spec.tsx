import {
  render,
  screen,
  testHost,
  userEvent,
} from '@soundor/testing-library/react';
import { expect, test } from 'vitest';

import { App } from '../app';

test('the whole UI renders, with the gain to adjust', async () => {
  await render(<App />);
  expect(screen.getByText('Soundor + React + Rust')).toBeDefined();
  expect(screen.getByRole('adjustable', { name: 'Gain' })).toBeDefined();
});

test('the gain is the first control the keyboard reaches', async () => {
  await render(<App />);
  const user = userEvent.setup();
  await user.tab();
  expect(screen.getByRole('adjustable', { name: 'Gain' })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole('button', { name: 'Reset Gain' })).toHaveFocus();
});

test('the footer opens soundor.dev in the browser', async () => {
  await render(<App />);
  await userEvent
    .setup()
    .click(screen.getByRole('link', { name: 'soundor.dev' }));
  expect(testHost.openedURLs()).toEqual(['https://soundor.dev/']);
});
