import {
  getTestRuntime,
  setParameterAsHost,
  type EditorSize,
  type HostSnapshot,
  type OpenFilesAnswer,
  type RestoreReport,
  type SavedTestFile,
  type SaveFileAnswer,
  type SoundorDocument,
  type ViewSizeInit,
} from '@soundor/test-runtime';

/**
 * Set simulated parameters in plain units, as the host (automation, a preset)
 * or the plugin's processing does: snapped to their range and step, read-only
 * ones included, and subscribers notified.
 */
export const testParameters = {
  set(id: string, value: number | boolean | string): void {
    const runtime = getTestRuntime();
    if (!Object.hasOwn(runtime.parameters.byId, id))
      throw new Error(`Unknown Soundor parameter '${id}'`);
    setParameterAsHost(runtime.parameters.byId[id]!, value as never);
  },
};

/**
 * Restore a saved document as the host does when it loads a project: values
 * that no longer fit the plugin's declarations are replaced, what it no
 * longer declares is ignored, and `state.onRestored` listeners get the
 * report this returns. Keep documents earlier releases saved as fixtures,
 * and check each still restores to what you expect.
 */
export const testState = {
  restore(document: string | SoundorDocument): RestoreReport {
    return getTestRuntime().restoreSnapshot(document);
  },
};

/**
 * The user's preset files in the test, in memory: what the plugin saved, and
 * files to give it, as another instance or an earlier release wrote them.
 */
export const testPresets = {
  /** Every user preset file: its text by id (its name without the extension). */
  files(): Record<string, string> {
    return Object.fromEntries(getTestRuntime().presetFiles.files);
  },
  /** Writes a file, or removes it (`null`), and lets the plugin read the files again. */
  write(id: string, text: string | null): Promise<void> {
    const runtime = getTestRuntime();
    if (text === null) runtime.presetFiles.files.delete(id);
    else runtime.presetFiles.files.set(id, text);
    return runtime.presets.refresh();
  },
  /** How many times the plugin asked to show the preset folder (`presets.reveal()`). */
  revealed(): number {
    return getTestRuntime().presetFiles.revealed;
  },
};

/** Configure the simulated host snapshot and notify host subscribers. */
export const testHost = {
  set(state: Partial<HostSnapshot>): void {
    getTestRuntime().setHost(state);
  },
  /**
   * The URLs openURL() (soundor:host) opened, in order, as it normalized
   * them; nothing is opened in tests.
   */
  openedURLs(): readonly string[] {
    return [...getTestRuntime().openedURLs];
  },
  /**
   * The files saveFile() (soundor:fs) saved, in order: the name the user
   * gave each and its bytes. No window shows and nothing is written in
   * tests.
   */
  savedFiles(): readonly SavedTestFile[] {
    return [...getTestRuntime().savedFiles];
  },
  /**
   * What the user does in the next save window: the name they save under,
   * null when they cancel, or an Error saveFile() rejects with. A promise
   * keeps the window open until it settles. Without an answer they save
   * under the suggested name; several answers are used in order.
   */
  answerSaveFile(answer: SaveFileAnswer | Promise<SaveFileAnswer>): void {
    getTestRuntime().answerSaveFile(answer);
  },
  /**
   * What the user does in the next window openFiles() (soundor:fs) shows:
   * the files they pick, null when they cancel, or an Error it rejects with.
   * A promise keeps the window open until it settles. The files are checked
   * as the runtimes check them. Without an answer openFiles() rejects,
   * saying so; several answers are used in order.
   */
  answerOpenFiles(answer: OpenFilesAnswer | Promise<OpenFilesAnswer>): void {
    getTestRuntime().answerOpenFiles(answer);
  },
};

/**
 * Resize the simulated view, as a user resizing the editor does, and notify
 * viewSize() subscribers (useViewSize()) when it changed. `safeArea` sets
 * the part always shown, as an editor that covers its window with its
 * layout (`fit: 'cover'`) has; null makes it the whole view again.
 */
export const testView = {
  resize(size: ViewSizeInit): void {
    getTestRuntime().setViewSize(size);
  },
  /**
   * What the UI asked assistive technology to speak with announce()
   * (soundor:ui), in order.
   */
  announcements(): readonly {
    message: string;
    priority: 'polite' | 'assertive';
  }[] {
    return [...getTestRuntime().announcements];
  },
};

/**
 * Resize the simulated editor, as a user or a DAW does, and notify
 * editorSize() subscribers when it changed. Only the editor: nothing is laid
 * out here, so resize the view as well (testView.resize) where the runtimes
 * would, as with an editor that lays out again.
 */
export const testEditor = {
  /** Shows or hides the editor without destroying its runtime. */
  setVisible(visible: boolean): void {
    getTestRuntime().setVisibility(visible);
  },
  /** Moves keyboard focus into or out of the editor. */
  setFocused(focused: boolean): void {
    getTestRuntime().setFocus(focused);
  },
  resize(size: Partial<EditorSize>): void {
    getTestRuntime().setEditorSize(size);
  },
  /**
   * The sizes the UI asked for with requestEditorSize(), held to the
   * editor's limits, in order: what a host was asked, whether it gave them
   * (`editor: { applyRequests: false }` simulates one that does not).
   */
  requests(): readonly { width: number; height: number }[] {
    return getTestRuntime().requestedEditorSizes();
  },
};

/**
 * Publish a declared native event, as the plugin's native code does: the
 * UI's subscribers (`events.<name>` of soundor:native) receive `value`.
 */
export function emitNative(name: string, value?: unknown): void {
  getTestRuntime().emitNativeEvent(name, value);
}

/**
 * Publish a declared native stream's latest value, as the plugin's native
 * code does: `streams.<name>.get()` of soundor:native returns it, and its
 * subscribers receive it now with the next sequence number.
 */
export function publishStream(name: string, value: unknown): void {
  getTestRuntime().publishNativeStream(name, value);
}

/** Register a declared simulated native method with an ordinary function or vi.fn(). */
export function mockNative(
  name: string,
  implementation: (...args: never[]) => unknown,
): void {
  getTestRuntime().mockNative(name, implementation);
}
