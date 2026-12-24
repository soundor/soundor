import { resolveEnvironment } from '@soundor/core';
import {
  createMidi,
  decodeMidi,
  type MidiMessage,
  type MidiEvent,
} from '@soundor/core/midi';
import { Presets, savedPresetSelection } from '@soundor/core/presets';
import {
  StateHistory,
  StateStore,
  readSnapshot,
  restoreSnapshot,
  stateJson,
  type PresetBehavior,
  type RestoreReport,
  type SoundorDocument,
} from '@soundor/core/state';

import { version as runtimeVersion } from '../package.json';
import { TestAnimation } from './animation';
import { VirtualClock } from './clock';
import {
  openedFiles,
  openFilesOptions,
  saveFileOptions,
  type OpenedTestFile,
  type OpenFilesAnswer,
  type SavedTestFile,
  type SaveFileAnswer,
} from './file-windows';
import { Listeners } from './listeners';
import { TestNode, TestEvent } from './node';
import { createParameterStore, setParameterAsHost } from './parameters';
import { TestPresetFiles } from './preset-files';
import { semanticTree, semanticSnapshot, type SemanticNode } from './semantics';
import {
  MemoryStorage,
  type RuntimeOptions,
  type HostSnapshot,
  type HostEnvironment,
  type EditorInit,
  type EditorSize,
  type ViewRect,
  type ViewSize,
  type ViewSizeInit,
} from './services';
import type {
  AnimationDescription,
  AnimationKeyframe,
  AnimationOptions,
  NodeType,
  Style,
} from './types';

function createPointerState(isPrimary?: boolean) {
  return {
    target: null as TestNode | null,
    down: null as TestNode | null,
    buttons: 0,
    type: 'mouse',
    locked: null as TestNode | null,
    clicks: 1,
    ...(isPrimary === undefined ? {} : { isPrimary }),
  };
}

export class TestRuntime {
  private readonly midiInput: MidiMessage[] = [];
  private readonly midiBridge = createMidi({
    send: (bytes) => {
      this.assertActive();
      if (this.midiInput.length === 1024) return 'full';
      // Store decoded messages, preserving Note On zero and integer values.
      this.midiInput.push(decodeMidi(bytes));
      return 'sent';
    },
    observe: () => {},
    reportError: (error) => {
      throw error;
    },
  });
  readonly midi = this.midiBridge.midi;
  /** UI messages accepted since the last drain. No audio processor is simulated. */
  takeMidiMessages(): MidiMessage[] {
    return this.midiInput.splice(0);
  }
  /** Explicit processor publications supplied by a test. */
  emitMidi(events: readonly MidiEvent[], reset = false, dropped = 0): void {
    this.assertActive();
    if (events.length > 1024)
      throw new RangeError('MIDI: batch capacity is 1024');
    this.midiBridge.receive({ events, reset, dropped });
  }
  nextId = 1;
  readonly nodes = new Map<number, TestNode>();
  readonly clock = new VirtualClock();
  /** Live ownership: running, paused, or a retained forward fill. */
  readonly animations = new Set<TestAnimation>();
  readonly activeAnimations = new Set<TestAnimation>();
  private readonly animationsByNode = new Map<TestNode, Set<TestAnimation>>();
  animationSamples = 0;
  readonly pressables = new Map<TestNode, Record<string, unknown>>();
  readonly root: TestNode;
  readonly overlayRoot: TestNode;
  readonly history = new StateHistory();
  readonly state: StateStore;
  readonly presets: Presets;
  /** The user's preset files, in memory. */
  readonly presetFiles: TestPresetFiles;
  readonly parameters: ReturnType<typeof createParameterStore>;
  readonly storage = new MemoryStorage(() => this.assertActive());
  readonly plugin: Readonly<{ id: string; name: string; version: string }>;
  /** The config's `schema.version`. */
  readonly schemaVersion: number;
  readonly environment: Readonly<HostEnvironment>;
  readonly env: ReturnType<typeof resolveEnvironment>;
  readonly native: Record<string, (...args: never[]) => unknown>;
  private readonly nativeMethods?: ReadonlySet<string>;
  private readonly nativeEvents?: ReadonlySet<string>;
  private readonly nativeEventListeners = new Map<string, Listeners<unknown>>();
  private readonly nativeStreamNames?: ReadonlySet<string>;
  private readonly nativeStreamStates = new Map<
    string,
    {
      value: unknown;
      sequence: number;
      listeners: Listeners<{ value: unknown; sequence: number }>;
    }
  >();
  private focused: TestNode | null = null;
  /**
   * Whether the focused node shows its focus, and whether the last input
   * was the keyboard's (or assistive technology's) rather than a pointer
   * press, as the native runtime decides.
   */
  private focusShown = false;
  private keyboardModality = true;
  private disposed = false;
  private readonly pendingScrolls = new Set<TestNode>();
  private reducedMotion = false;
  private hostState: HostSnapshot;
  private hostListeners = new Listeners<HostSnapshot>();
  private size: ViewSize;
  /** The safe area a test set; null: the whole view. */
  private safe: ViewRect | null = null;
  private sizeListeners = new Listeners<ViewSize>();
  private editor: EditorSize;
  private editorListeners = new Listeners<EditorSize>();
  private visibility = true;
  private visibilityListeners = new Listeners<boolean>();
  private editorFocused = false;
  private focusListeners = new Listeners<boolean>();
  private readonly editorPolicy: Required<
    Omit<EditorInit, 'width' | 'height' | 'resizable'>
  >;
  /** The sizes requestEditorSize() asked for, held to the limits. */
  private readonly editorRequests: { width: number; height: number }[] = [];
  /** The size the simulated host is about to give, if any. */
  private pendingEditorSize: { width: number; height: number } | null = null;
  private clipboardText = '';
  /** When input last activated the view, in virtual time (openURL(), file windows). */
  private activatedAt: number | null = null;
  /** The URLs openURL() opened, in order. */
  readonly openedURLs: string[] = [];
  /** The files saveFile() saved, in order. */
  readonly savedFiles: SavedTestFile[] = [];
  private readonly saveFileAnswers: (
    | SaveFileAnswer
    | Promise<SaveFileAnswer>
  )[] = [];
  private readonly openFilesAnswers: (
    | OpenFilesAnswer
    | Promise<OpenFilesAnswer>
  )[] = [];
  private fileWindowOpen = false;
  private cleanups = new Set<() => void>();
  private committed = new WeakMap<TestNode, string>();
  readonly pointer = createPointerState();
  private readonly pointers = new Map([[0, this.pointer]]);
  private readonly holdDelays = new WeakMap<TestNode, number>();
  private readonly holds = new WeakMap<
    ReturnType<typeof createPointerState>,
    { timer: number; x: number; y: number; target: TestNode }
  >();
  private readonly suppressedClicks = new WeakSet<
    ReturnType<typeof createPointerState>
  >();
  private nextPointerId = 1;

  allocatePointerId(): number {
    this.assertActive();
    while (this.pointers.has(this.nextPointerId)) ++this.nextPointerId;
    return this.nextPointerId++;
  }

