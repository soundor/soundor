import { describe, expect, it } from 'vitest';

import {
  chosenTests,
  defaultTests,
  isInteractive,
  offeredTests,
  parseRuntimes,
  testFlags,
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

describe('testFlags', () => {
  it('decides each kind with its flag, and every end-to-end kind with --e2e', () => {
    expect(testFlags({})).toEqual({
      ui: undefined,
      rust: undefined,
      vst3: undefined,
      web: undefined,
    });
    expect(testFlags({ tests: false, rustTests: true, e2e: true })).toEqual({
      ui: false,
      rust: true,
      vst3: true,
      web: true,
    });
  });
});

describe('offeredTests', () => {
  it("offers each runtime's end-to-end tests with that runtime", () => {
    expect(offeredTests(['vst3'])).toEqual(['ui', 'rust', 'vst3']);
    expect(offeredTests(['web'])).toEqual(['ui', 'rust', 'web']);
    expect(offeredTests(['vst3', 'web'])).toEqual([
      'ui',
      'rust',
      'vst3',
      'web',
    ]);
  });
});

describe('defaultTests', () => {
  it('are the UI and Rust tests, not the end-to-end ones', () => {
    expect(defaultTests(['ui', 'rust', 'vst3', 'web'])).toEqual(['ui', 'rust']);
    expect(defaultTests(['vst3'])).toEqual([]);
  });
});

describe('chosenTests', () => {
  const offered = ['ui', 'rust', 'vst3', 'web'] as const;

  it('includes the UI and Rust tests without flags or a question', () => {
    expect(chosenTests(offered, {})).toEqual(['ui', 'rust']);
  });

  it('includes the end-to-end tests with --e2e', () => {
    expect(chosenTests(offered, testFlags({ e2e: true }))).toEqual([
      'ui',
      'rust',
      'vst3',
      'web',
    ]);
  });

  it('leaves out what a --no- flag does', () => {
    expect(chosenTests(offered, testFlags({ tests: false }))).toEqual(['rust']);
    expect(chosenTests(offered, testFlags({ rustTests: false }))).toEqual([
      'ui',
    ]);
    expect(
      chosenTests(offered, testFlags({ tests: false, rustTests: false })),
    ).toEqual([]);
  });

  it('takes the answer for what no flag decides', () => {
    expect(chosenTests(offered, {}, ['web'])).toEqual(['web']);
    expect(chosenTests(offered, { ui: true }, [])).toEqual(['ui']);
    expect(
      chosenTests(offered, testFlags({ e2e: false }), ['ui', 'rust']),
    ).toEqual(['ui', 'rust']);
  });
});
