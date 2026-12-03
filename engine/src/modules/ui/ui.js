// `soundor:ui` — the plugin view's node tree, its layout and its input.
//
// Embedded into the native runtime at build time. The native side
// (`soundor:internal/ui`) owns the tree, lays it out with Yoga and routes the
// view's input; this layer gives plugin code DOM-like nodes: EventTargets
// whose events capture and bubble along the tree, with Web event classes.
//
// Nodes are views (flexbox boxes), text, images, scroll views and text
// inputs; the native renderer (Skia) draws them. Text inputs edit themselves
// as the default action of the key, text and pointer events they receive.
//
// A node lives as long as JavaScript can reach it. The root is always
// reachable, and so is everything attached to it; a detached node nobody
// references is released, natively too, when it is garbage collected.

import * as native from 'soundor:internal/ui';
import {
  createContext2D,
  resetContext,
  setSourceResolver,
} from 'soundor:internal/ui/canvas';
import {
  canHold,
  longPressed,
  LongPresses,
} from 'soundor:internal/ui/long-press';
import { setNodeResolver } from 'soundor:internal/ui/resize';
import { createWebGL2, resizeWebGL } from 'soundor:internal/ui/webgl';
import { reportError } from 'soundor:internal/web/console';
import {
  Event,
  EventTarget,
  eventParent,
  trustEvent,
} from 'soundor:internal/web/events';

const CONSTRUCTING = Symbol('constructing');

const CSS_PIXELS = /^-?(\d+\.?\d*|\.\d+)px$/;

/** A CSS pixel length ('120px') as the number Soundor's lengths are. */
function cssPixel(value) {
  return typeof value === 'string' &&
    value.endsWith('px') &&
    CSS_PIXELS.test(value)
    ? Number.parseFloat(value)
    : value;
}

/** `style` with CSS pixel lengths as numbers. */
function cssPixels(style) {
  const result = {};
  for (const key in style)
    if (Object.hasOwn(style, key)) result[key] = cssPixel(style[key]);
  return result;
}

/** Whether two styles have the same properties with the same values. */
function sameStyle(a, b) {
  let count = 0;
  for (const key in b) {
    if (!Object.hasOwn(b, key)) continue;
    if (!Object.hasOwn(a, key)) return false;
    if (
      a[key] !== b[key] &&
      ((key !== 'transform' && key !== 'boxShadow') ||
        JSON.stringify(a[key]) !== JSON.stringify(b[key]))
    )
      return false;
    count++;
  }
  for (const key in a) if (Object.hasOwn(a, key)) count--;
  return count === 0;
}

/** Whether assigning `value` to a style property removes it. */
function removes(value) {
  return value === '' || value === null || value === undefined;
}

/** `style` with `key` set to `value`, or without it for '', null or undefined. */
function withProperty(style, key, value) {
  const next = { ...style };
  if (removes(value)) delete next[key];
  else next[key] = value;
  return next;
}
/** Whether a scroll `behavior` is smooth: 'auto' and 'instant' are not. */
function scrollBehavior(value) {
  if (value === undefined || value === 'auto' || value === 'instant')
    return false;
  if (value === 'smooth') return true;
  throw new TypeError(
    `The provided value '${String(value)}' is not a valid enum value of type ScrollBehavior.`,
  );
}

const SCROLL_ALIGNMENTS = ['start', 'center', 'end', 'nearest'];

/** A ScrollLogicalPosition's index, as the native side takes it. */
function scrollAlignment(value) {
  const index = SCROLL_ALIGNMENTS.indexOf(value);
  if (index === -1)
    throw new TypeError(
      `The provided value '${String(value)}' is not a valid enum value of type ScrollLogicalPosition.`,
    );
  return index;
}

/** The native node types, by name. */
const TYPES = ['view', 'text', 'image', 'input', 'canvas', 'svg'];

/** The roles `accessibility.role` names. */
const ROLES = new Set([
  'none',
  'text',
  'image',
  'button',
  'link',
  'adjustable',
  'checkbox',
  'switch',
  'togglebutton',
  'radio',
  'radiogroup',
  'progressbar',
  'search',
  'combobox',
  'menu',
  'menubar',
  'menuitem',
  'listbox',
  'option',
  'scrollbar',
  'spinbutton',
  'tab',
  'tablist',
  'header',
  'summary',
  'keyboardkey',
  'timer',
  'toolbar',
  'alert',
  'dialog',
]);

/** id → WeakRef<UiNode>, to find event targets. */
const nodes = new Map();
const released = new FinalizationRegistry((id) => {
  nodes.delete(id);
  // A canvas's 2D context goes with it.
  native.release2d(id, 0);
  native.releaseNode(id);
});

let internals;

function describe(value) {
  if (value === null) return 'null';
  if (typeof value === 'object') return value.constructor?.name ?? 'object';
  return typeof value;
}

function expectNode(value, what) {
  if (!(value instanceof UiNode)) {
    throw new TypeError(`${what} must be a UiNode, got ${describe(value)}`);
  }
  return value;
}

function expectType(value, type, what) {
  if (typeof value !== type)
    throw new TypeError(`${what}: expected a ${type}, got ${describe(value)}`);
  return value;
}

/**
 * Checks `accessibility` and fills in what the native side reads: every key,
 * null where unset.
 */
function normalizeAccessibility(value) {
  const given = value ?? {};
  if (typeof given !== 'object')
    throw new TypeError(
      `accessibility must be an object, got ${describe(value)}`,
    );
  const optional = (object, key, type, path) =>
    object[key] === undefined || object[key] === null
      ? null
      : expectType(object[key], type, `${path}.${key}`);
  const role = optional(given, 'role', 'string', 'accessibility');
  if (role !== null && !ROLES.has(role))
    throw new TypeError(`accessibility.role: unknown role '${role}'`);
  const state = given.state ?? {};
  if (typeof state !== 'object')
    throw new TypeError(
      `accessibility.state: expected an object, got ${describe(state)}`,
    );
  const checked = state.checked ?? null;
  if (checked !== null && typeof checked !== 'boolean' && checked !== 'mixed')
    throw new TypeError(
      `accessibility.state.checked: expected a boolean or 'mixed', got ${describe(checked)}`,
    );
  const range = given.value ?? {};
  if (typeof range !== 'object')
    throw new TypeError(
      `accessibility.value: expected an object, got ${describe(range)}`,
    );
  const number = (key) => {
    const at = optional(range, key, 'number', 'accessibility.value');
    if (at !== null && !Number.isFinite(at))
      throw new TypeError(
        `accessibility.value.${key}: expected a finite number, got ${at}`,
      );
    return at;
  };
  const actions = given.actions ?? [];
  if (!Array.isArray(actions))
    throw new TypeError(
      `accessibility.actions: expected an array, got ${describe(actions)}`,
    );
  return {
    accessible: optional(given, 'accessible', 'boolean', 'accessibility'),
    role,
    label: optional(given, 'label', 'string', 'accessibility') ?? '',
    hint: optional(given, 'hint', 'string', 'accessibility') ?? '',
    keyShortcuts:
      optional(given, 'keyShortcuts', 'string', 'accessibility') ?? '',
    state: {
      disabled:
        optional(state, 'disabled', 'boolean', 'accessibility.state') ?? false,
      readOnly:
        optional(state, 'readOnly', 'boolean', 'accessibility.state') ?? false,
      busy: optional(state, 'busy', 'boolean', 'accessibility.state') ?? false,
      checked,
      selected: optional(state, 'selected', 'boolean', 'accessibility.state'),
      expanded: optional(state, 'expanded', 'boolean', 'accessibility.state'),
      multiselectable:
        optional(state, 'multiselectable', 'boolean', 'accessibility.state') ??
        false,
    },
    value: {
      min: number('min'),
      max: number('max'),
      now: number('now'),
      text: optional(range, 'text', 'string', 'accessibility.value') ?? '',
    },
    actions: actions.map((action, i) => {
      const path = `accessibility.actions[${i}]`;
      if (typeof action !== 'object' || action === null)
        throw new TypeError(
          `${path}: expected an object, got ${describe(action)}`,
        );
      const name = expectType(action.name, 'string', `${path}.name`);
      if (name === '') throw new TypeError(`${path}.name: must not be empty`);
      return { name, label: optional(action, 'label', 'string', path) ?? '' };
    }),
    modal: optional(given, 'modal', 'boolean', 'accessibility') ?? false,
  };
}