  pointerPressed(id = 0): boolean {
    return Boolean(this.pointers.get(id)?.buttons);
  }
  readonly keys = new Set<string>();
  /**
   * Restores a saved document (its JSON text, or the object) as a host does
   * when it loads a project: as far as it fits the plugin's declarations,
   * every value computed before any is applied. Returns the report
   * `onRestored` listeners receive.
   */
  restoreSnapshot(document: string | SoundorDocument): RestoreReport {
    this.assertActive();
    const snapshot = readSnapshot(
      typeof document === 'string' ? document : stateJson(document),
    );
    // A JavaScript test has no Rust migrate function: an older document is
    // restored as it is. Test migrations in Rust (soundor::Document).
    const restored = restoreSnapshot(
      snapshot,
      this.parameters.restorable,
      this.state.schema,
      { currentVersion: this.schemaVersion },
    );
    this.presets.restoring(savedPresetSelection(snapshot.preset));
    restored.parameters.forEach((value, index) =>
      setParameterAsHost(this.parameters.list[index]!, value as never),
    );
    this.state.restore(restored.state, restored.report);
    return restored.report;
  }
  constructor(options: RuntimeOptions = {}) {
    this.root = new TestNode(this, 'view');
    this.overlayRoot = new TestNode(this, 'view');
    this.schemaVersion = options.schemaVersion ?? 1;
    this.parameters = createParameterStore(
      options.parameters ?? [],
      this.history,
    );
    this.state = new StateStore(
      options.state ?? { fields: [], types: [] },
      this.history,
    );
    // A test's UI is one in an open editor.
    this.state.beginEditorSession();
    this.env = resolveEnvironment(options.env, 'development');
    this.environment = Object.freeze({
      runtime: 'test',
      runtimeVersion,
      platform: 'unknown',
      arch: 'unknown',
      format: 'unknown',
      ...options.environment,
    });
    this.plugin = Object.freeze({
      version: options.plugin?.version ?? '0.1.0',
      ...(options.plugin ?? { id: 'soundor.test', name: 'Soundor Test' }),
    });
    this.presetFiles = new TestPresetFiles(options.userPresets?.files);
    this.presets = new Presets(
      options.presets ?? [],
      this.parameters.list,
      this.state,
      {
        presetParameters: (options.parameters ?? [])
          .filter((p) => {
            const scoped = p as { preset?: PresetBehavior; role?: string };
            return (
              (scoped.preset ?? true) === true &&
              scoped.role !== 'bypass' &&
              p.access !== 'readOnly'
            );
          })
          .map((p) => p.id),
        resetParameters: (options.parameters ?? [])
          .filter((p) => (p as { preset?: PresetBehavior }).preset === 'reset')
          .map((p) => p.id),
        restorable: this.parameters.restorable,
        files: this.presetFiles,
        plugin: { id: this.plugin.id, version: this.plugin.version },
        schemaVersion: this.schemaVersion,
        extension: options.userPresets?.extension ?? '.preset.json',
      },
    );
    this.nativeMethods =
      options.nativeMethods && new Set(options.nativeMethods);
    this.nativeEvents = options.nativeEvents && new Set(options.nativeEvents);
    this.nativeStreamNames =
      options.nativeStreams && new Set(options.nativeStreams);
    this.native = Object.assign(Object.create(null), options.native);
    this.hostState = freezeHostState({
      sampleRate: 48000,
      blockSize: 128,
      hostName: 'Soundor Test',
      samplePrecision: 'float32',
      processingMode: 'realtime',
      transport: null,
      ...options.host,
    });
    const { safeArea = null, ...view } = options.view ?? {};
    this.safe = safeArea;
    this.size = this.viewSnapshot(
      { width: 800, height: 600, scale: 1, ...view },
      safeArea,
    );
    const {
      width = this.size.width,
      height = this.size.height,
      resizable = false,
      ...policy
    } = options.editor ?? {};
    this.editor = this.editorSnapshot({ width, height, resizable });
    this.editorPolicy = {
      minWidth: 1,
      minHeight: 1,
      maxWidth: Infinity,
      maxHeight: Infinity,
      aspectRatio: null,
      applyRequests: true,
      ...policy,
    };
  }
  /** A checked, frozen view size, safe in `safe` (null: all of it). */
  private viewSnapshot(
    next: Omit<ViewSize, 'safeArea'>,
    safe: ViewRect | null,
  ): ViewSize {
    for (const key of ['width', 'height', 'scale'] as const) {
      if (!(Number.isFinite(next[key]) && next[key] >= 0))
        throw new RangeError(
          `The view's ${key} must be a finite, non-negative number`,
        );
    }
    if (
      safe !== null &&
      !(['x', 'y', 'width', 'height'] as const).every((key) =>
        Number.isFinite(safe[key]),
      )
    )
      throw new RangeError(
        "The view's safe area must be null or a rectangle of finite numbers",
      );
    const { width, height, scale } = next;
    const { x, y, width: w, height: h } = safe ?? { x: 0, y: 0, width, height };
    return Object.freeze({
      width,
      height,
      scale,
      safeArea: Object.freeze({ x, y, width: w, height: h }),
    });
  }
  private editorSnapshot(next: EditorSize): EditorSize {
    for (const key of ['width', 'height'] as const) {
      if (!(Number.isInteger(next[key]) && next[key] >= 0))
        throw new RangeError(
          `The editor's ${key} must be a whole, non-negative number of logical pixels`,
        );
    }
    if (typeof next.resizable !== 'boolean')
      throw new TypeError("The editor's resizable must be a boolean");
    return Object.freeze({
      width: next.width,
      height: next.height,
      resizable: next.resizable,
    });
  }
  get isDisposed() {
    return this.disposed;
  }
  assertActive() {
    if (this.disposed)
      throw new Error('Soundor test runtime has been disposed');
  }
  assertNode(node: TestNode) {
    this.assertActive();
    if (node?.runtime !== this)
      throw new TypeError('node belongs to another runtime');
  }
  create(type: NodeType, style: Style = {}) {
    const node = new TestNode(this, type);
    node.style = { ...style };
    return node;
  }
  focusedNode() {
    if (this.focused !== null && !this.focused.isConnected) this.focused = null;
    return this.focused;
  }
  focusVisible() {
    return this.focusedNode() !== null && this.focusShown;
  }
  reconcileDisabledInput() {
    if (this.focusedNode()?.inputDisabled) this.moveFocus(null);
    for (const [id, pointer] of this.pointers) {
      const down = pointer.down;
      if (!down?.inputDisabled) continue;
      pointer.down = null;
      pointer.locked = null;
      this.fire(down, 'pointercancel', {
        pointerId: id,
        pointerType: pointer.type,
        isPrimary: pointer.isPrimary ?? id === 0,
      });
    }
  }
  moveFocus(node: TestNode | null) {
    this.assertActive();
    if (
      node &&
      (node.runtime !== this ||
        !node.focusable ||
        !node.isConnected ||
        !this.focusEligible(
          node,
          semanticSnapshot([this.root, this.overlayRoot]).hidden,
        ))
    )
      return;
    const previous = this.focusedNode();
    if (previous === node) return;
    const wasShown = previous !== null && this.focusShown;
    this.focused = node;
    // Text inputs show focus however they got it, as in browsers.
    this.focusShown =
      node !== null && (this.keyboardModality || node.type === 'input');
    const shown = this.focusShown;
    if (previous) {
      previous.dispatchEvent(
        new TestEvent(
          'blur',
          { relatedTarget: node, cancelable: false },
          false,
        ),
      );
      if (wasShown && previous.isConnected)
        previous.dispatchEvent(
          new TestEvent('focusvisiblechange', { cancelable: false }, false),
        );
    }
    if (node && this.focused === node) {
      node.dispatchEvent(
        new TestEvent(
          'focus',
          { relatedTarget: previous, cancelable: false, focusVisible: shown },
          false,
        ),
      );
      if (shown && this.focused === node && this.focusShown)
        node.dispatchEvent(
          new TestEvent(
            'focusvisiblechange',
            { cancelable: false, focusVisible: true },
            false,
          ),
        );
    }
  }
  /** Shows the focused node's focus, from a key press on. */
  private showFocus() {
    const node = this.focusedNode();
    if (node === null || this.focusShown) return;
    this.focusShown = true;
    node.dispatchEvent(
      new TestEvent(
        'focusvisiblechange',
        { cancelable: false, focusVisible: true },
        false,
      ),
    );
  }
  displayed(node: TestNode) {
    for (let at: TestNode | null = node; at; at = at.parent)
      if (at.style.display === 'none') return false;
    return true;
  }
  private focusEligible(node: TestNode, hidden: ReadonlySet<TestNode>) {
    return (
      node.runtime === this &&
      node.isConnected &&
      node.focusable &&
      !node.inputDisabled &&
      !hidden.has(node)
    );
  }
  /** The Tab order: the focusable nodes Tab stops at, in tree order. */
  focusOrder(): TestNode[] {
    return this.focusableOrder().filter((node) => node.tabStop);
  }
  /** Every node that can take focus, Tab stop or not, in tree order. */
  private focusableOrder(): TestNode[] {
    const hidden = semanticSnapshot([this.root, this.overlayRoot]).hidden;
    const order: TestNode[] = [];
    const walk = (node: TestNode) => {
      if (this.focusEligible(node, hidden)) order.push(node);
      // A physical parent outside the modal may hold content read inside it.
      node.children.forEach(walk);
    };
    walk(this.root);
    walk(this.overlayRoot);
    return order;
  }
  pressKey(key: string, init: Record<string, unknown> = {}) {
    this.keys.add(key);
    // A key activates the view as in browsers: not Escape, nor a modifier.
    if (
      key !== 'Escape' &&
      !['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock'].includes(key)
    )
      this.activate();
    // Using the keyboard shows focus: not a shortcut, nor a modifier alone.
    if (
      !init['ctrlKey'] &&
      !init['altKey'] &&
      !init['metaKey'] &&
      !['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock'].includes(key)
    ) {
      this.keyboardModality = true;
      this.showFocus();
    }
    const event = new TestEvent('keydown', { key, code: '', ...init });
    const focused = this.focusedNode();
    const target = focused ?? this.root;
    if (!target.inputDisabled) target.dispatchEvent(event);
    if (
      !event.defaultPrevented &&
      !init['repeat'] &&
      !init['ctrlKey'] &&
      !init['altKey'] &&
      !init['metaKey'] &&
      (key === 'ContextMenu' || (key === 'F10' && init['shiftKey'])) &&
      focused?.isConnected &&
      !focused.inputDisabled
    ) {
      // This runtime has no layout; use the event's default coordinates.
      this.fire(focused, 'contextmenu', {
        button: -1,
        buttons: 0,
        pointerId: -1,
        pointerType: '',
        shiftKey: Boolean(init['shiftKey']),
      });
    }
    if (
      !event.defaultPrevented &&
      key === 'Tab' &&
      !init['ctrlKey'] &&
      !init['altKey'] &&
      !init['metaKey']
    ) {
      // From a node that is not a Tab stop, Tab goes on from where it is.
      const order = this.focusableOrder(),
        size = order.length,
        back = Boolean(init['shiftKey']),
        at = order.indexOf(this.focusedNode()!);
      let index = at < 0 ? (back ? 0 : size - 1) : at;
      for (let step = 0; step < size; step++) {
        index = (index + (back ? size - 1 : 1)) % size;
        if (order[index]!.tabStop) {
          this.moveFocus(order[index]!);
          break;
        }
      }
    }
    return event;
  }
  releaseKey(key: string, init: Record<string, unknown> = {}) {
    this.keys.delete(key);
    const event = new TestEvent('keyup', { key, code: '', ...init });
    const target = this.focusedNode() ?? this.root;
    if (!target.inputDisabled) target.dispatchEvent(event);
    return event;
  }
  /**
   * Fires `scroll` at a node moved from code, once, at the next frame and ahead
   * of its callbacks, as the runtimes do: not during the call.
   */
  scrolled(node: TestNode) {
    this.pendingScrolls.add(node);
    if (this.pendingScrolls.size > 1) return;
    this.clock.setTimeout(
      () => {
        const moved = [...this.pendingScrolls];
        this.pendingScrolls.clear();
        for (const each of moved)
          if (each.isConnected) this.fire(each, 'scroll');
      },
      this.clock.untilNextFrame(),
      true,
    );
  }

