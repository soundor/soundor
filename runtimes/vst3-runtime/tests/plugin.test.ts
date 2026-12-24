// The test plugin (tests/plugin), built by the VST3 runtime, in a real VST3
// host (@soundor/vst3-host): what a DAW does with it, checked by what comes
// out. `pnpm test:plugin` builds it first; on Linux, the editor tests need
// an X display (CI runs them under xvfb-run).

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  launchHost,
  midiInput,
  midiOutput,
  type LaunchOptions,
  type ParameterInfo,
  type Vst3Host,
} from '@soundor/vst3-host';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { classIds, parameterVstId } from '../src/descriptor';

const plugin = fileURLToPath(
  new URL(
    './plugin/.soundor/dist/vst3/Soundor VST3 Test.vst3',
    import.meta.url,
  ),
);
// The user's preset folder: a temporary one on Linux, where the plugin
// takes the documents folder from XDG_DOCUMENTS_DIR, which hosts inherit.
const documents = mkdtempSync(join(tmpdir(), 'soundor-documents-'));
process.env['XDG_DOCUMENTS_DIR'] = documents;
const presetFolder = join(documents, 'Soundor', 'Soundor VST3 Test', 'Presets');
afterAll(() => rmSync(documents, { recursive: true, force: true }));

// Linux needs an X server; macOS and Windows runners have a desktop.
const display =
  process.platform !== 'linux' ||
  (process.env['DISPLAY'] !== undefined && process.env['DISPLAY'] !== '');
/**
 * A class id as the VST3 host reports it: its bytes in order. On Windows the
 * SDK keeps an id as a GUID, whose first three groups are little-endian, so
 * the bytes of the id hosts write (FUID::toString, moduleinfo.json) differ.
 */
function hostClassId(id: string): string {
  if (process.platform !== 'win32') return id;
  const swap = (hex: string) => hex.match(/../g)!.reverse().join('');
  return (
    swap(id.slice(0, 8)) +
    swap(id.slice(8, 12)) +
    swap(id.slice(12, 16)) +
    id.slice(16)
  );
}

/** The view the host gives the editor (VST3's platform type strings). */
function platformType(): string {
  if (process.platform === 'darwin') return 'NSView';
  if (process.platform === 'win32') return 'HWND';
  return 'X11EmbedWindowID';
}

// Linux: Instances.cpp, which `pnpm test:native` builds (another build of
// the tests: SOUNDOR_VST3_INSTANCES). CI requires it; elsewhere its test is
// skipped without it.
const instances =
  process.env['SOUNDOR_VST3_INSTANCES'] ??
  fileURLToPath(
    new URL(
      '../native/build/dev/tests/soundor_vst3_instances',
      import.meta.url,
    ),
  );
const runInstances =
  process.platform === 'linux' &&
  (existsSync(instances) || process.env['CI'] !== undefined);

const hosts: Vst3Host[] = [];
async function open(
  editor = false,
  processMode?: LaunchOptions['processMode'],
): Promise<Vst3Host> {
  if (!existsSync(plugin))
    throw new Error(
      `${plugin} is missing: run \`pnpm test:plugin\`, which builds it first.`,
    );
  const host = await launchHost({
    plugin,
    editor,
    processMode,
    sampleRate: 48000,
    blockSize: 256,
  });
  hosts.push(host);
  return host;
}
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.close()));
});

const FRAMES = 256;
function constant(value: number): Float32Array[] {
  return [
    new Float32Array(FRAMES).fill(value),
    new Float32Array(FRAMES).fill(value),
  ];
}
/** The last output sample of the main bus's first channel. */
async function output(host: Vst3Host, input = 0.5): Promise<number> {
  const result = await host.process({ inputs: [constant(input)] });
  return result.outputs[0]![0]![FRAMES - 1]!;
}
function parameter(parameters: ParameterInfo[], id: string): ParameterInfo {
  const found = parameters.find(
    (candidate) => candidate.id === parameterVstId(id),
  );
  if (found === undefined) throw new Error(`no parameter ${id}`);
  return found;
}
function document(bytes: Uint8Array) {
  return JSON.parse(new TextDecoder().decode(bytes)) as {
    version: number;
    kind?: string;
    schema?: number;
    plugin?: { id: string; version: string };
    preset?: unknown;
    parameters: Record<string, unknown>;
    state: Record<string, unknown>;
  };
}

