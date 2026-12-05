import { describe, expect, it } from 'vitest';

import {
  chosenTests,
  isInteractive,
  offeredTests,
  parseRuntimes,
} from './options';

describe('parseRuntimes', () => {
  it('is undefined without --runtime', () => {
    expect(parseRuntimes(['my-plugin', '--pm', 'npm'])).toBeUndefined();
  });

  it('collects a repeated flag in the runtimes’ order', () => {
    expect(
      parseRuntimes(['my-plugin', '--runtime', 'web', '--runtime', 'vst3']),
    ).toEqual(['vst3', 'web']);
  });

  it('takes a comma-separated list and --runtime=…', () => {
    expect(parseRuntimes(['--runtime=web, VST3'])).toEqual(['vst3', 'web']);
    expect(parseRuntimes(['--runtime', 'web,web'])).toEqual(['web']);
  });

  it('rejects an unknown or missing runtime', () => {
    expect(() => parseRuntimes(['--runtime', 'au'])).toThrow(
      'Unknown runtime au: --runtime takes vst3, web',
    );
    expect(() => parseRuntimes(['--runtime'])).toThrow('Unknown runtime');
    expect(() => parseRuntimes(['--runtime', 'vst3,'])).toThrow(
      'Unknown runtime (empty)',
    );
  });
});

describe('isInteractive', () => {
  it('needs a terminal on stdin', () => {
    expect(isInteractive(true, {})).toBe(true);
    expect(isInteractive(false, {})).toBe(false);
    expect(isInteractive(undefined, {})).toBe(false);
  });

  it('is not interactive in CI', () => {
    expect(isInteractive(true, { CI: 'true' })).toBe(false);
    expect(isInteractive(true, { CI: '1' })).toBe(false);
    expect(isInteractive(true, { CI: 'false' })).toBe(true);
    expect(isInteractive(true, { CI: '' })).toBe(true);
  });
});

describe('offeredTests', () => {
  it('offers end-to-end tests only with the VST3 runtime', () => {
    expect(offeredTests(['vst3'], {})).toEqual(['ui', 'e2e']);
    expect(offeredTests(['vst3', 'web'], {})).toEqual(['ui', 'e2e']);
    expect(offeredTests(['web'], {})).toEqual(['ui']);
    expect(offeredTests(['web'], { e2e: false })).toEqual(['ui']);
  });

  it('rejects --e2e without the VST3 runtime', () => {
    expect(() => offeredTests(['web'], { e2e: true })).toThrow(
      '--e2e tests the VST3 plugin: add --runtime vst3, or leave --e2e out',
    );
  });
});

describe('chosenTests', () => {
  const offered = ['ui', 'e2e'] as const;

  it('includes every kind without flags or a question', () => {
    expect(chosenTests(offered, {})).toEqual(['ui', 'e2e']);
  });

  it('leaves out what a --no- flag does', () => {
    expect(chosenTests(offered, { ui: false })).toEqual(['e2e']);
    expect(chosenTests(offered, { ui: false, e2e: false })).toEqual([]);
  });

  it('takes the answer for what no flag decides', () => {
    expect(chosenTests(offered, {}, [])).toEqual([]);
    expect(chosenTests(offered, { ui: true }, [])).toEqual(['ui']);
    expect(chosenTests(offered, { e2e: false }, ['ui'])).toEqual(['ui']);
  });
});