  fire(node: TestNode, type: string, init: Record<string, unknown> = {}) {
    return this.emit(node, type, init, true);
  }

  private emit(
    node: TestNode,
    type: string,
    init: Record<string, unknown>,
    deliver: boolean,
  ) {
    this.assertNode(node);
    // Assistive technology moves focus as the keyboard does: shown.
    if (type === 'accessibilityaction') {
      this.keyboardModality = true;
      const action = init['actionName'];
      if (action !== 'focus' && action !== 'blur') this.activate();
    }
    // Scrolling moves content under a held pointer: no long press in it.
    if (type === 'scroll')
      for (const pointer of this.pointers.values())
        for (
          let at = this.holds.get(pointer)?.target ?? null;
          at;
          at = at.parent
        )
          if (at === node) {
            this.cancelHold(pointer);
            break;
          }
    const event = new TestEvent(
      type,
      {
        cancelable: ![
          'focus',
          'blur',
          'focusvisiblechange',
          'input',
          'change',
          'scroll',
          'pointercancel',
          'pointerenter',
          'pointerleave',
        ].includes(type),
        button: 0,
        buttons:
          this.pointers.get(Number(init['pointerId'] ?? 0))?.buttons ?? 0,
        pointerId: 0,
        pointerType: 'mouse',
        ...init,
      },
      ![
        'focus',
        'blur',
        'focusvisiblechange',
        'scroll',
        'pointerenter',
        'pointerleave',
      ].includes(type),
    );
    if (deliver) node.dispatchEvent(event);
    return event;
  }
  pointerDown(node: TestNode, init: Record<string, unknown> = {}) {
    this.assertNode(node);
    const id = Number(init['pointerId'] ?? 0);
    const pointer =
      this.pointers.get(id) ?? createPointerState(Boolean(init['isPrimary']));
    if (pointer.down) this.assertNode(pointer.down);
    const button = Number(init['button'] ?? 0);
    if (![0, 1, 2].includes(button))
      throw new RangeError(
        'Supported mouse buttons are primary, middle, and secondary',
      );
    const firstPress = pointer.buttons === 0;
    this.cancelHold(pointer);
    if (firstPress) {
      this.suppressedClicks.delete(pointer);
      // Which press of a series this is, as a platform counts them.
      const clicks = Number(init['detail'] ?? 1);
      if (!Number.isInteger(clicks) || clicks < 1)
        throw new RangeError('A press counts its clicks from 1 (detail)');
      pointer.type = String(init['pointerType'] ?? 'mouse');
      pointer.clicks = clicks;
    }
    this.pointers.set(id, pointer);
    if (firstPress && !node.inputDisabled) pointer.down = node;
    pointer.target = node;
    pointer.buttons |= [1, 4, 2][button]!;
    const target = pointer.down ?? node;
    // Pointer events say no count (detail 0); the press's click does.
    const { detail: _detail, ...data } = init;
    const pointerInit = { pointerType: pointer.type, ...data };
    // Chorded button changes are moves and don't run press defaults.
    if (!firstPress)
      return this.fire(target, 'pointermove', { ...pointerInit, button });
    // Focus a press moves is not shown.
    this.keyboardModality = false;
    this.activate();
    const event = this.emit(
      target,
      'pointerdown',
      pointerInit,
      !target.inputDisabled,
    );
    if (!event.defaultPrevented && !target.inputDisabled) {
      let focus: TestNode | null = target;
      while (focus && !focus.focusable) focus = focus.parent;
      this.moveFocus(focus);
    }
    if (button === 2 && !target.inputDisabled)
      this.fire(target, 'contextmenu', pointerInit);
    // A long press, as the engine's recognizer (longPress.js) starts one: a
    // touch held in a text input is the input's own.
    if (
      button === 0 &&
      !event.defaultPrevented &&
      target.isConnected &&
      !target.inputDisabled &&
      !(pointer.type === 'touch' && target.type === 'input')
    ) {
      let delay = 500;
      for (let at: TestNode | null = target; at; at = at.parent) {
        const configured = this.holdDelays.get(at);
        if (configured === undefined) continue;
        delay = configured;
        break;
      }
      this.holds.set(pointer, {
        target,
        x: Number(event['pageX'] ?? 0),
        y: Number(event['pageY'] ?? 0),
        timer: this.clock.setTimeout(() => {
          this.holds.delete(pointer);
          if (!target.isConnected || target.inputDisabled || pointer.locked)
            return;
          const held = this.fire(target, 'longpress', pointerInit);
          const menu =
            !held.defaultPrevented &&
            pointer.type === 'touch' &&
            target.isConnected &&
            !target.inputDisabled
              ? this.fire(target, 'contextmenu', pointerInit)
              : null;
          if (held.defaultPrevented || menu?.defaultPrevented)
            this.suppressedClicks.add(pointer);
        }, delay),
      });
    }
    return event;
  }
  private cancelHold(pointer: ReturnType<typeof createPointerState>) {
    const hold = this.holds.get(pointer);
    if (hold) this.clock.clearTimeout(hold.timer);
    this.holds.delete(pointer);
  }
  pointerMove(node: TestNode, init: Record<string, unknown> = {}) {
    this.assertNode(node);
    const pointer = this.pointers.get(Number(init['pointerId'] ?? 0));
    if (pointer?.down) this.assertNode(pointer.down);
    if (pointer) pointer.target = node;
    const hold = pointer ? this.holds.get(pointer) : undefined;
    if (
      pointer &&
      hold &&
      Math.hypot(
        Number(init['pageX'] ?? init['clientX'] ?? 0) - hold.x,
        Number(init['pageY'] ?? init['clientY'] ?? 0) - hold.y,
      ) > 10
    )
      this.cancelHold(pointer);
    return this.fire(pointer?.down ?? node, 'pointermove', {
      button: -1,
      pointerType: pointer?.type ?? 'mouse',
      ...init,
    });
  }
  pointerUp(node: TestNode, init: Record<string, unknown> = {}) {
    this.assertNode(node);
    const id = Number(init['pointerId'] ?? 0);
    const pointer = this.pointers.get(id) ?? createPointerState();
    this.cancelHold(pointer);
    if (pointer.down) this.assertNode(pointer.down);
    const button = Number(init['button'] ?? 0);
    if (![0, 1, 2].includes(button))
      throw new RangeError(
        'Supported mouse buttons are primary, middle, and secondary',
      );
    const down = pointer.down;
    pointer.target = node;
    pointer.buttons &= ~[1, 4, 2][button]!;
    // The count is the press's (pointerDown's detail).
    const { detail: _detail, ...data } = init;
    const pointerInit = { pointerType: pointer.type, ...data };
    if (pointer.buttons !== 0)
      return this.fire(down ?? node, 'pointermove', { ...pointerInit, button });
    let event: TestEvent;
    let stillPressed = false;
    this.activate();
    try {
      const target = down ?? node;
      event = this.emit(
        target,
        'pointerup',
        pointerInit,
        !target.inputDisabled,
      );
      stillPressed = pointer.down === down;
    } finally {
      if (pointer.buttons === 0) {
        pointer.down = null;
        pointer.locked = null;
        if (id !== 0) this.pointers.delete(id);
      }
    }
    if (
      pointer.buttons === 0 &&
      button === 0 &&
      !this.suppressedClicks.has(pointer) &&
      stillPressed &&
      down?.isConnected &&
      !down.inputDisabled &&
      !node.inputDisabled
    ) {
      // Native Surface sends click to the deepest shared physical ancestor.
      let common: TestNode | null = down;
      while (common && !common.contains(node)) common = common.parent;
      if (common) {
        const detail = pointer.clicks;
        this.fire(common, 'click', { ...pointerInit, detail });
        // The second click of a series is also a double click.
        if (detail === 2 && common.isConnected && !common.inputDisabled)
          this.fire(common, 'dblclick', { ...pointerInit, detail });
      }
    }
    return event;
  }

