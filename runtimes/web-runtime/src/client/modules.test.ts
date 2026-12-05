import { env } from 'soundor:env';
// Plugin code's view: soundor:* imported as a plugin bundle imports it,
// resolved by the runtime's Vite plugin to the page's one host context.
import * as hostModule from 'soundor:host';
import {
  plugin,
  getHostState as snapshot,
  subscribeHostState as subscribe,
  openURL,
} from 'soundor:host';
import { parameters } from 'soundor:parameters';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import { hostContext } from './context';

describe('soundor:parameters', () => {
  it('is the page parameter store: the same objects, one value', () => {
    const { parameters: store } = hostContext();
    expect(parameters.gain).toBe(store.byId['gain']);
    expect(Object.keys(parameters)).toEqual([
      'gain',
      'steps',
      'bypass',
      'mode',
      'frequency',
      'trim',
      'reduction',
    ]);

    parameters.gain.set(0.75);
    expect(store.byId['gain']!.get()).toBe(0.75);

    const heard = vi.fn<(value: number) => void>();
    const unsubscribe = parameters.gain.subscribe(heard);
    store.byId['gain']!.set(0.25);
    expect(heard).toHaveBeenCalledWith(0.25);
    unsubscribe();
  });

  it('matches the generated declarations', () => {
    expectTypeOf(parameters.mode.get()).toEqualTypeOf<
      'clean' | 'warm' | 'hot'
    >();
    expectTypeOf(parameters.bypass.set)
      .parameter(0)
      .toEqualTypeOf<boolean | ((current: boolean) => boolean)>();
    expect(parameters.steps.info).toMatchObject({ min: 1, max: 8 });
  });
});

describe('soundor:host', () => {
  it('reports the plugin and the Web host state', () => {
    expect(plugin).toEqual({
      id: 'com.example.fixture',
      name: 'Fixture',
      version: '0.1.0',
    });
    expect(Object.isFrozen(plugin)).toBe(true);
    expect(snapshot()).toBe(hostContext().host.snapshot());
    expect(snapshot().hostName).toBe('Soundor Web');
  });

  it('follows changes the host makes', () => {
    const seen = vi.fn<(bpm: number) => void>();
    const unsubscribe = subscribe((next) => seen(next.transport!.bpm));
    hostContext().host.setBpm(140);
    expect(seen).toHaveBeenCalledWith(140);
    expect(snapshot().transport?.bpm).toBe(140);
    unsubscribe();
  });

  it('lets the plugin observe the transport, not control it', () => {
    expect(Object.keys(hostModule).sort()).toEqual([
      'environment',
      'getHostState',
      'openURL',
      'plugin',
      'subscribeHostState',
    ]);
  });

  it('opens http:, https: and mailto: URLs in a new tab, after user input', async () => {
    const open = vi.fn<typeof window.open>(() => null);
    const activation = { isActive: true };
    vi.stubGlobal('open', open);
    vi.stubGlobal('navigator', { ...navigator, userActivation: activation });
    try {
      await openURL('https://soundor.dev/docs');
      await openURL(new URL('HTTP://Example.com/a b'));
      await openURL('mailto:hello@example.com');
      expect(open.mock.calls).toEqual([
        ['https://soundor.dev/docs', '_blank', 'noopener,noreferrer'],
        ['http://example.com/a%20b', '_blank', 'noopener,noreferrer'],
        ['mailto:hello@example.com', '_blank', 'noopener,noreferrer'],
      ]);

      await expect(openURL('file:///etc/passwd')).rejects.toThrow(
        new TypeError(
          'openURL(): only http:, https: and mailto: URLs can be opened, not file:',
        ),
      );
      await expect(openURL('/docs')).rejects.toThrow(
        new TypeError('openURL(): "/docs" is not a valid URL'),
      );
      await expect(openURL(42 as unknown as string)).rejects.toThrow(
        new TypeError('openURL(): expected a string or a URL, got number'),
      );
      activation.isActive = false;
      await expect(openURL('https://soundor.dev')).rejects.toMatchObject({
        name: 'NotAllowedError',
        message:
          'openURL(): only in response to user input (a press, a key or an accessibility action)',
      });
      expect(open).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('soundor:env', () => {
  it('exposes a frozen explicit environment without browser or process variables', () => {
    expect(env).toEqual({
      DEV: true,
      PROD: false,
      MODE: 'development',
      FEATURE: true,
      LABEL: 'fixture',
      COUNT: 3,
    });
    expect(Object.isFrozen(env)).toBe(true);
    expect(env['PATH']).toBeUndefined();
  });
});
