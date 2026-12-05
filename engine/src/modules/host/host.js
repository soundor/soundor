// soundor:host — what the plugin knows about its host: the plugin's identity,
// the audio setup, and the transport. Snapshots are plain, immutable data read
// on the UI thread; nothing here touches the audio thread. And openURL(), which
// asks the system to open a web page outside the plugin.

import {
  hostSnapshot,
  pluginId,
  pluginName,
  pluginVersion,
  hostEnvironment,
  setHostListener,
  openURL as openSystemURL,
} from 'soundor:internal/platform';
import { reportError } from 'soundor:internal/web/console';

function freeze(snapshot) {
  if (snapshot.transport !== null) {
    Object.freeze(snapshot.transport.timeSignature);
    if (snapshot.transport.timecode) Object.freeze(snapshot.transport.timecode);
    Object.freeze(snapshot.transport);
  }
  if (snapshot.track) Object.freeze(snapshot.track);
  return Object.freeze(snapshot);
}

export const plugin = Object.freeze({
  id: pluginId,
  name: pluginName,
  version: pluginVersion,
});
export const environment = Object.freeze(hostEnvironment);

/** The latest snapshot; replaced (never changed) when the host state changes. */
let latest = null;

/**
 * The current host state: sample rate, block size, host name, transport. The
 * same object until the state changes, so it works as a store snapshot (e.g.
 * React's useSyncExternalStore(subscribe, snapshot)).
 */
export function getHostState() {
  latest ??= freeze(hostSnapshot());
  return latest;
}

const listeners = new Set();

/**
 * Calls `listener` with the new snapshot whenever the host state changes —
 * while the transport plays, once per frame. Returns an unsubscribe function.
 */
export function subscribeHostState(listener) {
  if (typeof listener !== 'function')
    throw new TypeError('subscribeHostState() expects a function');
  const entry = { listener };
  listeners.add(entry);
  return () => {
    listeners.delete(entry);
  };
}

setHostListener((next) => {
  const frozen = freeze(next);
  latest = frozen;
  for (const { listener } of [...listeners]) {
    try {
      listener(frozen);
    } catch (error) {
      reportError(error);
    }
  }
});

/** The schemes openURL() opens: web pages, and mail. */
const OPENABLE = ['http:', 'https:', 'mailto:'];

function describe(value) {
  return value === null ? 'null' : typeof value;
}

/** `url` as an absolute URL openURL() may open, or a TypeError. */
function openable(url) {
  if (typeof url !== 'string' && !(url instanceof URL))
    throw new TypeError(
      `openURL(): expected a string or a URL, got ${describe(url)}`,
    );
  let parsed;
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
 * Opens `url` outside the plugin, in the user's default browser (or mail
 * client, for mailto:). Only in response to user input: a press, a key or an
 * accessibility action, in the last few seconds. Resolves once the system
 * took the URL; rejects with a TypeError for anything but an absolute http:,
 * https: or mailto: URL, a NotAllowedError without user input, and an Error
 * when the system could not open it.
 */
export function openURL(url) {
  try {
    return openSystemURL(openable(url));
  } catch (error) {
    return Promise.reject(error);
  }
}