  pointerCancel(id = 0) {
    this.assertActive();
    const pointer = this.pointers.get(id);
    if (!pointer) return;
    this.cancelHold(pointer);
    const down = pointer.down;
    if (down) this.assertNode(down);
    pointer.down = null;
    pointer.locked = null;
    pointer.buttons = 0;
    if (id !== 0) this.pointers.delete(id);
    if (down)
      this.fire(down, 'pointercancel', {
        pointerId: id,
        pointerType: pointer.type,
        isPrimary: pointer.isPrimary ?? id === 0,
      });
  }

  /** As the runtimes: locks a mouse or pen pressing `node` or a node in it. */
  requestPointerLock(node: TestNode): Promise<void> {
    const pointer = [...this.pointers.values()].find(
      (state) =>
        state.down && state.type !== 'touch' && node.contains(state.down),
    );
    if (!pointer || !node.isConnected || node.inputDisabled) {
      return Promise.reject(
        new DOMException(
          'requestPointerLock(): no press of this node to lock',
          'NotAllowedError',
        ),
      );
    }
    this.exitPointerLock();
    pointer.down = node;
    pointer.locked = node;
    return Promise.resolve();
  }
  exitPointerLock() {
    for (const pointer of this.pointers.values()) pointer.locked = null;
  }
  pointerLockNode(): TestNode | null {
    for (const pointer of this.pointers.values()) {
      const locked = pointer.locked;
      if (!locked) continue;
      if (locked.isConnected && pointer.down === locked) return locked;
      pointer.locked = null;
    }
    return null;
  }