/** A frozen copy of what plugin code gave as `accessibility`. */
function freezeAccessibility(value) {
  const copy = { ...value };
  if (copy.state !== undefined) copy.state = Object.freeze({ ...copy.state });
  if (copy.value !== undefined) copy.value = Object.freeze({ ...copy.value });
  if (copy.actions !== undefined)
    copy.actions = Object.freeze(
      copy.actions.map((action) => Object.freeze({ ...action })),
    );
  return Object.freeze(copy);
}

const animationHandles = new Map();

function animationFrames(frames) {
  if (!Array.isArray(frames) || frames.length < 1 || frames.length > 4096)
    throw new TypeError('animate: expected 1 to 4096 keyframes');
  return frames.map((frame) => {
    if (!frame || typeof frame !== 'object' || Array.isArray(frame))
      throw new TypeError('animate: keyframes must be objects');
    for (const key of Object.keys(frame))
      if (
        ![
          'opacity',
          'transform',
          'backgroundColor',
          'borderColor',
          'offset',
          'easing',
        ].includes(key)
      )
        throw new TypeError(`animate: unsupported property ${key}`);
    if (frame.transform !== undefined && !Array.isArray(frame.transform))
      throw new TypeError('style.transform: expected an array');
    return Object.freeze({
      ...frame,
      ...(frame.transform === undefined
        ? {}
        : {
            transform: Object.freeze(
              frame.transform.map((value) => Object.freeze({ ...value })),
            ),
          }),
    });
  });
}

export function effect(target, keyframes, options = {}) {
  return Object.freeze({
    kind: 'effect',
    target: expectNode(target, 'animation target'),
    keyframes,
    options,
  });
}
export function sequence(children, options = {}) {
  return Object.freeze({
    kind: 'sequence',
    children: Object.freeze([...children]),
    options: Object.freeze({ ...options }),
  });
}
export function parallel(children, options = {}) {
  return Object.freeze({
    kind: 'parallel',
    children: Object.freeze([...children]),
    options: Object.freeze({ ...options }),
  });
}
export function stagger(interval, children, options = {}) {
  return Object.freeze({
    kind: 'stagger',
    stagger: interval,
    children: Object.freeze([...children]),
    options: Object.freeze({ ...options }),
  });
}
export function delay(duration, child) {
  const wait = Object.freeze({ kind: 'delay', duration });
  return child === undefined ? wait : sequence([wait, child]);
}
export function repeat(child, iterations = Infinity, direction = 'normal') {
  return sequence([child], { iterations, direction });
}
export function animate(description, options = {}) {
  return root.animate(description, options);
}

function serializeAnimation(
  description,
  targets,
  depth = 0,
  counter = { value: 0 },
) {
  if (
    !description ||
    typeof description !== 'object' ||
    Array.isArray(description)
  )
    throw new TypeError('animation description must be an object');
  if (depth > 64 || ++counter.value > 16384)
    throw new TypeError(
      'animation composition exceeds its depth or phase limit',
    );
  const kind = description.kind ?? 'effect';
  const options = Object.freeze({ ...description.options });
  if (kind === 'effect') {
    const target = description.target;
    if (target !== undefined)
      targets.add(expectNode(target, 'animation target'));
    return Object.freeze({
      kind,
      ...(target === undefined ? {} : { target: internals.id(target) }),
      keyframes: animationFrames(description.keyframes),
      options,
    });
  }
  if (kind === 'delay')
    return Object.freeze({ kind, duration: description.duration, options });
  if (
    !['sequence', 'parallel', 'stagger'].includes(kind) ||
    !Array.isArray(description.children)
  )
    throw new TypeError(
      'animation composition requires a supported kind and child descriptions',
    );
  return Object.freeze({
    kind,
    options,
    stagger: description.stagger ?? 0,
    children: Object.freeze(
      description.children.map((child) =>
        serializeAnimation(child, targets, depth + 1, counter),
      ),
    ),
  });
}

/** A native timeline handle; no animation-frame callback lives here. */
export class UiAnimation {
  #node;
  #id;
  #frames;
  #options;
  #finished;
  #resolve;
  #reject;
  #settled = false;
  #generation = 0;

  constructor(token, node, id, frames, options, targets = []) {
    if (token !== CONSTRUCTING) throw new TypeError('Use node.animate()');
    this.#node = node;
    this.#id = id;
    // Retain composed targets for replay while this handle is reachable.
    this.#frames = { value: frames, targets };
    this.#options = options;
    this.#resetPromise();
  }

