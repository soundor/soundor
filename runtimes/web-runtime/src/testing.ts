/**
 * Internal test support: temporary projects and a {@link LifecycleContext}
 * builder. Pure (no test framework imports); not an entry point, so it is
 * tree-shaken out of the published bundles.
 */

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createCodegenSink,
  createNodeFileSystem,
  createProjectPaths,
  resolveConfig,
  writeGeneratedFiles,
  type CollectingCodegenSink,
  type LifecycleContext,
  type Logger,
  type LibraryBuildRequest,
  type LibraryBuildContext,
  type ResolvedSoundorConfig,
} from '@soundor/runtime-sdk';

import type { WebOptions } from './options';

/** The package's browser sources, which Vite serves directly in tests. */
export const SOURCE_CLIENT_DIR = fileURLToPath(
  new URL('./client/', import.meta.url),
);

export const testConfig: ResolvedSoundorConfig = resolveConfig({
  plugin: { id: 'com.example.basic', name: 'Soundor Basic' },
  runtimes: [],
  schema: {
    parameters: {
      gain: { type: 'float32', label: 'Gain', min: 0, max: 1, default: 0.5 },
    },
  },
});

/** A logger that records what it is given. */
export interface RecordingLogger extends Logger {
  readonly lines: { level: string; message: string }[];
}

export function recordingLogger(): RecordingLogger {
  const lines: { level: string; message: string }[] = [];
  const record =
    (level: string) =>
    (message: string): void => {
      lines.push({ level, message });
    };
  const logger: RecordingLogger = {
    lines,
    debug: record('debug'),
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
    pipe: () => {},
    child: () => logger,
  };
  return logger;
}

export interface MakeCtxOptions {
  readonly options?: WebOptions;
  readonly mode?: 'debug' | 'production';
  readonly signal?: AbortSignal;
  readonly ui?: LifecycleContext['ui'];
  /** The project's Rust crate; a fake that records builds by default, none with null. */
  readonly lib?: LibraryBuildContext | null;
}

/** A fake Rust crate: records builds, and writes an empty, valid module. */
export interface FakeLibrary extends LibraryBuildContext {
  readonly requests: LibraryBuildRequest[];
}

export function fakeLibrary(root: string): FakeLibrary {
  const requests: LibraryBuildRequest[] = [];
  return {
    manifest: join(root, 'lib', 'Cargo.toml'),
    sdk: {
      manifest: join(
        root,
        '.soundor',
        'generated',
        'rust',
        'soundor',
        'Cargo.toml',
      ),
      version: '0.0.0-test',
    },
    requests,
    build: async (request) => {
      requests.push(request);
      const path = join(root, '.soundor', 'cache', 'lib', 'processor.wasm');
      await mkdir(join(root, '.soundor', 'cache', 'lib'), {
        recursive: true,
      });
      await writeFile(path, Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0]));
      return { path, target: request.target ?? 'wasm32-unknown-unknown' };
    },
    // A crate without dependencies, as the starter is.
    notices: async () => ({ notices: [], issues: [], unused: [] }),
  };
}

export interface TestCtx extends LifecycleContext<WebOptions> {
  readonly codegen: CollectingCodegenSink;
  readonly logger: RecordingLogger;
}

/** A context for a project at `root`, on the real filesystem. */
export function makeCtx(root: string, overrides: MakeCtxOptions = {}): TestCtx {
  return {
    phase: 'gen',
    mode: overrides.mode ?? 'debug',
    runtimeConfig: { id: 'web', options: overrides.options ?? {} },
    options: overrides.options ?? {},
    paths: createProjectPaths({
      root,
      config: 'soundor.config.ts',
      runtimeId: 'web',
    }),
    logger: recordingLogger(),
    fs: createNodeFileSystem(root),
    codegen: createCodegenSink(),
    ui: overrides.ui,
    signing: { macos: { identity: '-', source: 'default' } },
    signal: overrides.signal ?? new AbortController().signal,
    ...(overrides.lib === null
      ? {}
      : { lib: overrides.lib ?? fakeLibrary(root) }),
  };
}

/** A new, empty project directory. */
export function tempProject(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'web-runtime-'));
}

/** Writes what a context's codegen collected, as `soundor gen` would. */
export async function writeGenerated(ctx: TestCtx): Promise<void> {
  await writeGeneratedFiles(ctx.fs, ctx.paths.gen, ctx.codegen.files());
}

/** A 1×1 PNG. */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
export const PNG_ID = '0123456789abcdef.png';

/**
 * Writes a UI bundle as the CLI's bundler leaves it (`bundle.mjs`, the ES
 * module the Web loads, assets, `manifest.json`, then `build-id`), and
 * returns its context.
 */
export async function writeUiBundle(
  dir: string,
  code: string,
  buildId = 'build-1',
): Promise<{ dir: string; module: string }> {
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'bundle.mjs'), code);
  await writeFile(join(dir, 'assets', PNG_ID), PNG);
  await writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({
      module: 'bundle.mjs',
      mode: 'production',
      assets: [
        { id: PNG_ID, source: 'src/logo.png', type: 'image/png', size: 68 },
      ],
    }),
  );
  await writeFile(join(dir, 'modules.json'), '{"modules":[]}');
  await writeFile(join(dir, 'build-id'), buildId);
  return { dir, module: 'bundle.mjs' };
}