  wheel(node: TestNode, init: Record<string, unknown> = {}) {
    const event = this.emit(
      node,
      'wheel',
      {
        deltaX: 0,
        deltaY: 0,
        deltaZ: 0,
        deltaMode: 0,
        ...init,
      },
      !node.inputDisabled,
    );
    // Page scroll has no default here: the simulator has no viewport layout.
    if (
      node.inputDisabled ||
      event.defaultPrevented ||
      init['ctrlKey'] ||
      init['deltaMode'] === 2
    )
      return event;
    // Native wheel scrolls in pixels, or 40 pixels per line.
    const scale = init['deltaMode'] === 1 ? 40 : 1;
    let x = Number(init['deltaX'] ?? 0) * scale;
    let y = Number(init['deltaY'] ?? 0) * scale;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return event;
    if (init['shiftKey'] && x === 0) [x, y] = [y, x];
    for (let at: TestNode | null = node; at; at = at.parent) {
      if (at.isConnected && at.scrollFromWheel(x, y)) {
        this.fire(at, 'scroll');
        break;
      }
    }
    return event;
  }

  accessibilityAction(
    node: TestNode,
    actionName: string,
    value?: number | string,
  ) {
    this.assertNode(node);
    const contains = (entries: SemanticNode[]): boolean =>
      entries.some(
        (entry) =>
          (!entry.hidden && entry.node === node) || contains(entry.children),
      );
    if (!node.isConnected || !contains(this.semantics()))
      throw new Error('Node is not exposed in the Soundor accessibility tree');
    if (node.inputDisabled && actionName !== 'blur')
      throw new Error(
        `Disabled node cannot perform accessibility action "${actionName}"`,
      );
    if (
      node.accessibility.state?.readOnly &&
      ['setValue', 'increment', 'decrement'].includes(actionName)
    )
      throw new Error(
        `Read-only node cannot perform accessibility action "${actionName}"`,
      );
    const offered =
      node.accessibility.actions?.some(
        (action) => action.name === actionName,
      ) ||
      (actionName === 'focus' && node.focusable) ||
      (node.type === 'input' &&
        (actionName === 'activate' || actionName === 'setValue'));
    if (!actionName || !offered)
      throw new Error(
        `Node does not offer accessibility action "${actionName}"`,
      );
    return this.fire(node, 'accessibilityaction', {
      actionName,
      ...(value === undefined ? {} : { value }),
    });
  }
  defaultAction(node: TestNode, event: TestEvent) {
    if (event.type === 'accessibilityaction') {
      const action = event['actionName'];
      if (
        (action === 'showContextMenu' || action === 'longpress') &&
        node.isConnected &&
        !node.inputDisabled
      ) {
        this.fire(
          node,
          action === 'showContextMenu' ? 'contextmenu' : 'longpress',
          {
            pointerType: '',
            pointerId: -1,
            button: -1,
            buttons: 0,
          },
        );
      }
      if (
        event['actionName'] === 'focus' ||
        (node.type === 'input' && event['actionName'] === 'activate')
      )
        node.focus();
      else if (event['actionName'] === 'blur') node.blur();
      else if (
        node.type === 'input' &&
        event['actionName'] === 'setValue' &&
        typeof event['value'] === 'string'
      ) {
        node.value = event['value'].replace(/[\r\n]+/g, ' ');
        this.fire(node, 'input', {
          inputType: 'insertReplacementText',
          data: node.value,
        });
        this.commit(node);
      }
    }
    if (node.type !== 'input') return;
    if (event.type === 'focus') {
      if (!this.committed.has(node)) this.committed.set(node, node.value);
    } else if (event.type === 'blur') this.commit(node);
    else if (event.type === 'beforeinput')
      this.replaceSelection(node, String(event['data'] ?? ''), 'insertText');
    else if (event.type === 'keydown') {
      const key = event['key'];
      const start = node.selectionStart,
        end = node.selectionEnd;
      if (key === 'Enter') this.commit(node);
      else if ((event['ctrlKey'] || event['metaKey']) && key === 'a')
        node.select();
      else if (key === 'Home') node.setSelectionRange(0, 0);
      else if (key === 'End')
        node.setSelectionRange(node.value.length, node.value.length);
      else if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const at = Math.max(
          0,
          Math.min(
            node.value.length,
            key === 'ArrowLeft' ? start - 1 : end + 1,
          ),
        );
        node.setSelectionRange(at, at);
      } else if (key === 'Backspace' || key === 'Delete') {
        if (start === end) {
          const at = key === 'Backspace' ? start - 1 : end + 1;
          node.setSelectionRange(
            Math.max(0, Math.min(start, at)),
            Math.min(node.value.length, Math.max(end, at)),
          );
        }
        this.replaceSelection(
          node,
          '',
          key === 'Backspace'
            ? 'deleteContentBackward'
            : 'deleteContentForward',
        );
      }
    }
  }
  private commit(node: TestNode) {
    if (this.committed.get(node) === node.value) return;
    this.committed.set(node, node.value);
    this.fire(node, 'change');
  }
  private replaceSelection(node: TestNode, data: string, inputType: string) {
    const at = node.selectionStart;
    data = data.replace(/[\r\n]+/g, ' ');
    node.value =
      node.value.slice(0, at) + data + node.value.slice(node.selectionEnd);
    node.setSelectionRange(at + data.length, at + data.length);
    this.fire(node, 'input', { data, inputType });
  }
  pressable(node: TestNode, handlers: Record<string, unknown> = {}) {
    this.assertActive();
    if (node.runtime !== this)
      throw new TypeError('node belongs to another runtime');
    const state = {
      pressed: false,
      hovered: false,
      focused: node.focused,
      focusVisible: node.focusVisible,
    };
    const delay = handlers['delayLongPress'];
    if (typeof delay === 'number') this.holdDelays.set(node, delay);
    const call = (name: string, event: unknown) => {
      (handlers[name] as ((event: unknown) => void) | undefined)?.(event);
    };
    const change = (next: Partial<typeof state>) => {
      if (
        Object.entries(next).every(
          ([key, value]) => state[key as keyof typeof state] === value,
        )
      )
        return;
      Object.assign(state, next);
      call('onStateChange', { ...state });
    };
    const listeners: Record<string, (event: TestEvent) => void> = {
      pointerdown: (event) => {
        if (event['button'] !== 0 && event['button'] !== undefined) return;
        change({ pressed: true });
        call('onPressIn', event);
      },
      longpress: (event) => {
        if (!handlers['onLongPress']) return;
        const pointer = this.pointers.get(Number(event['pointerId']));
        if (pointer) this.suppressedClicks.add(pointer);
        call('onLongPress', event);
      },
      pointerup: (event) => {
        if (state.pressed) {
          change({ pressed: false });
          call('onPressOut', event);
        }
      },
      pointercancel: (event) => {
        if (state.pressed) {
          change({ pressed: false });
          call('onPressOut', event);
        }
      },
      click: (event) => {
        call('onPress', event);
      },
      pointerenter: (event) => {
        change({ hovered: true });
        call('onHoverIn', event);
      },
      pointerleave: (event) => {
        change({ hovered: false });
        call('onHoverOut', event);
      },
      focus: (event) =>
        change({ focused: true, focusVisible: Boolean(event['focusVisible']) }),
      blur: () => change({ focused: false, focusVisible: false }),
      focusvisiblechange: (event) =>
        change({ focusVisible: Boolean(event['focusVisible']) }),
      keydown: (event) => {
        if (
          event.target !== node ||
          event['repeat'] ||
          !['Enter', ' '].includes(String(event['key']))
        )
          return;
        event.preventDefault();
        call('onPress', event);
      },
      accessibilityaction: (event) => {
        if (event.target !== node || event.defaultPrevented) return;
        if (event['actionName'] === 'activate' && handlers['onPress']) {
          event.preventDefault();
          call('onPress', event);
        }
      },
    };
    Object.entries(listeners).forEach(([type, listener]) =>
      node.addEventListener(type, listener),
    );
    node.focusable = true;
    this.pressables.set(node, handlers);
    const cleanup = () => {
      if (this.holdDelays.get(node) === delay) this.holdDelays.delete(node);
      Object.entries(listeners).forEach(([type, listener]) =>
        node.removeEventListener(type, listener),
      );
      this.pressables.delete(node);
      this.cleanups.delete(cleanup);
    };
    this.cleanups.add(cleanup);
    return cleanup;
  }
  animate(
    node: TestNode,
    frames: readonly AnimationKeyframe[] | AnimationDescription,
    options: AnimationOptions = {},
  ) {
    this.assertNode(node);
    const animation = new TestAnimation(this, node, frames, options);
    this.acquireAnimation(animation);
    if (this.reducedMotion) animation.reduceMotion();
    return animation;
  }
  /** Reacquire compiled handles on replay, resolving conflicts by ownership. */
  acquireAnimation(animation: TestAnimation) {
    this.assertActive();
    if (this.animations.has(animation)) return;
    for (const [node, properties] of animation.owned) {
      this.assertNode(node);
      for (const previous of this.animationsByNode.get(node) ?? []) {
        if (
          [...properties].some((property) =>
            previous.owned.get(node)?.has(property),
          )
        )
          previous.cancel();
      }
    }
    if (
      animation.playState === 'idle' ||
      (animation.playState === 'finished' && !animation.retainsPresentation)
    )
      return;
    this.animations.add(animation);
    for (const node of animation.owned.keys()) {
      const owners =
        this.animationsByNode.get(node) ?? new Set<TestAnimation>();
      owners.add(animation);
      this.animationsByNode.set(node, owners);
    }
    this.animationStateChanged(animation);
  }
  animationStateChanged(animation: TestAnimation) {
    if (!this.animations.has(animation)) return;
    if (animation.playState === 'running') this.activeAnimations.add(animation);
    else this.activeAnimations.delete(animation);
    if (
      animation.playState === 'idle' ||
      (animation.playState === 'finished' && !animation.retainsPresentation)
    ) {
      this.animations.delete(animation);
      for (const node of animation.owned.keys()) {
        const owners = this.animationsByNode.get(node);
        owners?.delete(animation);
        if (owners?.size === 0) this.animationsByNode.delete(node);
      }
    }
  }
  animationsFor(node: TestNode): readonly TestAnimation[] {
    return [...(this.animationsByNode.get(node) ?? [])];
  }
  /** Explicit removal releases the subtree's programs; reparenting does not. */
  detachAnimations(node: TestNode) {
    for (const animation of this.animationsByNode.get(node) ?? [])
      animation.cancel();
    for (const child of node.children) this.detachAnimations(child);
  }
  presentation(node: TestNode): Record<string, unknown> {
    const out = { ...node.style };
    for (const animation of this.animationsByNode.get(node) ?? [])
      Object.assign(out, animation.values.get(node));
    return out;
  }
  velocity(node: TestNode): Record<string, unknown> {
    const values: Record<string, unknown> = {};
    for (const animation of this.animationsByNode.get(node) ?? [])
      Object.assign(values, animation.velocities.get(node));
    return values;
  }
  advanceTime(milliseconds: number) {
    this.assertActive();
    let previous = this.clock.now;
    this.clock.advance(milliseconds, () => {
      const delta = this.clock.now - previous;
      previous = this.clock.now;
      for (const animation of this.activeAnimations) {
        this.animationSamples++;
        animation.tick(delta);
      }
    });
  }
  setReducedMotion(value: boolean) {
    this.reducedMotion = value;
    if (value) this.animations.forEach((animation) => animation.reduceMotion());
  }
  prefersReducedMotion() {
    return this.reducedMotion;
  }
  semantics() {
    return semanticTree([this.root, this.overlayRoot]);
  }
  snapshot() {
    this.assertActive();
    return this.hostState;
  }
  subscribe(listener: (snapshot: HostSnapshot) => void) {
    this.assertActive();
    return this.hostListeners.add(listener, 'host.subscribe');
  }
  setHost(state: Partial<HostSnapshot>) {
    this.assertActive();
    this.hostState = freezeHostState({ ...this.hostState, ...state });
    this.hostListeners.notify(this.hostState);
  }
  viewSize() {
    this.assertActive();
    return this.size;
  }
  subscribeViewSize(listener: (size: ViewSize) => void) {
    this.assertActive();
    return this.sizeListeners.add(listener, 'subscribeViewSize()');
  }
  /**
   * Resizes the view, as a user resizing the editor would; tells subscribers
   * once per change. A safe area of null is the whole view again.
   */
  setViewSize(size: ViewSizeInit) {
    this.assertActive();
    const { safeArea = this.safe, ...view } = size;
    const { width, height, scale } = this.size;
    const next = this.viewSnapshot({ width, height, scale, ...view }, safeArea);
    this.safe = safeArea;
    const was = this.size;
    if (
      next.width === was.width &&
      next.height === was.height &&
      next.scale === was.scale &&
      next.safeArea.x === was.safeArea.x &&
      next.safeArea.y === was.safeArea.y &&
      next.safeArea.width === was.safeArea.width &&
      next.safeArea.height === was.safeArea.height
    )
      return;
    this.size = next;
    this.sizeListeners.notify(this.size);
  }
  isVisible() {
    this.assertActive();
    return this.visibility;
  }
  subscribeVisibility(listener: (state: boolean) => void) {
    this.assertActive();
    return this.visibilityListeners.add(listener, 'subscribeVisibility()');
  }
  /** Changes editor visibility, notifying subscribers once per change. */
  setVisibility(state: boolean) {
    this.assertActive();
    if (typeof state !== 'boolean')
      throw new TypeError('visibility must be a boolean');
    if (this.visibility === state) return;
    this.visibility = state;
    this.visibilityListeners.notify(state);
  }
  isFocused() {
    this.assertActive();
    return this.editorFocused;
  }
  subscribeFocus(listener: (state: boolean) => void) {
    this.assertActive();
    return this.focusListeners.add(listener, 'subscribeFocus()');
  }
  /** Changes editor focus, notifying subscribers once per change. */
  setFocus(state: boolean) {
    this.assertActive();
    if (typeof state !== 'boolean')
      throw new TypeError('focus must be a boolean');
    if (this.editorFocused === state) return;
    this.editorFocused = state;
    this.focusListeners.notify(state);
  }
  editorSize() {
    this.assertActive();
    return this.editor;
  }
  subscribeEditorSize(listener: (size: EditorSize) => void) {
    this.assertActive();
    return this.editorListeners.add(listener, 'subscribeEditorSize()');
  }
  /**
   * Resizes the editor, as a user or a DAW would; tells subscribers once per
   * change. The view is not resized with it: nothing is laid out here.
   */
  setEditorSize(size: Partial<EditorSize>) {
    this.assertActive();
    const next = this.editorSnapshot({ ...this.editor, ...size });
    if (
      next.width === this.editor.width &&
      next.height === this.editor.height &&
      next.resizable === this.editor.resizable
    )
      return;
    this.editor = next;
    this.editorListeners.notify(this.editor);
  }
  /**
   * Asks for another editor size, checked, rounded and held to the limits
   * as the runtimes do. The simulated host gives it after the calling code
   * (a microtask), the latest request winning, unless it ignores requests.
   * Returns the size asked of it, or null where none can be.
   */
  requestEditorSize(
    width: unknown,
    height: unknown,
  ): { readonly width: number; readonly height: number } | null {
    this.assertActive();
    const wanted = {
      width: requestedSide(width, 'width'),
      height: requestedSide(height, 'height'),
    };
    if (!this.editor.resizable) return null;
    const next = constrainRequest(this.editorPolicy, wanted);
    this.editorRequests.push(next);
    const asked = Object.freeze({ ...next });
    if (!this.editorPolicy.applyRequests) return asked;
    const scheduled = this.pendingEditorSize !== null;
    this.pendingEditorSize = next;
    if (!scheduled)
      queueMicrotask(() => {
        const size = this.pendingEditorSize;
        this.pendingEditorSize = null;
        if (size !== null && !this.disposed) this.setEditorSize(size);
      });
    return asked;
  }
  /** The sizes requestEditorSize() asked for, held to the limits, in order. */
  requestedEditorSizes(): readonly { width: number; height: number }[] {
    this.assertActive();
    return this.editorRequests.map((size) => ({ ...size }));
  }
  mockNative(name: string, implementation: (...args: never[]) => unknown) {
    this.assertActive();
    if (this.nativeMethods && !this.nativeMethods.has(name))
      throw new Error(`Unknown soundor:native method '${name}'`);
    if (typeof implementation !== 'function')
      throw new TypeError(`soundor:native.${name} mock must be a function`);
    this.native[name] = implementation;
  }
  private nativeEvent(name: string): Listeners<unknown> {
    if (this.nativeEvents && !this.nativeEvents.has(name))
      throw new Error(`Unknown soundor:native event '${name}'`);
    let listeners = this.nativeEventListeners.get(name);
    if (listeners === undefined) {
      listeners = new Listeners<unknown>();
      this.nativeEventListeners.set(name, listeners);
    }
    return listeners;
  }
  /** What `events.<name>.subscribe()` of soundor:native does. */
  subscribeNativeEvent(name: string, listener: (value: unknown) => void) {
    this.assertActive();
    return this.nativeEvent(name).add(listener, `events.${name}.subscribe()`);
  }
  /**
   * Publishes a declared native event, as the plugin's native code does: its
   * subscribers receive `value` now (the runtimes deliver it at their next
   * tick).
   */
  emitNativeEvent(name: string, value: unknown = {}) {
    this.assertActive();
    this.nativeEvent(name).notify(value);
  }
  private nativeStream(name: string) {
    if (this.nativeStreamNames && !this.nativeStreamNames.has(name))
      throw new Error(`Unknown soundor:native stream '${name}'`);
    let state = this.nativeStreamStates.get(name);
    if (state === undefined) {
      state = { value: undefined, sequence: 0, listeners: new Listeners() };
      this.nativeStreamStates.set(name, state);
    }
    return state;
  }
  /** What `streams.<name>.get()` of soundor:native returns. */
  nativeStreamValue(name: string): unknown {
    this.assertActive();
    return this.nativeStream(name).value;
  }
  /** What `streams.<name>.subscribe()` of soundor:native does. */
  subscribeNativeStream(
    name: string,
    listener: (value: unknown, sequence: number) => void,
  ) {
    this.assertActive();
    if (typeof listener !== 'function')
      throw new TypeError(`streams.${name}.subscribe() expects a function`);
    return this.nativeStream(name).listeners.add(
      ({ value, sequence }) => listener(value, sequence),
      `streams.${name}.subscribe()`,
    );
  }
  /**
   * Publishes a declared native stream's latest value, as the plugin's
   * native code does: `get()` returns it and its subscribers receive it now,
   * numbered (the runtimes deliver the newest at their next tick).
   */
  publishNativeStream(name: string, value: unknown) {
    this.assertActive();
    const state = this.nativeStream(name);
    state.value = value;
    state.sequence += 1;
    state.listeners.notify({ value, sequence: state.sequence });
  }
  callNative(name: string, args: never[]) {
    this.assertActive();
    const method = this.native[name];
    if (!method)
      throw new Error(`soundor:native.${name} requires a configured test mock`);
    return method(...args);
  }
  /** What announce() was asked to speak, in order. */
  readonly announcements: {
    message: string;
    priority: 'polite' | 'assertive';
  }[] = [];
  /** Checks its arguments as the runtimes do, and records the message. */
  announce(message: string, options: { priority?: unknown } = {}) {
    if (typeof message !== 'string')
      throw new TypeError(
        `message: expected a string, got ${message === null ? 'null' : typeof message}`,
      );
    if (typeof options !== 'object' || options === null)
      throw new TypeError('announce options must be an object');
    const priority = options.priority ?? 'polite';
    if (priority !== 'polite' && priority !== 'assertive')
      throw new TypeError(
        `announce: priority must be 'polite' or 'assertive', got ${typeof priority}`,
      );
    if (message !== '') this.announcements.push({ message, priority });
  }
  private activate() {
    this.activatedAt = this.clock.now;
  }
  /**
   * soundor:host's openURL(): checks the URL and the user activation as the
   * runtimes do, and records the URL instead of opening it.
   */
  openURL(url: unknown): Promise<void> {
    try {
      this.assertActive();
      const href = openableURL(url);
      this.consumeActivation('openURL');
      this.openedURLs.push(href);
      return Promise.resolve();
    } catch (error) {
      return Promise.reject(error as Error);
    }
  }
  /** Throws unless input just activated the view, and uses that up. */
  private consumeActivation(call: string): void {
    const active =
      this.activatedAt !== null &&
      this.clock.now - this.activatedAt <= USER_ACTIVATION_MILLISECONDS;
    this.activatedAt = null;
    if (!active)
      throw new DOMException(
        `${call}(): only in response to user input (a press, a key or an accessibility action)`,
        'NotAllowedError',
      );
  }
  /** What the next save windows are answered with, in order. */
  answerSaveFile(answer: SaveFileAnswer | Promise<SaveFileAnswer>): void {
    this.assertActive();
    // Handled when saveFile() takes it: until then, a rejection is nobody's.
    if (answer instanceof Promise) answer.catch(() => {});
    this.saveFileAnswers.push(answer);
  }
  /**
   * soundor:fs's saveFile(): checks its options and the user activation as
   * the runtimes do, and records the file instead of writing it. The user
   * saves under the suggested name, unless answerSaveFile() says otherwise.
   */
  async saveFile(options: unknown): Promise<{ name: string } | null> {
    this.assertActive();
    const { name, data } = saveFileOptions(options);
    return this.showFileWindow('saveFile', async () => {
      const answer =
        this.saveFileAnswers.length > 0
          ? await this.saveFileAnswers.shift()!
          : name;
      if (answer === null) return null;
      if (answer instanceof Error) throw answer;
      this.savedFiles.push({ name: answer, data });
      return { name: answer };
    });
  }
  /** What the next open windows are answered with, in order. */
  answerOpenFiles(answer: OpenFilesAnswer | Promise<OpenFilesAnswer>): void {
    this.assertActive();
    if (answer instanceof Promise) answer.catch(() => {});
    this.openFilesAnswers.push(answer);
  }
  /**
   * soundor:fs's openFiles(): checks its options, the user activation and
   * the files as the runtimes do. The files are answerOpenFiles()'s.
   */
  async openFiles(options: unknown): Promise<readonly OpenedTestFile[] | null> {
    this.assertActive();
    const wanted = openFilesOptions(options);
    return this.showFileWindow('openFiles', async () => {
      if (this.openFilesAnswers.length === 0)
        throw new Error(
          'openFiles(): the test did not say what the user picks; call testHost.answerOpenFiles() first',
        );
      const answer = await this.openFilesAnswers.shift()!;
      if (answer instanceof Error) throw answer;
      if (answer === null || answer.length === 0) return null;
      return openedFiles(answer, wanted);
    });
  }
  /** One file window at a time, in response to input. */
  private async showFileWindow<T>(
    call: string,
    choose: () => Promise<T>,
  ): Promise<T> {
    if (this.fileWindowOpen)
      throw new DOMException(
        `${call}(): a file window is already open`,
        'InvalidStateError',
      );
    this.consumeActivation(call);
    this.fileWindowOpen = true;
    try {
      return await choose();
    } finally {
      this.fileWindowOpen = false;
    }
  }
  readonly clipboard = {
    readText: async () => {
      this.assertActive();
      return this.clipboardText;
    },
    writeText: async (text: string) => {
      this.assertActive();
      this.clipboardText = text;
    },
  };
  dispose() {
    this.midiBridge.dispose();
    this.midiInput.length = 0;
    if (this.disposed) return;
    this.cleanups.forEach((cleanup) => cleanup());
    this.animations.forEach((animation) => animation.cancel());
    this.animations.clear();
    this.activeAnimations.clear();
    this.animationsByNode.clear();
    this.clock.clear();
    this.parameters.list.forEach((parameter) => parameter.dispose());
    this.presets.dispose();
    this.state.resetGestures();
    this.hostListeners.clear();
    this.sizeListeners.clear();
    this.editorListeners.clear();
    this.visibilityListeners.clear();
    this.focusListeners.clear();
    this.storage.dispose();
    for (const node of this.nodes.values()) {
      node.listeners.clear();
      node.svgScene = null;
      node.kids.length = 0;
      node.parent = null;
      node.accessibilityParent = null;
    }
    this.nodes.clear();
    this.focused = null;
    this.focusShown = false;
    this.keyboardModality = true;
    this.pointer.down = null;
    this.pointer.target = null;
    this.pointer.buttons = 0;
    this.pointer.locked = null;
    this.pointers.clear();
    this.keys.clear();
    this.activatedAt = null;
    this.openedURLs.length = 0;
    this.savedFiles.length = 0;
    this.saveFileAnswers.length = 0;
    this.openFilesAnswers.length = 0;
    this.disposed = true;
  }
}
export function createTestRuntime(options: RuntimeOptions = {}) {
  return new TestRuntime(options);
}

