import { describe, expect, it } from 'vitest';

import { isInteractive, parseRuntimes } from './options';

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
