// The plugin of Soundor's end-to-end regression suite (e2e/): one of each
// thing the engine and the VST3 runtime do between a host and a plugin's UI,
// each with an effect a test can see, read or hear. It is not an example:
// keep it plain, and change it only with the tests that rely on it.
import { defineSoundorConfig } from '@soundor/config';
import { vst3Runtime } from '@soundor/vst3-runtime';
import { webRuntime } from '@soundor/web-runtime';

export default defineSoundorConfig({
  plugin: {
    id: 'dev.soundor.e2e',
    name: 'Soundor E2E',
    kind: 'effect',
    categories: ['utility'],
    vendor: { name: 'Soundor', website: 'https://soundor.dev' },
  },
  audio: {
    buses: {
      input: { direction: 'input', name: 'Input' },
      output: { direction: 'output', name: 'Output' },
    },
    layouts: { stereo: { input: 'stereo', output: 'stereo' } },
    defaultLayout: 'stereo',
  },
  // Laid out again at every size (src/app/app.tsx fills the view).
  editor: {
    width: 720,
    height: 540,
    minWidth: 480,
    minHeight: 360,
    maxWidth: 1440,
    maxHeight: 1080,
    resizable: true,
    resize: 'layout',
  },
  runtimes: [vst3Runtime(), webRuntime({ inputs: './web/inputs.ts' })],
  schema: {
    // Schema 1 called `gain` `volume`: the Rust migrate renames it, in a
    // project and in each preset value it holds.
    version: 2,
    types: {
      Pad: { enum: ['none', 'half', 'tenth'] },
      Side: { enum: ['a', 'b'] },
      Version: { struct: { name: 'string', sound: 'preset' } },
    },
    parameters: {
      gain: { type: 'float32', label: 'Gain', min: 0, max: 2, default: 1 },
      mode: {
        type: 'choice',
        label: 'Mode',
        options: [
          { value: 'clean', label: 'Clean' },
          { value: 'invert', label: 'Invert' },
        ],
        default: 'clean',
      },
      bypass: {
        type: 'boolean',
        label: 'Bypass',
        default: false,
        role: 'bypass',
      },
      // Scales the output too. A preset load sets it back to 1.
      trim: {
        type: 'float32',
        label: 'Trim',
        min: 0,
        max: 1,
        default: 1,
        preset: 'reset',
      },
      // Plays what the processor sees of the plugin's editors instead: 0
      // none, 0.25 one open, 0.75 a visible one. The UI has no control for it.
      watch: {
        type: 'boolean',
        label: 'Watch editors',
        default: false,
        preset: 'reset',
      },
    },
    // `note` is the UI's, saved with the session; `level` the processor's too.
    // Both are in presets, which carry no state otherwise. `takes` lasts as
    // long as the instance, and `delta`, which makes the processor play what
    // it changes, as long as an editor is open.
    state: {
      note: { type: 'string', default: '', preset: true },
      // Enums the processor reads: `pad` scales the output, `pads` too, each.
      pad: { type: 'Pad', default: 'none', audio: true },
      pads: { type: 'Pad[]', default: [], audio: true, maxLength: 4 },
      level: { type: 'float32', default: 1, audio: true, preset: true },
      // Settings as values: the other side of A/B, slots and named versions.
      compareSide: { type: 'Side', default: 'a' },
      compareOther: { type: 'preset?', default: null },
      slots: { type: 'preset[]', default: [], maxLength: 4 },
      versions: { type: 'Version[]', default: [], maxLength: 8 },
      takes: { type: 'int32', default: 0, lifetime: 'instance' },
      delta: {
        type: 'boolean',
        default: false,
        audio: true,
        lifetime: 'editor',
        preset: 'reset',
      },
    },
  },
  presets: [
    { id: 'unity', name: 'Unity' },
    {
      id: 'quiet-invert',
      name: 'Quiet invert',
      parameters: { gain: 0.5, mode: 'invert' },
      state: { note: 'Quiet invert', level: 0.5 },
    },
  ],
  native: {
    methods: {
      // Synchronous, with the controller's local store.
      reverse: { args: { text: 'string' }, returns: 'string' },
      // The controller's lifecycle hooks so far, and a size asked of its
      // editors.
      hooks: { returns: 'string' },
      askSize: {
        args: { width: 'float32', height: 'float32' },
        returns: 'string',
      },
      // Async: counted on the control thread, settled later.
      countLater: { returns: 'int32', async: true },
    },
    // Sent by countLater once it counted.
    events: { counted: { count: 'int32' } },
    // The processor's last block: its peak, and its first samples.
    streams: {
      peak: { type: 'float32' },
      scope: { type: 'buffer<float32>', maxLength: 64 },
    },
  },
});