/** How long input lets openURL() open a page, and a file window, as browsers' transient activation. */
const USER_ACTIVATION_MILLISECONDS = 5000;

/** `url` as an absolute URL openURL() may open, or a TypeError. */
function openableURL(url: unknown): string {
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
  if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol))
    throw new TypeError(
      `openURL(): only http:, https: and mailto: URLs can be opened, not ${parsed.protocol}`,
    );
  return parsed.href;
}

/**
 * One side of a size requestEditorSize() is asked for, checked and whole:
 * any finite number, held to 1 to 0x3FFFFFFF as the native runtime holds it.
 */
function requestedSide(value: unknown, name: string): number {
  if (typeof value !== 'number')
    throw new TypeError(
      `requestEditorSize(): ${name} must be a number, got ${describe(value)}`,
    );
  if (!Number.isFinite(value))
    throw new RangeError(
      `requestEditorSize(): ${name} must be a finite number, got ${value}`,
    );
  return Math.min(Math.max(Math.round(value), 1), 0x3fffffff);
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'object')
    return (
      (value as { constructor?: { name?: string } }).constructor?.name ??
      'object'
    );
  return typeof value;
}

/**
 * A request held to the editor's limits, as the runtimes hold it: each side
 * within them, or keeping the configured aspect ratio, that size times the
 * zoom nearest to the size asked for, within the zooms the limits allow,
 * rounded. Never from the current size.
 */
