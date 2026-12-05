import { describe, expect, it } from 'vitest';

import {
  chosenTests,
  defaultTests,
  isInteractive,
  parseRuntimes,
  TEST_CHOICE_INFO,
  testFlags,
  testsDescription,
  testSuites,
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
  it('decides each choice with its flag', () => {
    expect(testFlags({})).toEqual({
      ui: undefined,
      rust: undefined,
      e2e: undefined,
    });
    expect(testFlags({ tests: false, rustTests: true, e2e: true })).toEqual({
      ui: false,
      rust: true,
      e2e: true,
    });
  });
});

describe('defaultTests', () => {
  it('are the UI and Rust tests, not the end-to-end ones', () => {
    expect(defaultTests()).toEqual(['ui', 'rust']);
  });
});

describe('chosenTests', () => {
  it('chooses the UI and Rust tests without flags or a question', () => {
    expect(chosenTests({})).toEqual(['ui', 'rust']);
  });

  it('chooses the end-to-end tests with --e2e', () => {
    expect(chosenTests(testFlags({ e2e: true }))).toEqual([
      'ui',
      'rust',
      'e2e',
    ]);
  });

  it('leaves out what a --no- flag does', () => {
    expect(chosenTests(testFlags({ tests: false }))).toEqual(['rust']);
    expect(chosenTests(testFlags({ rustTests: false }))).toEqual(['ui']);
    expect(chosenTests(testFlags({ tests: false, rustTests: false }))).toEqual(
      [],
    );
  });

  it('takes the answer for what no flag decides', () => {
    expect(chosenTests({}, ['e2e'])).toEqual(['e2e']);
    expect(chosenTests({ ui: true }, [])).toEqual(['ui']);
    expect(chosenTests(testFlags({ e2e: false }), ['ui', 'rust'])).toEqual([
      'ui',
      'rust',
    ]);
  });
});

describe('testSuites', () => {
  it('gives the end-to-end tests of every runtime chosen', () => {
    expect(testSuites(['ui', 'rust', 'e2e'], ['vst3'])).toEqual([
      'ui',
      'rust',
      'vst3',
    ]);
    expect(testSuites(['e2e'], ['web'])).toEqual(['web']);
    expect(testSuites(['ui', 'e2e'], ['vst3', 'web'])).toEqual([
      'ui',
      'vst3',
      'web',
    ]);
  });

  it('gives no end-to-end tests unless chosen', () => {
    expect(testSuites(['ui', 'rust'], ['vst3', 'web'])).toEqual(['ui', 'rust']);
  });
});

describe('TEST_CHOICE_INFO', () => {
  it("describes the end-to-end tests by the project's runtimes", () => {
    expect(TEST_CHOICE_INFO.e2e.hint(['vst3'])).toBe(
      'the built plugin in the VST3 host',
    );
    expect(TEST_CHOICE_INFO.e2e.hint(['vst3', 'web'])).toBe(
      'the built plugin in the VST3 host and in Chromium',
    );
  });
});

describe('testsDescription', () => {
  it("says where the end-to-end tests of the project's runtimes run", () => {
    expect(testsDescription(['vst3', 'web'])).toBe(
      'End-to-end tests build the plugin first, then test it in the VST3 host and in Chromium.',
    );
    expect(testsDescription(['web'])).toMatch(/then test it in Chromium\.$/);
  });
});