  #resetPromise() {
    this.#settled = false;
    this.#finished = new Promise((resolve, reject) => {
      this.#resolve = resolve;
      this.#reject = reject;
    });
    // A discarded handle should not report an unhandled cancellation.
    this.#finished.catch(() => {});
    // A caller can retain only finished, or discard the handle altogether.
    // Keep settlement callbacks until the native run ends, without retaining
    // its node or handle (detached nodes must still be collectible).
    animationHandles.set(this.#id, {
      handle: new WeakRef(this),
      resolve: this.#resolve,
      reject: this.#reject,
      generation: this.#generation,
    });
  }

  get finished() {
    return this.#finished;
  }
  get playState() {
    return native.animationControl(this.#id, 'state').playState;
  }
  get currentTime() {
    return native.animationControl(this.#id, 'state').currentTime;
  }
  set currentTime(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
      throw new TypeError(
        'animation currentTime must be finite and nonnegative',
      );
    if (this.playState === 'idle') {
      this.play();
      this.pause();
    }
    const result = native.animationControl(this.#id, 'seek', value);
    if (result.generation !== this.#generation) {
      UiAnimation.settle(this, false);
      this.#generation = result.generation;
      this.#resetPromise();
    }
  }
  pause() {
    if (this.playState === 'idle') this.play();
    native.animationControl(this.#id, 'pause');
  }
  resume() {
    this.play();
  }
  play() {
    const state = this.playState;
    if (state === 'idle') {
      this.#id = native.animate(
        internals.id(this.#node),
        this.#frames.value,
        this.#options,
      );
      this.#generation = 0;
      this.#resetPromise();
    } else {
      if (state === 'finished') {
        UiAnimation.settle(this, false);
        this.#generation++;
        this.#resetPromise();
      }
      native.animationControl(this.#id, 'play');
    }
  }
  cancel() {
    native.animationControl(this.#id, 'cancel');
    UiAnimation.settle(this, true);
  }
  finish() {
    if (this.playState === 'idle') this.play();
    native.animationControl(this.#id, 'finish');
    UiAnimation.settle(this, false);
  }

  static settle(animation, cancelled, generation = animation.#generation) {
    if (generation !== animation.#generation || animation.#settled) return;
    animation.#settled = true;
    animationHandles.delete(animation.#id);
    if (cancelled)
      animation.#reject(new DOMException('Animation cancelled', 'AbortError'));
    else animation.#resolve();
  }
}

native.setAnimationListener((records) => {
  for (const record of records) {
    const pending = animationHandles.get(record.id);
    const handle = pending?.handle.deref();
    if (handle) UiAnimation.settle(handle, record.cancelled, record.generation);
    else if (pending?.generation === record.generation) {
      animationHandles.delete(record.id);
      if (record.cancelled)
        pending.reject(new DOMException('Animation cancelled', 'AbortError'));
      else pending.resolve();
    }
  }
});

export function setReducedMotion(value) {
  if (typeof value !== 'boolean')
    throw new TypeError('reduced motion must be a boolean');
  native.reducedMotion(value);
}

export function prefersReducedMotion() {
  return native.reducedMotion(undefined);
}

export class UiNode extends EventTarget {
  #id;
  #type;
  #parent = null;
  #children = [];
  #style = Object.freeze({});
  #styleView = null;
  #text = '';
  #focusable = false;
  #tabStop = true;
  #scrollIndicators = true;
  #source = '';
  #placeholder = '';
  #accessibility = Object.freeze({});
  #accessibilityParent = null;
  #debugId = '';
  // Canvas nodes: the drawing buffer's size, and the context made for it.
  #canvasWidth = 300;
  #canvasHeight = 150;
  #context = null;

  /** Nodes are made with createView(), createText() and the like. */
  constructor(token, type, id) {
    if (token !== CONSTRUCTING) {
      throw new TypeError(
        'Illegal constructor: use createView(), createText() and the like',
      );
    }
    super();
    this.#type = type;
    this.#id = id;
    nodes.set(id, new WeakRef(this));
  }

  /** 'view', 'text', 'image', 'input', 'canvas' or 'svg'. */
  get type() {
    return this.#type;
  }

  get parent() {
    return this.#parent;
  }

  /** A snapshot of the children, in order. */
  get children() {
    return Object.freeze([...this.#children]);
  }

  get firstChild() {
    return this.#children[0] ?? null;
  }

  get lastChild() {
    return this.#children.at(-1) ?? null;
  }

  get nextSibling() {
    const siblings = this.#parent?.#children;
    return siblings?.[siblings.indexOf(this) + 1] ?? null;
  }

  get previousSibling() {
    const siblings = this.#parent?.#children;
    return siblings?.[siblings.indexOf(this) - 1] ?? null;
  }

  /** Whether the node is in one of the view's trees. */
  get isConnected() {
    let node = this;
    while (node.#parent !== null) node = node.#parent;
    return node === root || node === overlayRoot;
  }

  /** The style last set; assigning replaces it as a whole. */
  /**
   * The node's style. Setting it replaces the whole style; setting one of its
   * properties (`node.style.width = 120`, as on the Web) restyles the node with
   * that property changed, and '' or null removes it. Lengths may be written
   * as CSS pixels ('120px').
   */
  get style() {
    this.#styleView ??= new Proxy(
      {},
      {
        get: (_, key) => this.#style[key],
        has: (_, key) => key in this.#style,
        ownKeys: () => Reflect.ownKeys(this.#style),
        getOwnPropertyDescriptor: (_, key) =>
          Object.hasOwn(this.#style, key)
            ? {
                value: this.#style[key],
                writable: true,
                enumerable: true,
                configurable: true,
              }
            : undefined,
        set: (_, key, value) => {
          // What it already is (or not there to remove): nothing to do.
          const unchanged = removes(value)
            ? !Object.hasOwn(this.#style, key)
            : Object.hasOwn(this.#style, key) &&
              this.#style[key] === cssPixel(value);
          if (!unchanged) this.style = withProperty(this.#style, key, value);
          return true;
        },
        deleteProperty: (_, key) => {
          if (Object.hasOwn(this.#style, key))
            this.style = withProperty(this.#style, key, null);
          return true;
        },
        defineProperty: () => false,
      },
    );
    return this.#styleView;
  }

  set style(value) {
    const given = value ?? {};
    if (typeof given !== 'object') {
      throw new TypeError(`style must be an object, got ${describe(value)}`);
    }
    const style = cssPixels(given);
    // The same style again: it was valid, and nothing would change.
    if (sameStyle(this.#style, style)) return;
    native.setStyle(this.#id, style);
    this.#style = Object.freeze(style);
  }

  /** The text of a text node, or the value of an input. */
  get text() {
    return this.#text;
  }

  set text(value) {
    if (this.#type !== 'text' && this.#type !== 'input') {
      throw new TypeError('only text and input nodes have text');
    }
    const text = String(value);
    native.setText(this.#id, text);
    this.#text = text;
  }

  /** An input's text. */
  get value() {
    this.#expect('input', 'value');
    return this.#text;
  }

  set value(value) {
    this.#expect('input', 'value');
    this.text = value;
    // Like the DOM: setting the value puts the caret at its end.
    this.setSelectionRange(this.#text.length, this.#text.length);
  }

  /** An input's hint, shown while it is empty. */
  get placeholder() {
    this.#expect('input', 'placeholder');
    return this.#placeholder;
  }

  set placeholder(value) {
    this.#expect('input', 'placeholder');
    this.#placeholder = String(value);
    native.setPlaceholder(this.#id, this.#placeholder);
  }

  get selectionStart() {
    this.#expect('input', 'selectionStart');
    const { anchor, focus } = native.selection(this.#id);
    return Math.min(anchor, focus);
  }

  get selectionEnd() {
    this.#expect('input', 'selectionEnd');
    const { anchor, focus } = native.selection(this.#id);
    return Math.max(anchor, focus);
  }

  get selectionDirection() {
    this.#expect('input', 'selectionDirection');
    const { anchor, focus } = native.selection(this.#id);
    return focus < anchor ? 'backward' : 'forward';
  }

  /** Selects [start, end) of an input's text (UTF-16 indices). */
  setSelectionRange(start, end, direction = 'forward') {
    this.#expect('input', 'setSelectionRange()');
    const from = Math.max(0, Math.min(Number(start) || 0, this.#text.length));
    const to = Math.max(from, Math.min(Number(end) || 0, this.#text.length));
    if (direction === 'backward') native.setSelection(this.#id, to, from);
    else native.setSelection(this.#id, from, to);
  }

  select() {
    this.setSelectionRange(0, this.#text.length);
  }

  /** An image's asset id (what `import logo from './logo.png'` yields). */
  get source() {
    this.#expect('image', 'source');
    return this.#source;
  }

  set source(value) {
    this.#expect('image', 'source');
    this.#source = value === null || value === undefined ? '' : String(value);
    native.setSource(this.#id, this.#source);
  }

  /** Atomically replaces a root SVG's vector scene; null clears it. */
  setSvgScene(scene) {
    this.#expect('svg', 'setSvgScene()');
    native.setSvgScene(this.#id, scene);
  }

  /**
   * A canvas's drawing buffer, in pixels (300 by 150 to begin with, as on
   * the Web); shown stretched over the node's box. Setting either clears the
   * canvas and resets its context's state, even to the same value.
   */
  get width() {
    this.#expect('canvas', 'width');
    return this.#canvasWidth;
  }

  set width(value) {
    this.#expect('canvas', 'width');
    this.#resize(value, this.#canvasHeight, 300, true);
  }

  get height() {
    this.#expect('canvas', 'height');
    return this.#canvasHeight;
  }

  set height(value) {
    this.#expect('canvas', 'height');
    this.#resize(this.#canvasWidth, value, 150, false);
  }

  #resize(width, height, fallback, horizontal) {
    const size = Math.trunc(Number(horizontal ? width : height));
    const valid = size >= 0 ? size : fallback;
    const [w, h] = horizontal
      ? [valid, this.#canvasHeight]
      : [this.#canvasWidth, valid];
    native.setCanvasSize(this.#id, w, h);
    this.#canvasWidth = w;
    this.#canvasHeight = h;
    if (this.#context?.kind === '2d') resetContext(this.#context.value);
    else if (this.#context?.kind === 'webgl2' && this.#context.value !== null)
      resizeWebGL(this.#context.value);
  }

  /**
   * A canvas's drawing context: '2d' (CanvasRenderingContext2D, drawn with
   * Skia, GPU-backed where available) or 'webgl2' (WebGL2RenderingContext, on the GPU; null
   * where there is no acceptable GPU). The same object every time; null for
   * other types, and for a type other than the one the canvas already has,
   * as on the Web.
   */
  getContext(type, options = {}) {
    this.#expect('canvas', 'getContext()');
    const kind = String(type);
    if (this.#context !== null)
      return this.#context.kind === kind ? this.#context.value : null;
    if (kind === 'webgl2') {
      const context = createWebGL2(this, this.#id, options);
      // No GPU: null, and null again later (but '2d' may still be had).
      if (context !== null) this.#context = { kind, value: context };
      return context;
    }
    if (kind !== '2d') return null;
    const settings = options ?? {};
    if (settings.alpha === false)
      throw new TypeError(
        "getContext('2d', { alpha: false }) is not supported by Soundor's 2D canvas",
      );
    if (settings.colorSpace !== undefined && settings.colorSpace !== 'srgb')
      throw new TypeError(
        `getContext('2d') with colorSpace '${settings.colorSpace}' is not supported by Soundor's 2D canvas`,
      );
    this.#context = { kind, value: createContext2D(this, this.#id) };
    return this.#context.value;
  }

  /** How far a scroll view's content is scrolled. */
  get scrollTop() {
    return native.scrollOffset(this.#id).y;
  }

  set scrollTop(value) {
    this.scrollTo({ top: value });
  }

  get scrollLeft() {
    return native.scrollOffset(this.#id).x;
  }

  set scrollLeft(value) {
    this.scrollTo({ left: value });
  }

  /** The size of what a scroll view scrolls. */
  get scrollWidth() {
    return native.contentSize(this.#id).width;
  }

  get scrollHeight() {
    return native.contentSize(this.#id).height;
  }

  /** How much of that shows: the size of its content box. */
  get clientWidth() {
    return native.clientSize(this.#id).width;
  }

  get clientHeight() {
    return native.clientSize(this.#id).height;
  }

  /** Whether a scroll view draws its own indicators. */
  get scrollIndicators() {
    return this.#scrollIndicators;
  }

  set scrollIndicators(value) {
    this.#scrollIndicators = Boolean(value);
    native.setScrollIndicators(this.#id, this.#scrollIndicators);
  }

  /**
   * scrollTo({ top, left, behavior }) or scrollTo(left, top): along the axes
   * its style scrolls, clamped to the content; nothing on a node that does
   * not scroll, as in browsers.
   */
  scrollTo(optionsOrLeft, top) {
    const current = native.scrollOffset(this.#id);
    const options =
      typeof optionsOrLeft === 'object' && optionsOrLeft !== null
        ? optionsOrLeft
        : null;
    const smooth = scrollBehavior(options?.behavior);
    const target =
      options !== null
        ? { x: options.left ?? current.x, y: options.top ?? current.y }
        : { x: optionsOrLeft ?? current.x, y: top ?? current.y };
    native.scrollTo(
      this.#id,
      Number(target.x) || 0,
      Number(target.y) || 0,
      smooth,
    );
  }

  /** scrollBy({ top, left, behavior }) or scrollBy(left, top): from where it is. */
  scrollBy(optionsOrLeft, top) {
    const current = native.scrollOffset(this.#id);
    const options =
      typeof optionsOrLeft === 'object' && optionsOrLeft !== null
        ? optionsOrLeft
        : null;
    const delta =
      options !== null
        ? { x: options.left ?? 0, y: options.top ?? 0 }
        : { x: optionsOrLeft ?? 0, y: top ?? 0 };
    this.scrollTo({
      left: current.x + (Number(delta.x) || 0),
      top: current.y + (Number(delta.y) || 0),
      behavior: options?.behavior,
    });
  }

  /**
   * Scrolls the views around it that scroll to show it, as
   * Element.scrollIntoView(): `true` (or nothing) puts it at their start,
   * `false` at their end; or { block, inline, behavior }, the alignments
   * 'start', 'center', 'end' or 'nearest' ('start' and 'nearest' unless set).
   */
  scrollIntoView(arg) {
    const options =
      typeof arg === 'object' && arg !== null
        ? arg
        : { block: arg === false ? 'end' : 'start' };
    native.scrollIntoView(
      this.#id,
      scrollAlignment(options.block ?? 'start'),
      scrollAlignment(options.inline ?? 'nearest'),
      scrollBehavior(options.behavior),
    );
  }

  #expect(type, what) {
    if (this.#type !== type) {
      throw new TypeError(`${what} belongs to ${type} nodes`);
    }
  }

  /** What the node is to assistive technology; assigning replaces it. */
  get accessibility() {
    return this.#accessibility;
  }

  set accessibility(value) {
    const normalized = normalizeAccessibility(value);
    this.#accessibility = freezeAccessibility(value ?? {});
    native.setAccessibility(this.#id, normalized);
  }

  /**
   * Where assistive technology reads the node, in place of its parent (null:
   * its parent): content a portal shows elsewhere than where it belongs.
   */
  get accessibilityParent() {
    return this.#accessibilityParent;
  }

  set accessibilityParent(value) {
    if (value !== null && value !== undefined)
      expectNode(value, 'accessibilityParent');
    const parent = value ?? null;
    native.setAccessibilityParent(this.#id, parent?.#id ?? 0);
    this.#accessibilityParent = parent;
  }

  /**
   * The name developer tools (DevTools, Soundor Driver) find the node by;
   * empty for none. Not shown, nor read to assistive technology.
   */
  get debugId() {
    return this.#debugId;
  }

  set debugId(value) {
    const debugId = String(value ?? '');
    if (debugId.length > 128)
      throw new RangeError('debugId is at most 128 characters');
    native.setDebugId(this.#id, debugId);
    this.#debugId = debugId;
  }

  /** Whether the node takes focus when pressed or tabbed to. */
  get focusable() {
    return this.#focusable;
  }

  set focusable(value) {
    this.#focusable = Boolean(value);
    native.setFocusable(this.#id, this.#focusable);
  }

  /**
   * Whether Tab and Shift+Tab stop at the node when it is focusable; true
   * by default. False keeps it focusable by a press or focus() only.
   */
  get tabStop() {
    return this.#tabStop;
  }

  set tabStop(value) {
    this.#tabStop = Boolean(value);
    native.setTabStop(this.#id, this.#tabStop);
  }

  get focused() {
    return native.focused() === this.#id;
  }

  /**
   * Whether it has focus and should show it, as CSS's :focus-visible:
   * focus a pointer press moved is not shown, unless a key is pressed after.
   */
  get focusVisible() {
    return this.focused && native.focusVisible();
  }

  focus() {
    native.focus(this.#id);
  }

  blur() {
    if (this.focused) native.focus(0);
  }

  /**
   * Locks the pointer pressing this node (or a node in it) to it for the
   * press: hidden, not stopped by the screen's edges, its events at the
   * position the lock began, with movementX/Y saying how far it moved. Ends
   * with the release or exitPointerLock(); the pointer shows again where it
   * began. Rejects when no mouse or pen is pressing the node.
   */
  requestPointerLock() {
    if (native.requestPointerLock(this.#id)) return Promise.resolve();
    return Promise.reject(
      new DOMException(
        'requestPointerLock(): no press of this node to lock',
        'NotAllowedError',
      ),
    );
  }

  appendChild(child) {
    return this.insertBefore(child, null);
  }

  insertBefore(child, before) {
    expectNode(child, 'child');
    if (before !== null && before !== undefined) expectNode(before, 'before');
    native.insertChild(this.#id, child.#id, before?.#id ?? 0);
    if (child === before) return child;
    if (!this.isConnected) gestures.cancelWithin(child);
    if (child.#parent !== null) {
      const siblings = child.#parent.#children;
      siblings.splice(siblings.indexOf(child), 1);
    }
    const index = before ? this.#children.indexOf(before) : -1;
    if (index < 0) this.#children.push(child);
    else this.#children.splice(index, 0, child);
    child.#parent = this;
    return child;
  }

  removeChild(child) {
    expectNode(child, 'child');
    gestures.cancelWithin(child);
    native.removeChild(this.#id, child.#id);
    this.#children.splice(this.#children.indexOf(child), 1);
    child.#parent = null;
    return child;
  }

  /** Removes the node from its parent, if it has one. */
  remove() {
    this.#parent?.removeChild(this);
  }

  contains(other) {
    for (let node = other; node; node = node.#parent) {
      if (node === this) return true;
    }
    return false;
  }

  /** The laid-out box relative to the parent's. */
  get layout() {
    return native.frame(this.#id);
  }

  /** Submit native timing animation descriptions in one operation. */
  animate(keyframes, options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options))
      throw new TypeError('animation options must be an object');
    const targets = new Set();
    const frames = Array.isArray(keyframes)
      ? animationFrames(keyframes)
      : serializeAnimation(keyframes, targets);
    const timing = Object.freeze({
      ...(Array.isArray(frames) ? {} : frames.options),
      ...options,
    });
    const id = native.animate(this.#id, frames, timing);
    return new UiAnimation(CONSTRUCTING, this, id, frames, timing, [
      ...targets,
    ]);
  }

  /** Presented bounds relative to the view (zero when not connected). */
  getBoundingClientRect() {
    return native.bounds(this.#id);
  }

  [eventParent]() {
    return this.#parent;
  }

  static {
    // ResizeObserver: a node's id, and its depth for the order it tells in.
    setNodeResolver((value) => {
      if (!(value instanceof UiNode)) return null;
      let depth = 1;
      for (let node = value.#parent; node !== null; node = node.#parent)
        ++depth;
      return { id: value.#id, depth };
    });
    setSourceResolver((value) => {
      if (!(value instanceof UiNode)) return null;
      if (value.#type === 'canvas')
        return {
          kind: 'canvas',
          id: value.#id,
          width: value.#canvasWidth,
          height: value.#canvasHeight,
        };
      if (value.#type === 'image')
        return { kind: 'image', asset: value.#source };
      return null;
    });
    internals = {
      id: (node) => node.#id,
      setFocusableState(node, value) {
        node.#focusable = value;
      },
    };
  }
}

function create(type) {
  const node = new UiNode(
    CONSTRUCTING,
    type,
    native.createNode(TYPES.indexOf(type)),
  );
  released.register(node, internals.id(node));
  return node;
}

/** A new, detached view: a box laid out with flexbox. */
export function createView(style) {
  const node = create('view');
  if (style !== undefined) node.style = style;
  return node;
}

/** A new, detached text node. */
export function createText(text = '', style) {
  const node = create('text');
  if (text !== '') node.text = text;
  if (style !== undefined) node.style = style;
  return node;
}

/** A new, detached image showing a bundled asset. */
export function createImage(source = '', style) {
  const node = create('image');
  if (source !== '') node.source = source;
  if (style !== undefined) node.style = style;
  return node;
}

/** A new SVG layout leaf. Its vector shapes never create UI/Yoga nodes. */
export function createSvg(style) {
  const node = create('svg');
  if (style !== undefined) node.style = style;
  return node;
}

/** A new, detached single-line text input. It is focusable. */
export function createTextInput(options = {}) {
  const node = create('input');
  internals.setFocusableState(node, true);
  if (options.value !== undefined) node.value = options.value;
  if (options.placeholder !== undefined) node.placeholder = options.placeholder;
  if (options.style !== undefined) node.style = options.style;
  return node;
}

/**
 * A new, detached canvas: pixels code draws with getContext('2d'), 300 by
 * 150 until its width and height say otherwise. Its box is that size in
 * logical pixels unless its style sizes it.
 */
export function createCanvas(style) {
  const node = create('canvas');
  if (style !== undefined) node.style = style;
  return node;
}

export {
  CanvasGradient,
  CanvasPattern,
  CanvasRenderingContext2D,
  ImageData,
  TextMetrics,
} from 'soundor:internal/ui/canvas';
export { WebGL2RenderingContext } from 'soundor:internal/ui/webgl';

/** The view's root node; it always fills the view. */
export const root = new UiNode(CONSTRUCTING, 'view', native.rootId);

/**
 * The view's overlay layer: a second root that fills the view, drawn over
 * root and everything in it and hit first, letting pointer events through
 * where nothing in it takes them.
 */
export const overlayRoot = new UiNode(CONSTRUCTING, 'view', native.overlayId);

/** A view size from native, frozen, its safe area too. */
function frozenSize(size) {
  size.safeArea = Object.freeze(size.safeArea);
  return Object.freeze(size);
}

/** The latest viewSize(); replaced (never changed) when the size changes. */
let currentSize = frozenSize(native.size());

/**
 * The view's size in logical pixels, device pixels per logical pixel, and
 * its safe area. The same frozen object until one of them changes, so it
 * works as a store snapshot (e.g. React's
 * useSyncExternalStore(subscribeViewSize, viewSize)).
 */
export function viewSize() {
  const size = native.size();
  const safe = size.safeArea;
  const known = currentSize.safeArea;
  if (
    size.width !== currentSize.width ||
    size.height !== currentSize.height ||
    size.scale !== currentSize.scale ||
    safe.x !== known.x ||
    safe.y !== known.y ||
    safe.width !== known.width ||
    safe.height !== known.height
  )
    currentSize = frozenSize(size);
  return currentSize;
}

const sizeListeners = new Set();

/**
 * Calls `listener` with the new viewSize() once whenever the view's size,
 * scale or safe area changes (not every frame), before the view is drawn at
 * it. Returns an unsubscribe function.
 */
export function subscribeViewSize(listener) {
  if (typeof listener !== 'function')
    throw new TypeError('subscribeViewSize() expects a function');
  const entry = { listener };
  sizeListeners.add(entry);
  return () => {
    sizeListeners.delete(entry);
  };
}

/** Calls each listener of `listeners` with `value`, reporting what throws. */
function tell(listeners, value) {
  for (const { listener } of [...listeners]) {
    try {
      listener(value);
    } catch (error) {
      reportError(error);
    }
  }
}

/** The size subscribers were last told of (viewSize() may be newer). */
let notifiedSize = currentSize;

native.setViewSizeListener(() => {
  const size = viewSize();
  if (size === notifiedSize) return;
  notifiedSize = size;
  tell(sizeListeners, size);
});

/** Whether the backend is showing the editor. */
export function isVisible() {
  return native.isVisible();
}
const visibilityListeners = new Set();
export function subscribeVisibility(listener) {
  if (typeof listener !== 'function')
    throw new TypeError('subscribeVisibility() expects a function');
  const entry = { listener };
  visibilityListeners.add(entry);
  return () => {
    visibilityListeners.delete(entry);
  };
}
native.setVisibilityListener(() => {
  tell(visibilityListeners, isVisible());
});

/** Whether keyboard focus is within the editor. */
export function isFocused() {
  return native.isFocused();
}
const focusListeners = new Set();
export function subscribeFocus(listener) {
  if (typeof listener !== 'function')
    throw new TypeError('subscribeFocus() expects a function');
  const entry = { listener };
  focusListeners.add(entry);
  return () => {
    focusListeners.delete(entry);
  };
}
native.setFocusListener(() => {
  tell(focusListeners, isFocused());
});

/** The latest editorSize(); replaced (never changed) when it changes. */
let currentEditorSize = Object.freeze(native.editorSize());

/**
 * The actual size of the editor the view is shown in, in its logical pixels,
 * and whether requestEditorSize() can change it. The same frozen object
 * until either changes, so it works as a store snapshot.
 */
export function editorSize() {
  const size = native.editorSize();
  if (
    size.width !== currentEditorSize.width ||
    size.height !== currentEditorSize.height ||
    size.resizable !== currentEditorSize.resizable
  )
    currentEditorSize = Object.freeze(size);
  return currentEditorSize;
}

/** One side of a size requestEditorSize() is asked for, checked and whole. */
function requestedSide(value, name) {
  if (typeof value !== 'number')
    throw new TypeError(
      `requestEditorSize(): ${name} must be a number, got ${describe(value)}`,
    );
  if (!Number.isFinite(value))
    throw new RangeError(
      `requestEditorSize(): ${name} must be a finite number, got ${value}`,
    );
  return Math.round(value);
}

/**
 * Asks for the editor to be `width`×`height` logical pixels (rounded to
 * whole ones; any finite size, held to its limits). Returns the size asked
 * of the host, or null where the editor's size cannot be asked for
 * (editorSize().resizable). The host resizes it later, or not, as it
 * decides: subscribeEditorSize() says what it got.
 */
export function requestEditorSize(width, height) {
  const w = requestedSide(width, 'width');
  const h = requestedSide(height, 'height');
  const asked = native.requestEditorSize(w, h);
  return asked === null
    ? null
    : Object.freeze({ width: asked.width, height: asked.height });
}

const editorSizeListeners = new Set();

/**
 * Calls `listener` with the new editorSize() once whenever the editor's
 * size changes, whoever changed it. Returns an unsubscribe function.
 */
export function subscribeEditorSize(listener) {
  if (typeof listener !== 'function')
    throw new TypeError('subscribeEditorSize() expects a function');
  const entry = { listener };
  editorSizeListeners.add(entry);
  return () => {
    editorSizeListeners.delete(entry);
  };
}

/** The editor size subscribers were last told of. */
let notifiedEditorSize = currentEditorSize;

native.setEditorSizeListener(() => {
  const size = editorSize();
  if (size === notifiedEditorSize) return;
  notifiedEditorSize = size;
  tell(editorSizeListeners, size);
});

/** Ends the pointer lock, if any: the pointer shows again where it began. */
export function exitPointerLock() {
  native.exitPointerLock();
}

/**
 * Has assistive technology speak `message`, which is no element's label or
 * value: what an action did ("Preset copied"). Polite (the default) waits
 * for what it is saying; assertive interrupts it.
 */
export function announce(message, options = {}) {
  expectType(message, 'string', 'message');
  if (typeof options !== 'object' || options === null)
    throw new TypeError(
      `announce options must be an object, got ${describe(options)}`,
    );
  const priority = options.priority ?? 'polite';
  if (priority !== 'polite' && priority !== 'assertive')
    throw new TypeError(
      `announce: priority must be 'polite' or 'assertive', got ${describe(priority)}`,
    );
  native.announce(message, priority === 'assertive');
}

/** The node holding the pointer lock, if any. */
export function pointerLockNode() {
  return nodeById(native.pointerLock());
}

/** The node that has keyboard focus, if any. */
export function focusedNode() {
  return nodes.get(native.focused())?.deref() ?? null;
}

/** The system clipboard's text (navigator.clipboard's shape). */
export const clipboard = Object.freeze({
  readText: async () => native.readClipboard(),
  writeText: async (text) => {
    await native.writeClipboard(String(text));
  },
});

/** A value in an error message: strings quoted, numbers as they are. */
function shown(value) {
  if (typeof value === 'string') return `'${value}'`;
  return typeof value === 'number' ? String(value) : describe(value);
}

/**
 * Makes a bundled font file (`import inter from './Inter.ttf'`) a face of
 * `family`, at `descriptors.weight` (400) and `descriptors.style` ('normal'),
 * as CSS's @font-face does: text in that family is set in its registered
 * faces only, the closest one to its weight and style. Text already laid out
 * is laid out again. Resolves once the font is ready; rejects if the file is
 * not a font.
 */
export function registerFont(family, source, descriptors = {}) {
  if (typeof family !== 'string' || family === '')
    throw new TypeError(
      `registerFont(): family must be a non-empty string, got ${shown(family)}`,
    );
  if (typeof source !== 'string' || source === '')
    throw new TypeError(
      `registerFont(): source must be a bundled font (import font from './font.ttf'), got ${shown(source)}`,
    );
  if (descriptors === null || typeof descriptors !== 'object')
    throw new TypeError(
      `registerFont(): descriptors must be an object, got ${shown(descriptors)}`,
    );
  const raw = descriptors.weight ?? 400;
  const weight =
    raw === 'normal'
      ? 400
      : raw === 'bold'
        ? 700
        : typeof raw === 'number' || typeof raw === 'string'
          ? Number(raw)
          : Number.NaN;
  if (!(weight >= 1 && weight <= 1000))
    throw new TypeError(
      `registerFont(): weight must be a weight from 1 to 1000, 'normal' or 'bold', got ${shown(raw)}`,
    );
  const style = descriptors.style ?? 'normal';
  if (style !== 'normal' && style !== 'italic')
    throw new TypeError(
      `registerFont(): style must be 'normal' or 'italic', got ${shown(style)}`,
    );
  const error = native.registerFont(
    family,
    source,
    Math.trunc(weight),
    style === 'italic',
  );
  return error === undefined
    ? Promise.resolve()
    : Promise.reject(new Error(`registerFont(): ${error}`));
}

const gestures = new LongPresses();

/**
 * Makes `node` pressable: press with the primary button (released over it)
 * or, when focused, with Enter or Space; hold it for a long press. Reports
 * the pressed, hovered, focused and focus-visible state as it changes.
 * Returns a function that undoes it.
 */
export function pressable(node, handlers = {}) {
  expectNode(node, 'node');
  const state = {
    pressed: false,
    hovered: false,
    focused: node.focused,
    focusVisible: node.focusVisible,
  };
  const update = (change) => {
    const next = { ...state, ...change };
    if (
      next.pressed === state.pressed &&
      next.hovered === state.hovered &&
      next.focused === state.focused &&
      next.focusVisible === state.focusVisible
    )
      return;
    Object.assign(state, next);
    handlers.onStateChange?.({ ...state });
  };
  const controller = new AbortController();
  const { signal } = controller;
  const on = (type, listener) =>
    node.addEventListener(type, listener, { signal });

  if (handlers.delayLongPress !== undefined)
    signal.addEventListener(
      'abort',
      gestures.setDelay(node, handlers.delayLongPress),
    );

  on('pointerdown', (event) => {
    if (event.button !== 0) return;
    update({ pressed: true });
    handlers.onPressIn?.(event);
  });
  if (handlers.onLongPress !== undefined)
    on('longpress', (event) => {
      if (event.pointerType !== '')
        native.suppressPointerClick(event.pointerId);
      handlers.onLongPress(event);
    });
  on('pointerup', (event) => {
    if (!state.pressed) return;
    update({ pressed: false });
    handlers.onPressOut?.(event);
  });
  on('pointercancel', (event) => {
    if (!state.pressed) return;
    update({ pressed: false });
    handlers.onPressOut?.(event);
  });
  on('click', (event) => {
    // A long press is not also a press.
    handlers.onPress?.(event);
  });
  on('pointerenter', (event) => {
    update({ hovered: true });
    handlers.onHoverIn?.(event);
  });
  on('pointerleave', (event) => {
    update({ hovered: false });
    handlers.onHoverOut?.(event);
  });
  on('focus', (event) =>
    update({ focused: true, focusVisible: event.focusVisible }),
  );
  on('blur', () => update({ focused: false, focusVisible: false }));
  on('focusvisiblechange', (event) =>
    update({ focusVisible: event.focusVisible }),
  );
  // Assistive technology presses without the pointer or the keyboard.
  on('accessibilityaction', (event) => {
    if (event.target !== node || event.defaultPrevented) return;
    if (event.actionName === 'activate') {
      event.preventDefault();
      handlers.onPress?.(event);
    }
  });
  on('keydown', (event) => {
    if (event.target !== node || event.repeat) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    handlers.onPress?.(event);
  });
  node.focusable = true;
  return () => controller.abort();
}

// ── Events ───────────────────────────────────────────────────────────────────

const SHIFT = 1;
const CONTROL = 2;
const ALT = 4;
const META = 8;

class ModifierEvent extends Event {
  #modifiers;

  constructor(type, init = {}) {
    super(type, init);
    this.#modifiers =
      (init.shiftKey ? SHIFT : 0) |
      (init.ctrlKey ? CONTROL : 0) |
      (init.altKey ? ALT : 0) |
      (init.metaKey ? META : 0);
  }

  get shiftKey() {
    return (this.#modifiers & SHIFT) !== 0;
  }
  get ctrlKey() {
    return (this.#modifiers & CONTROL) !== 0;
  }
  get altKey() {
    return (this.#modifiers & ALT) !== 0;
  }
  get metaKey() {
    return (this.#modifiers & META) !== 0;
  }

  getModifierState(key) {
    switch (key) {
      case 'Shift':
        return this.shiftKey;
      case 'Control':
        return this.ctrlKey;
      case 'Alt':
        return this.altKey;
      case 'Meta':
        return this.metaKey;
      default:
        return false;
    }
  }
}

export class PointerEvent extends ModifierEvent {
  #init;

  constructor(type, init = {}) {
    super(type, init);
    this.#init = {
      clientX: init.clientX ?? 0,
      clientY: init.clientY ?? 0,
      offsetX: init.offsetX ?? 0,
      offsetY: init.offsetY ?? 0,
      screenX: init.screenX ?? init.clientX ?? 0,
      screenY: init.screenY ?? init.clientY ?? 0,
      movementX: init.movementX ?? 0,
      movementY: init.movementY ?? 0,
      button: init.button ?? 0,
      buttons: init.buttons ?? 0,
      pointerId: init.pointerId ?? 0,
      pointerType: init.pointerType ?? '',
      pressure: init.pressure ?? 0,
      isPrimary: init.isPrimary ?? false,
      relatedTarget: init.relatedTarget ?? null,
      detail: init.detail ?? 0,
    };
  }

  /**
   * click and dblclick: which click of a series this is, as the platform
   * counts them (1 a single click, 2 the second of a double click); 0 for
   * other events.
   */
  get detail() {
    return this.#init.detail;
  }
  /** Relative to the view's top-left corner, in logical pixels. */
  get pageX() {
    return this.#init.clientX;
  }
  get pageY() {
    return this.#init.clientY;
  }
  /** Relative to the target's box, in logical pixels. */
  get locationX() {
    return this.#init.offsetX;
  }
  get locationY() {
    return this.#init.offsetY;
  }
  /** pageX and pageY, by their Web names. */
  get clientX() {
    return this.#init.clientX;
  }
  get clientY() {
    return this.#init.clientY;
  }
  get x() {
    return this.#init.clientX;
  }
  get y() {
    return this.#init.clientY;
  }
  /** locationX and locationY, by their Web names. */
  get offsetX() {
    return this.#init.offsetX;
  }
  get offsetY() {
    return this.#init.offsetY;
  }
  /**
   * Where the pointer is on the screen, in the editor's logical pixels (the
   * units of editorSize()): unlike clientX/Y, these do not change as the
   * editor's size, or the zoom of an editor that scales, does.
   */
  get screenX() {
    return this.#init.screenX;
  }
  get screenY() {
    return this.#init.screenY;
  }
  /**
   * How far the pointer moved since its previous event, in logical pixels;
   * also while locked, when clientX/Y stay where the lock began.
   */
  get movementX() {
    return this.#init.movementX;
  }
  get movementY() {
    return this.#init.movementY;
  }
  get button() {
    return this.#init.button;
  }
  get buttons() {
    return this.#init.buttons;
  }
  get pointerId() {
    return this.#init.pointerId;
  }
  get pointerType() {
    return this.#init.pointerType;
  }
  get pressure() {
    return this.#init.pressure;
  }
  get isPrimary() {
    return this.#init.isPrimary;
  }
  get relatedTarget() {
    return this.#init.relatedTarget;
  }
}

export class WheelEvent extends PointerEvent {
  #deltaX;
  #deltaY;
  #deltaMode;

  constructor(type, init = {}) {
    super(type, init);
    this.#deltaX = init.deltaX ?? 0;
    this.#deltaY = init.deltaY ?? 0;
    this.#deltaMode = init.deltaMode ?? 0;
  }

  get deltaX() {
    return this.#deltaX;
  }
  get deltaY() {
    return this.#deltaY;
  }
  get deltaZ() {
    return 0;
  }
  /** 0: pixels, 1: lines. */
  get deltaMode() {
    return this.#deltaMode;
  }
}
WheelEvent.DOM_DELTA_PIXEL = 0;
WheelEvent.DOM_DELTA_LINE = 1;
WheelEvent.DOM_DELTA_PAGE = 2;

export class KeyboardEvent extends ModifierEvent {
  #key;
  #code;
  #repeat;

  constructor(type, init = {}) {
    super(type, init);
    this.#key = init.key ?? '';
    this.#code = init.code ?? '';
    this.#repeat = Boolean(init.repeat);
  }

  get key() {
    return this.#key;
  }
  get code() {
    return this.#code;
  }
  get repeat() {
    return this.#repeat;
  }
}

export class FocusEvent extends Event {
  #relatedTarget;
  #focusVisible;

  constructor(type, init = {}) {
    super(type, init);
    this.#relatedTarget = init.relatedTarget ?? null;
    this.#focusVisible = Boolean(init.focusVisible);
  }

  get relatedTarget() {
    return this.#relatedTarget;
  }

  /** Whether the target shows its focus now (UiNode.focusVisible). */
  get focusVisible() {
    return this.#focusVisible;
  }
}

export class InputEvent extends Event {
  #data;
  #inputType;

  constructor(type, init = {}) {
    super(type, init);
    this.#data = init.data ?? null;
    this.#inputType = init.inputType ?? '';
  }

  get data() {
    return this.#data;
  }
  get inputType() {
    return this.#inputType;
  }
}

/** An action assistive technology asks of a node (`accessibilityaction`). */
export class AccessibilityActionEvent extends Event {
  #actionName;
  #value;

  constructor(type, init = {}) {
    super(type, init);
    this.#actionName = String(init.actionName ?? '');
    this.#value = init.value;
  }

  /** 'activate', 'increment', 'setValue'... or a custom action's name. */
  get actionName() {
    return this.#actionName;
  }
  /** setValue: the value asked for (a number, or an input's text). */
  get value() {
    return this.#value;
  }
}

/** By the native event type: [name, class, bubbles, cancelable]. */
const EVENT_TYPES = [
  ['pointerdown', PointerEvent, true, true],
  ['pointermove', PointerEvent, true, true],
  ['pointerup', PointerEvent, true, true],
  ['pointercancel', PointerEvent, true, false],
  ['pointerenter', PointerEvent, false, false],
  ['pointerleave', PointerEvent, false, false],
  ['click', PointerEvent, true, true],
  ['wheel', WheelEvent, true, true],
  ['keydown', KeyboardEvent, true, true],
  ['keyup', KeyboardEvent, true, true],
  ['beforeinput', InputEvent, true, true],
  ['focus', FocusEvent, false, false],
  ['blur', FocusEvent, false, false],
  ['scroll', Event, false, false],
  ['contextmenu', PointerEvent, true, true],
  ['accessibilityaction', AccessibilityActionEvent, true, true],
  ['focusvisiblechange', FocusEvent, false, false],
  ['dblclick', PointerEvent, true, true],
  ['longpress', PointerEvent, true, true],
];

// ── Text editing: the default actions of an input's events ─────────────────

/** Where the value was when the input last reported a change. */
const committed = new WeakMap();

const isLowSurrogate = (code) => code >= 0xdc00 && code <= 0xdfff;

/** The code point boundary before `i`. */
function previousIndex(text, i) {
  if (i <= 0) return 0;
  return i >= 2 && isLowSurrogate(text.charCodeAt(i - 1)) ? i - 2 : i - 1;
}

/** The code point boundary after `i`. */
function nextIndex(text, i) {
  if (i >= text.length) return text.length;
  return isLowSurrogate(text.charCodeAt(i + 1)) ? i + 2 : i + 1;
}

/** Where a word-wise move from `from` lands: back (step -1) or forward. */
function wordBoundary(text, from, step) {
  let i = from;
  if (step < 0) {
    while (i > 0 && /\s/.test(text[i - 1])) i--;
    while (i > 0 && /\S/.test(text[i - 1])) i--;
  } else {
    while (i < text.length && /\s/.test(text[i])) i++;
    while (i < text.length && /\S/.test(text[i])) i++;
  }
  return i;
}

function edit(input, text, caret, inputType, data = null) {
  input.text = text;
  input.setSelectionRange(caret, caret);
  input.dispatchEvent(
    trustEvent(new InputEvent('input', { bubbles: true, inputType, data })),
  );
}

function commit(input) {
  if (committed.get(input) === input.value) return;
  committed.set(input, input.value);
  input.dispatchEvent(trustEvent(new Event('change', { bubbles: true })));
}

function replaceSelection(input, data, inputType) {
  const text = input.value;
  const start = input.selectionStart;
  edit(
    input,
    text.slice(0, start) + data + text.slice(input.selectionEnd),
    start + data.length,
    inputType,
    data,
  );
}

/** keydown on a focused input; returns whether it did something. */
function editKey(input, event) {
  const text = input.value;
  const { selectionStart: start, selectionEnd: end } = input;
  const selection = native.selection(internals.id(input));
  const command = event.ctrlKey || event.metaKey;
  const byWord = event.ctrlKey || event.altKey;
  const move = (to) => {
    const target = Math.max(0, Math.min(to, text.length));
    if (event.shiftKey)
      native.setSelection(internals.id(input), selection.anchor, target);
    else input.setSelectionRange(target, target);
    return true;
  };
  switch (event.key) {
    case 'ArrowLeft':
      if (event.metaKey) return move(0);
      if (!event.shiftKey && start !== end) return move(start);
      return move(
        byWord
          ? wordBoundary(text, selection.focus, -1)
          : previousIndex(text, selection.focus),
      );
    case 'ArrowRight':
      if (event.metaKey) return move(text.length);
      if (!event.shiftKey && start !== end) return move(end);
      return move(
        byWord
          ? wordBoundary(text, selection.focus, 1)
          : nextIndex(text, selection.focus),
      );
    case 'Home':
    case 'ArrowUp':
      return move(0);
    case 'End':
    case 'ArrowDown':
      return move(text.length);
    case 'Backspace':
      if (start !== end) replaceSelection(input, '', 'deleteContentBackward');
      else if (start > 0) {
        const from = byWord
          ? wordBoundary(text, start, -1)
          : previousIndex(text, start);
        edit(
          input,
          text.slice(0, from) + text.slice(start),
          from,
          'deleteContentBackward',
        );
      }
      return true;
    case 'Delete':
      if (start !== end) replaceSelection(input, '', 'deleteContentForward');
      else if (start < text.length) {
        const to = byWord
          ? wordBoundary(text, start, 1)
          : nextIndex(text, start);
        edit(
          input,
          text.slice(0, start) + text.slice(to),
          start,
          'deleteContentForward',
        );
      }
      return true;
    case 'Enter':
      commit(input);
      return true;
    case 'Escape':
      return false;
  }
  if (command && !event.altKey) {
    switch (event.key.toLowerCase()) {
      case 'a':
        input.select();
        return true;
      case 'c':
        if (start !== end) native.writeClipboard(text.slice(start, end));
        return true;
      case 'x':
        if (start !== end) {
          native.writeClipboard(text.slice(start, end));
          replaceSelection(input, '', 'deleteByCut');
        }
        return true;
      case 'v': {
        const paste = (value) => {
          const pasted = value.replace(/[\r\n]+/g, ' ');
          if (pasted !== '') replaceSelection(input, pasted, 'insertFromPaste');
        };
        const pending = native.readClipboard();
        if (typeof pending === 'string') paste(pending);
        else
          pending.then((value) => {
            if (
              input.isConnected &&
              input.focused &&
              input.value === text &&
              input.selectionStart === start &&
              input.selectionEnd === end
            )
              paste(value);
          });
        return true;
      }
    }
  }
  // Characters arrive as text (beforeinput) next.
  return false;
}

/**
 * The runtime's own response to an accessibility action plugin code left
 * alone: focus, and an input's text. Returns whether it did something.
 */
function accessibilityDefault(target, event) {
  switch (event.actionName) {
    case 'focus':
      target.focus();
      return target.focused;
    case 'blur':
      if (!target.focused) return false;
      target.blur();
      return true;
    case 'activate':
      // Activating an input is starting to edit it.
      if (target.type !== 'input' || !target.focusable) return false;
      target.focus();
      return target.focused;
    case 'setValue': {
      if (target.type !== 'input' || typeof event.value !== 'string')
        return false;
      const text = event.value.replace(/[\r\n]+/g, ' ');
      edit(target, text, text.length, 'insertReplacementText', text);
      commit(target);
      return true;
    }
  }
  return false;
}

/** Runs the default action of a dispatched event; returns whether it did. */
function defaultAction(target, event) {
  if (event.type === 'accessibilityaction')
    return accessibilityDefault(target, event);
  if (target.type !== 'input') return false;
  const id = internals.id(target);
  switch (event.type) {
    case 'keydown':
      return editKey(target, event);
    case 'beforeinput':
      replaceSelection(target, event.data ?? '', 'insertText');
      return true;
    // Placing the caret is not "handling" the press: the input still takes
    // focus from it.
    case 'pointerdown': {
      if (event.button !== 0) return false;
      const offset = native.offsetAt(id, event.offsetX, event.offsetY);
      if (event.shiftKey)
        native.setSelection(id, native.selection(id).anchor, offset);
      else native.setSelection(id, offset, offset);
      return false;
    }
    case 'pointermove':
      if ((event.buttons & 1) !== 0)
        native.setSelection(
          id,
          native.selection(id).anchor,
          native.offsetAt(id, event.offsetX, event.offsetY),
        );
      return false;
    case 'focus':
      if (!committed.has(target)) committed.set(target, target.value);
      return false;
    case 'blur':
      commit(target);
      return false;
  }
  return false;
}

const nodeById = (id) => (id === 0 ? null : (nodes.get(id)?.deref() ?? null));

native.setListener((type, targetId, data) => {
  const target = nodeById(targetId);
  const kind = EVENT_TYPES[type];
  if (target === null || kind === undefined) return false;
  const [name, EventClass, bubbles, cancelable] = kind;
  const event = new EventClass(name, {
    bubbles,
    cancelable,
    composed: true,
    shiftKey: (data.modifiers & SHIFT) !== 0,
    ctrlKey: (data.modifiers & CONTROL) !== 0,
    altKey: (data.modifiers & ALT) !== 0,
    metaKey: (data.modifiers & META) !== 0,
    clientX: data.x,
    clientY: data.y,
    offsetX: data.offsetX,
    offsetY: data.offsetY,
    screenX: data.screenX,
    screenY: data.screenY,
    movementX: data.movementX,
    movementY: data.movementY,
    button: data.button,
    buttons: data.buttons,
    pointerId: data.pointerId,
    pointerType: data.pointerType,
    pressure: data.pressure,
    detail: data.detail,
    isPrimary: data.pointerType !== '',
    deltaX: data.deltaX,
    deltaY: data.deltaY,
    deltaMode: data.deltaMode,
    key: data.key,
    code: data.code,
    repeat: data.repeat,
    data: data.data,
    inputType: 'insertText',
    relatedTarget: nodeById(data.related),
    focusVisible: data.focusVisible,
    actionName: data.action,
    value: data.value,
  });
  trustEvent(event);
  switch (name) {
    case 'pointermove':
      gestures.move(event.pointerId, event.pageX, event.pageY, event.buttons);
      break;
    case 'pointerdown':
    case 'pointerup':
    case 'pointercancel':
      gestures.cancel(event.pointerId);
      break;
    case 'scroll':
      gestures.cancelWithin(target);
      break;
  }
  target.dispatchEvent(event);
  if (event.defaultPrevented) return true;
  if (
    name === 'pointerdown' &&
    canHold(target, event.button, event.buttons, event.pointerType)
  ) {
    gestures.start(event.pointerId, target, event.pageX, event.pageY, () => {
      // Still this pointer's press, on a node that takes input (unlocked).
      const available = () =>
        native.canLongPress(internals.id(target), event.pointerId);
      if (!available()) return;
      const send = (type) =>
        target.dispatchEvent(trustEvent(new PointerEvent(type, event)));
      if (longPressed(event.pointerType, send, available))
        native.suppressPointerClick(event.pointerId);
    });
  }
  return defaultAction(target, event);
});
