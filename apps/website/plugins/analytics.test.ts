import { describe, expect, it } from 'vitest';

import { analytics, websiteId } from './analytics.ts';

const id = '3f1c2e4a-9b7d-4c6e-8a5f-1d2b3c4e5f60';

describe('websiteId', () => {
  it('is null without a value', () => {
    expect(websiteId(undefined)).toBeNull();
    expect(websiteId('')).toBeNull();
    expect(websiteId('  ')).toBeNull();
  });

  it('accepts a UUID, trimmed', () => {
    expect(websiteId(` ${id}\n`)).toBe(id);
  });

  it('refuses anything else', () => {
    expect(() => websiteId('"><script>')).toThrow(/expected a UUID/);
    expect(() => websiteId(`${id}x`)).toThrow(/expected a UUID/);
  });
});

describe('analytics', () => {
  const define = (command: 'build' | 'serve', value?: string) => {
    const previous = process.env.UMAMI_WEBSITE_ID;
    if (value === undefined) {
      delete process.env.UMAMI_WEBSITE_ID;
    } else {
      process.env.UMAMI_WEBSITE_ID = value;
    }
    try {
      const config = analytics().config as (
        config: object,
        env: { command: 'build' | 'serve'; mode: string },
      ) => { define: Record<string, string> };
      return config({}, { command, mode: 'production' }).define;
    } finally {
      if (previous === undefined) {
        delete process.env.UMAMI_WEBSITE_ID;
      } else {
        process.env.UMAMI_WEBSITE_ID = previous;
      }
    }
  };

  it('defines the website ID in a build', () => {
    expect(define('build', id)).toEqual({
      __UMAMI_WEBSITE_ID__: JSON.stringify(id),
    });
  });

  it('defines null without one, and under vite dev', () => {
    expect(define('build')).toEqual({ __UMAMI_WEBSITE_ID__: 'null' });
    expect(define('serve', id)).toEqual({ __UMAMI_WEBSITE_ID__: 'null' });
  });
});