describe('the VST3 test plugin', () => {
  it('describes itself: classes, buses, MIDI, latency', async () => {
    const host = await open();
    const info = await host.getInfo();
    const ids = classIds('dev.soundor.test.vst3');
    expect(info).toMatchObject({
      name: 'Soundor VST3 Test',
      vendor: 'Soundor',
      version: '1.2.3',
      classId: hostClassId(ids.processor),
      separateController: true,
      hasController: true,
      latencySamples: 32,
      factory: { vendor: 'Soundor', url: 'https://soundor.dev' },
    });
    expect(info.subCategories).toEqual(['Fx', 'Tools']);
    expect(info.buses.audioInputs).toMatchObject([
      { name: 'Input', type: 'main', channels: 2 },
    ]);
    expect(info.buses.audioOutputs).toMatchObject([
      { name: 'Output', type: 'main', channels: 2 },
    ]);
    expect(info.buses.eventInputs).toHaveLength(1);
    expect(info.buses.eventOutputs).toHaveLength(1);
    const manifest = JSON.parse(
      readFileSync(`${plugin}/Contents/Resources/moduleinfo.json`, 'utf8'),
    ) as { Classes: { CID: string; 'Class Flags': number }[] };
    expect(manifest.Classes.map((entry) => entry.CID)).toEqual([
      ids.processor,
      ids.controller,
    ]);
    // Not distributable: the component and its controller share a process.
    expect(manifest.Classes.map((entry) => entry['Class Flags'])).toEqual([
      0, 0,
    ]);
  });

  it('ships the third-party notices of what it contains', () => {
    const licenses = `${plugin}/Contents/Resources/licenses`;
    const { format, components } = JSON.parse(
      readFileSync(`${licenses}/licenses.json`, 'utf8'),
    ) as {
      format: number;
      components: { directory: string; files: string[] }[];
    };
    expect(format).toBe(1);
    const directories = components.map((component) => component.directory);
    // The engine's own, as its archive carries them, the adapter's SDK, and
    // the crates linked into the binary. The UI imports no npm package; its
    // lowered code has Babel's helpers.
    expect(directories).toEqual(
      expect.arrayContaining([
        'engine/engine',
        'engine/hermes',
        'engine/skia',
        'engine/yoga',
        'vst3-sdk',
        expect.stringMatching(/^rust\/soundor@\d/),
        expect.stringMatching(/^rust\/soundor-vst3@\d/),
        expect.stringMatching(/^rust\/std@\d/),
      ]),
    );
    expect(
      directories.filter((entry) => entry.startsWith('javascript/')),
    ).toEqual([expect.stringMatching(/^javascript\/@babel\/helpers@\d/)]);
    for (const component of components)
      for (const file of component.files)
        expect(existsSync(`${licenses}/${file}`), file).toBe(true);
    expect(
      readFileSync(`${licenses}/THIRD-PARTY-NOTICES.txt`, 'utf8'),
    ).toContain('Third-party notices: Soundor VST3 Test');
  });

  it('reports the Rust processor tail with the editor closed', async () => {
    const host = await open();
    expect((await host.getInfo()).tailSamples).toBe(48000);

    await host.setParameter(parameterVstId('gain'), { plain: 0.5 });
    await output(host);
    expect((await host.getInfo()).tailSamples).toBe(24000);

    await host.setParameter(parameterVstId('gain'), { plain: 0 });
    await host.setParameter(parameterVstId('steps'), { plain: -1 });
    await output(host);
    expect((await host.getInfo()).tailSamples).toBe(24000);

    await host.setParameter(parameterVstId('steps'), { plain: 0 });
    await output(host);
    expect((await host.getInfo()).tailSamples).toBe(0);
  });

  it("gives the host the parameters, with the config's text and flags", async () => {
    const host = await open();
    const parameters = await host.getParameters();
    const gain = parameter(parameters, 'gain');
    expect(gain).toMatchObject({
      title: 'Gain',
      units: 'x',
      stepCount: 0,
      plain: 1,
    });
    expect(gain.flags).toMatchObject({
      canAutomate: true,
      readOnly: false,
      bypass: false,
    });
    expect(gain.normalized).toBeCloseTo(0.5);
    expect(gain.display).toMatch(/^1(\.0+)?( ?x)?$/);
    expect(parameter(parameters, 'mode')).toMatchObject({
      stepCount: 1,
      display: 'Clean',
    });
    expect(parameter(parameters, 'mode').flags.list).toBe(true);
    expect(parameter(parameters, 'steps')).toMatchObject({
      stepCount: 8,
      plain: 0,
    });
    expect(parameter(parameters, 'bypass').flags.bypass).toBe(true);
    expect(parameter(parameters, 'peak').flags).toMatchObject({
      readOnly: true,
      canAutomate: false,
    });
    // No program list (factory presets are the plugin's own); MIDI controllers as hidden parameters.
    expect(
      parameters.filter((candidate) => candidate.flags.programChange),
    ).toHaveLength(0);
    expect(
      parameters.filter((candidate) => candidate.flags.hidden),
    ).toHaveLength(16 * 131);
    // Text the host types, parsed by the parameter's own expression.
    await host.setParameter(parameterVstId('mode'), { plain: 1 });
    expect((await host.getParameter(parameterVstId('mode'))).display).toBe(
      'Invert',
    );
  });

  it('processes audio with the parameters the host automates', async () => {
    const host = await open();
    expect(await output(host)).toBeCloseTo(0.5);
    await host.setParameter(parameterVstId('gain'), { plain: 2 });
    expect(await output(host)).toBeCloseTo(1);
    await host.setParameter(parameterVstId('mode'), { plain: 1 });
    expect(await output(host)).toBeCloseTo(-1);
    await host.setParameter(parameterVstId('bypass'), { plain: 1 });
    expect(await output(host)).toBeCloseTo(0.5);
    // Changes inside a block, as automation sends them: the block's last value.
    const result = await host.process({
      inputs: [constant(0.25)],
      parameterChanges: [
        { id: parameterVstId('bypass'), value: 0, time: 0 },
        { id: parameterVstId('mode'), value: 0, time: 0 },
        { id: parameterVstId('gain'), value: 0.75, time: 10 },
      ],
    });
    expect(result.outputs[0]![1]![FRAMES - 1]).toBeCloseTo(0.25 * 1.5);
  });

  it('reports the read-only parameter the processing publishes', async () => {
    const host = await open();
    const result = await host.process({ inputs: [constant(0.4)] });
    const change = result.parameterChanges.find(
      (entry) => entry.id === parameterVstId('peak'),
    );
    expect(change?.value).toBeCloseTo(0.4 / 4);
  });

  it('takes MIDI in and gives it out, notes an octave up, controllers mapped', async () => {
    const host = await open();
    const result = await host.process({
      inputs: [constant(0)],
      events: [
        midiInput({
          message: { type: 'noteOn', channel: 1, note: 60, velocity: 100 },
          sampleOffset: 7,
        }),
        midiInput({
          message: {
            type: 'controlChange',
            channel: 2,
            controller: 74,
            value: 64,
          },
          sampleOffset: 9,
        }),
        midiInput({
          message: { type: 'noteOff', channel: 1, note: 60, velocity: 0 },
          sampleOffset: 100,
        }),
      ],
    });
    const messages = result.events
      .map(midiOutput)
      .filter((event) => event !== null);
    expect(messages).toEqual([
      expect.objectContaining({
        message: { type: 'noteOn', channel: 1, note: 72, velocity: 100 },
        sampleOffset: 7,
      }),
      expect.objectContaining({
        message: {
          type: 'controlChange',
          channel: 2,
          controller: 74,
          value: 64,
        },
        sampleOffset: 9,
      }),
      expect.objectContaining({
        message: expect.objectContaining({
          type: 'noteOff',
          channel: 1,
          note: 72,
        }),
        sampleOffset: 100,
      }),
    ]);
  });

  it('saves and restores its state: parameters and persistent state, in a new instance', async () => {
    const host = await open();
    await host.setParameter(parameterVstId('gain'), { plain: 1.5 });
    const saved = await host.getState();
    const json = document(saved.component);
    expect(json).toMatchObject({
      version: 1,
      parameters: { gain: 1.5, mode: 'clean', steps: 0, bypass: false },
      state: { label: 'Init', level: 0.25, pattern: [1, 2, 3] },
    });
    // A project reopened: a new instance, the saved state, its values
    // told to the host again.
    await host.recreate();
    expect(await output(host)).toBeCloseTo(0.5);
    const restarts: string[][] = [];
    host.on('restart', ({ reasons }) => restarts.push(reasons));
    await host.setState(saved);
    await expect.poll(() => restarts).toContainEqual(['paramValuesChanged']);
    expect((await host.getParameter(parameterVstId('gain'))).plain).toBeCloseTo(
      1.5,
    );
    expect(await output(host)).toBeCloseTo(0.75);
    // Persistent state the processor reads: `level` doubled doubles the output.
    const louder = { ...json, state: { ...json.state, level: 0.5 } };
    await host.setState({
      component: new TextEncoder().encode(JSON.stringify(louder)),
      controller: saved.controller,
    });
    expect(await output(host)).toBeCloseTo(1.5);
    expect(document((await host.getState()).component).state).toMatchObject({
      level: 0.5,
    });
  });

  it('restores a project that no longer fits as far as it can, and tells the Rust controller', async () => {
    const host = await open();
    await host.setState({
      component: new TextEncoder().encode(
        JSON.stringify({
          version: 1,
          written: 'by a later release',
          parameters: { gain: 9, mode: 'warm', removed: 1 },
          state: {
            label: 'Old',
            level: 'loud',
            pattern: [1, 2, 3, 4, 5, 6, 7, 8, 9],
          },
        }),
      ),
      controller: new Uint8Array(),
    });
    // gain clamped to 2, level back to its default (0.25 is unity).
    expect((await host.getParameter(parameterVstId('gain'))).plain).toBe(2);
    expect(await output(host)).toBeCloseTo(1);
    await expect
      .poll(async () => document((await host.getState()).component).state)
      .toMatchObject({
        // gain, mode, steps, bypass, peak, hostSnapshot, level, pattern.
        label: 'Repaired 8',
        level: 0.25,
        pattern: [1, 2, 3, 4, 5, 6, 7, 8],
      });
    expect(
      document((await host.getState()).component).parameters,
    ).toMatchObject({ gain: 2, mode: 'clean', steps: 0, bypass: false });
  });

  it("migrates an earlier schema's project with the plugin's migrate function", async () => {
    const host = await open();
    const current = document((await host.getState()).component);
    expect(current.schema).toBe(2);
    const { label, ...state } = current.state;
    await host.setState({
      component: new TextEncoder().encode(
        JSON.stringify({
          ...current,
          schema: 1,
          state: { ...state, caption: 'Saved by 1.0' },
        }),
      ),
      controller: new Uint8Array(),
    });
    expect(label).toBe('Init');
    expect(document((await host.getState()).component)).toMatchObject({
      schema: 2,
      state: { label: 'Saved by 1.0' },
    });
  });

  it("saves a later schema's project as it was until the first edit", async () => {
    const host = await open();
    const current = document((await host.getState()).component);
    const later = new TextEncoder().encode(
      JSON.stringify({
        ...current,
        schema: 3,
        state: { ...current.state, added: [1, 2] },
      }),
    );
    await host.setState({ component: later, controller: new Uint8Array() });
    await output(host);
    expect(new TextDecoder().decode((await host.getState()).component)).toBe(
      new TextDecoder().decode(later),
    );
    await host.setParameter(parameterVstId('gain'), { plain: 0.5 });
    await output(host);
    const saved = document((await host.getState()).component);
    expect(saved.schema).toBe(2);
    expect(saved.state).not.toHaveProperty('added');
  });

  it('refuses a state that is not its own', async () => {
    const host = await open();
    await host.setParameter(parameterVstId('gain'), { plain: 0.5 });
    await expect(
      host.setState({
        component: new TextEncoder().encode('{"version":9}'),
        controller: new Uint8Array(),
      }),
    ).rejects.toThrow(/rejected the state/);
    expect(await output(host)).toBeCloseTo(0.25);
  });

  it('runs instances independently', async () => {
    const [first, second] = await Promise.all([open(), open()]);
    await first!.setParameter(parameterVstId('gain'), { plain: 2 });
    await second!.setParameter(parameterVstId('gain'), { plain: 0.5 });
    expect(await output(first!)).toBeCloseTo(1);
    expect(await output(second!)).toBeCloseTo(0.25);
  });

  // Windows exports what the adapter dllexports (link.ts), checked by pluginval loading it.
  it.runIf(process.platform === 'linux' || process.platform === 'darwin')(
    'exports only its three VST3 entry points',
    () => {
      const linux = process.platform === 'linux';
      const result = spawnSync(
        'nm',
        linux
          ? [
              '-D',
              '--defined-only',
              `${plugin}/Contents/x86_64-linux/Soundor VST3 Test.so`,
            ]
          : ['-gU', `${plugin}/Contents/MacOS/Soundor VST3 Test`],
        { encoding: 'utf8' },
      );
      expect(result.status, result.stderr).toBe(0);
      const symbols = result.stdout
        .trim()
        .split('\n')
        .map((line) => line.split(' ').pop());
      expect(symbols.sort()).toEqual(
        linux
          ? ['GetPluginFactory', 'ModuleEntry', 'ModuleExit']
          : ['_GetPluginFactory', '_bundleEntry', '_bundleExit'],
      );
    },
  );

  it.runIf(runInstances)(
    'shares one process with its other instances and another build of itself',
    () => {
      // Another binary of the plugin (another version, as the process sees it).
      const directory = mkdtempSync(join(tmpdir(), 'soundor-vst3-'));
      try {
        const copy = join(directory, 'Soundor VST3 Copy.vst3');
        cpSync(plugin, copy, { recursive: true });
        renameSync(
          join(copy, 'Contents/x86_64-linux/Soundor VST3 Test.so'),
          join(copy, 'Contents/x86_64-linux/Soundor VST3 Copy.so'),
        );
        const result = spawnSync(instances, [plugin, copy], {
          encoding: 'utf8',
          timeout: 120_000,
        });
        expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
        expect(result.stdout).toContain('4 instances of 2 modules: ok');
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );

  it.runIf(runInstances && display)(
    'lets the host exit after an editor called an async method',
    () => {
      const result = spawnSync(instances, ['--editor', plugin], {
        encoding: 'utf8',
        timeout: 120_000,
      });
      const output = `${result.stdout}${result.stderr}`;
      expect(result.stdout, output).toContain('closed and unloaded: ok');
      // A crash as the process exits, after main() returned.
      expect(result.signal, output).toBeNull();
      expect(result.status, output).toBe(0);
    },
  );

  it.runIf(display)(
    'reports the host and offline processing to the editor',
    async () => {
      const host = await open(true, 'offline');
      await host.openEditor();
      await host.process({
        inputs: [constant(0.5)],
        transport: { playing: true, tempo: 135 },
      });
      await expect
        .poll(async () => {
          const snapshot = document((await host.getState()).component).state[
            'hostSnapshot'
          ];
          return typeof snapshot === 'string' && snapshot
            ? JSON.parse(snapshot)
            : null;
        })
        .toMatchObject({
          hostName: 'Soundor VST3 Host',
          sampleRate: 48000,
          blockSize: 256,
          samplePrecision: 'float32',
          processingMode: 'offline',
          transport: { playing: true, bpm: 135 },
        });
    },
  );

  it.runIf(display)(
    'marks the project modified when the UI changes its persistent state',
    async () => {
      const host = await open(true);
      await host.openEditor();
      const dirty: boolean[] = [];
      host.on('dirty', (event) => dirty.push(event.dirty));
      // The UI saves what it sees of the host, the transport included, into
      // `hostSnapshot`.
      await host.process({
        inputs: [constant(0.5)],
        transport: { playing: true, tempo: 135 },
      });
      await expect.poll(() => dirty).toContain(true);
    },
  );

  it.runIf(display)(
    'tells the host the parameters of a preset the UI loaded',
    async () => {
      const host = await open(true);
      const edits: number[] = [];
      host.on('performEdit', ({ id, value }) => {
        if (id === parameterVstId('gain')) edits.push(value);
      });
      await host.openEditor();
      // A restored label naming a preset makes the UI load it (src/main.ts).
      const current = await host.getState();
      const saved = document(current.component);
      await host.setState({
        component: new TextEncoder().encode(
          JSON.stringify({
            ...saved,
            state: { ...saved.state, label: 'Load quiet' },
          }),
        ),
        controller: current.controller,
      });
      await expect.poll(() => edits.at(-1)).toBe(0.25);
      expect(
        (await host.getParameter(parameterVstId('gain'))).plain,
      ).toBeCloseTo(0.5);
      // The component saves the selection with the project, and a project
      // that saved one keeps it, even a preset that is gone.
      await expect
        .poll(async () => document((await host.getState()).component).preset)
        .toEqual({ source: 'factory', id: 'quiet', name: 'Quiet' });
      const after = document((await host.getState()).component);
      expect(after).toMatchObject({
        version: 1,
        kind: 'project',
        plugin: { id: expect.any(String), version: expect.any(String) },
      });
      const gone = { source: 'user', id: 'gone', name: 'Mine' };
      await host.setState({
        component: new TextEncoder().encode(
          JSON.stringify({ ...after, preset: gone }),
        ),
        controller: current.controller,
      });
      expect(document((await host.getState()).component).preset).toEqual(gone);
    },
  );

  it.runIf(display && process.platform === 'linux')(
    "saves the UI's user presets as files in the user's preset folder",
    async () => {
      const host = await open(true);
      await host.openEditor();
      // A restored label naming the save makes the UI save (src/main.ts).
      const current = await host.getState();
      const saved = document(current.component);
      await host.setState({
        component: new TextEncoder().encode(
          JSON.stringify({
            ...saved,
            state: { ...saved.state, label: 'Save mine' },
          }),
        ),
        controller: current.controller,
      });
      const file = join(presetFolder, 'Mine.preset.json');
      await expect.poll(() => existsSync(file)).toBe(true);
      expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
        version: 1,
        kind: 'preset',
        plugin: { id: 'dev.soundor.test.vst3' },
        name: 'Mine',
      });
      // Selected, and saved with the project.
      await expect
        .poll(async () => document((await host.getState()).component).preset)
        .toEqual({ source: 'user', id: 'Mine', name: 'Mine' });
      rmSync(file);
    },
  );

  it.runIf(display)(
    'opens, resizes and closes its editor, again and again',
    async () => {
      const host = await open(true);
      for (let round = 0; round < 2; round++) {
        const opened = await host.openEditor();
        expect(opened).toMatchObject({
          open: true,
          width: 320,
          height: 240,
          resizable: true,
          platformType: platformType(),
        });
        await expect
          .poll(
            async () =>
              document((await host.getState()).component).state['label'],
          )
          .toBe('Doubled 42');
        // Audio goes on while it is open.
        expect(await output(host)).toBeCloseTo(0.5);
        expect(await host.resizeEditor(400, 300)).toMatchObject({
          width: 400,
          height: 300,
        });
        // Held to the config's limits.
        expect(await host.resizeEditor(2000, 2000)).toMatchObject({
          width: 640,
          height: 480,
        });
        expect(await host.closeEditor()).toMatchObject({ open: false });
      }
      expect(await output(host)).toBeCloseTo(0.5);
    },
  );
});