function constrainRequest(
  policy: Required<Omit<EditorInit, 'width' | 'height' | 'resizable'>>,
  wanted: { width: number; height: number },
): { width: number; height: number } {
  const held = (value: number, min: number, max: number) =>
    Math.min(Math.max(value, min), Math.max(min, max));
  const ratio = policy.aspectRatio;
  if (ratio === null)
    return {
      width: held(wanted.width, policy.minWidth, policy.maxWidth),
      height: held(wanted.height, policy.minHeight, policy.maxHeight),
    };
  const asked =
    (wanted.width * ratio.width + wanted.height * ratio.height) /
    (ratio.width * ratio.width + ratio.height * ratio.height);
  const zoom = held(
    asked,
    Math.max(policy.minWidth / ratio.width, policy.minHeight / ratio.height),
    Math.min(policy.maxWidth / ratio.width, policy.maxHeight / ratio.height),
  );
  return {
    width: Math.round(ratio.width * zoom),
    height: Math.round(ratio.height * zoom),
  };
}

/** Detach host-supplied data before freezing nested snapshot values. */
function freezeHostState(state: HostSnapshot): HostSnapshot {
  const copy = structuredClone(state);
  if (copy.track) Object.freeze(copy.track);
  if (copy.transport) {
    Object.freeze(copy.transport.timeSignature);
    if (copy.transport.timecode) Object.freeze(copy.transport.timecode);
    Object.freeze(copy.transport);
  }
  return Object.freeze(copy);
}
