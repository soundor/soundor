// `soundor:host` in the browser: the plugin's identity and the Web host's
// state. Read-only: the host controls its transport, the plugin observes it.
// openURL() opens a page in a new tab, as the VST3 runtime does in the
// system's browser.

import { hostContext } from '../context';
import { browserEnvironment } from '../environment';
import type { HostSnapshot } from '../host';

const { host } = hostContext();

/** This plugin's identity, from soundor.config. */
export const plugin = hostContext().plugin;
export const environment = browserEnvironment(
  hostContext().manifest.runtimeVersion ?? 'unknown',
  navigator,
);

/** The current host state; the same object until the state changes. */
export function getHostState(): HostSnapshot {
  return host.snapshot();
}

/**
 * Calls `listener` whenever the host state changes (every frame while
 * playing). Returns an unsubscribe function.
 */
export function subscribeHostState(
  listener: (snapshot: HostSnapshot) => void,
): () => void {
  return host.subscribe(listener);
}

/** The schemes openURL() opens: web pages, and mail. */
const OPENABLE = ['http:', 'https:', 'mailto:'];

/** `url` as an absolute URL openURL() may open, or a TypeError. */
function openable(url: unknown): string {
  if (typeof url !== 'string' && !(url instanceof URL))
    throw new TypeError(
      `openURL(): expected a string or a URL, got ${url === null ? 'null' : typeof url}`,
    );
  let parsed: URL;
  try {
    parsed = new URL(String(url));
  } catch {
    throw new TypeError(`openURL(): "${String(url)}" is not a valid URL`);
  }
  if (!OPENABLE.includes(parsed.protocol))
    throw new TypeError(
      `openURL(): only http:, https: and mailto: URLs can be opened, not ${parsed.protocol}`,
    );
  return parsed.href;
}

/**
 * Opens `url` in a new tab (the mail client for mailto:), only in response
 * to user input, as browsers allow pop-ups: the same checks and errors as
 * the VST3 runtime's, which opens the system's browser.
 */
export async function openURL(url: string | URL): Promise<void> {
  const href = openable(url);
  // The page's own transient activation, which window.open() needs anyway.
  if (
    navigator.userActivation !== undefined &&
    !navigator.userActivation.isActive
  )
    throw new DOMException(
      'openURL(): only in response to user input (a press, a key or an accessibility action)',
      'NotAllowedError',
    );
  // With noopener, open() returns null whether it opened or not.
  globalThis.open(href, '_blank', 'noopener,noreferrer');
}

export type { HostSnapshot, Transport } from '../host';
