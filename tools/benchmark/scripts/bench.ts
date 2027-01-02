// The benchmark in the native engine, headless: builds the UI bundle and
// soundor_run_ui (the native `bench` preset, Release), runs the scenarios
// several times, and prints the median of each measure with its spread
// across runs: what a frame cost (time), and what it did (work: native calls,
// style changes, layouts, uploads...).
//
//   pnpm bench [--only <group or scenario>,...] [--runs 5] [--frames 120]
//              [--warmup 30] [--size 700x520]
//              [--backend vulkan|opengl|metal|d3d11] [--software]
//              [--save <name>] [--against <name>] [--baseline <report.json>]
//              [--threshold 3] [--check] [--out <report.json>] [--no-build]
//              [--source] [--script-scale] [--pr]
//
// --pr writes the paired comparison as Markdown into .soundor/bench/, ready
// to paste into the change's PR description (scripts/pr.ts). It needs
// --against; nothing benchmark-shaped is committed: the numbers live in the
// PR description and in the full report under .soundor/bench/.
//
// The bundle runs as a built plugin runs it: compiled to Hermes bytecode by
// the same build's hermesc (build/bench/soundor-compile-js.cmake); --source
// runs its JavaScript source instead. A saved build from before (QuickJS
// bytecode, bundle.js.qjsbc) still runs as it was saved.
//
// Comparing: --save keeps this build (soundor_run_ui and the UI bundle) under
// .soundor/bench/builds/<name>; --against runs a saved build and this one
// alternately in the same session and compares them. That is the comparison
// to trust: a machine drifts by several percent between sessions (heat, other
// load), which an earlier report (--baseline) cannot tell from a change.
// Differences smaller than both sides' spread, or than --threshold percent,
// are not marked. --check exits with 1 when something got worse.
//
// Every report goes to .soundor/bench/ (and to --out).

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { prMarkdown, type BuildFacts, type Change } from './pr.ts';

const benchmark = path.resolve(import.meta.dirname, '..');
const native = path.resolve(benchmark, '../../engine');

const { values: options } = parseArgs({
  options: {
    only: { type: 'string' },
    'script-scale': { type: 'boolean', default: false },
    animations: { type: 'string', default: 'js' },
    runs: { type: 'string', default: '5' },
    frames: { type: 'string', default: '600' },
    warmup: { type: 'string', default: '30' },
    size: { type: 'string', default: '700x520' },
    backend: { type: 'string' },
    software: { type: 'boolean', default: false },
    save: { type: 'string' },
    against: { type: 'string' },
    baseline: { type: 'string' },
    threshold: { type: 'string', default: '3' },
    check: { type: 'boolean', default: false },
    out: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    source: { type: 'boolean', default: false },
    pr: { type: 'boolean', default: false },
  },
});

if (!['js', 'native'].includes(options.animations))
  throw new RangeError('animations must be js or native');
const runs = Number(options.runs);
const frames = Number(options.frames);
const warmup = Number(options.warmup);
const threshold = Number(options.threshold);
for (const [name, value, minimum] of [
  ['runs', runs, 1],
  ['frames', frames, 1],
  ['warmup', warmup, 0],
] as const) {
  if (!Number.isSafeInteger(value) || value < minimum)
    throw new RangeError(`${name} must be an integer >= ${minimum}`);
}
if (!Number.isFinite(threshold) || threshold < 0)
  throw new RangeError('threshold must be nonnegative');
if (
  !/^\d+x\d+$/.test(options.size) ||
  options.size.split('x').some((each) => Number(each) <= 0)
)
  throw new RangeError('size must be positive WIDTHxHEIGHT');
const only = options.only
  ?.split(',')
  .map((each) => each.trim())
  .filter(Boolean);
if (options.pr && !options.against) {
  throw new Error(
    '--pr needs --against: it describes a paired comparison (save the base with --save first)',
  );
}

/** soundor_run_ui's --json report (see tests/tools/RunUi.cpp). */
interface Distribution {
  mean: number;
  p50: number;
  p95: number;
  max: number;
  p99?: number;
  standardDeviation?: number;
}
interface NativeCalls {
  perFrame: number;
  ms: number;
}
interface Phase {
  name: string;
  frames: number;
  ticks: number;
  idleTicks: number;
  idleTickMs: number;
  fps: number;
  frameMs: Distribution;
  tickMs: Distribution;
  allTickMs?: Distribution;
  buildMs: Distribution;
  compositeMs: Distribution;
  layersRasterized: number;
  gpuReadbacks: number;
  bytesUploaded: number;
  textureAllocations: number;
  cachedRasterBytesMax?: number;
  animationStorageBytesAtStart?: number;
  tickSteps?: { nativeAnimations?: number };
  nativeCalls: { ui: NativeCalls; canvas: NativeCalls; webgl: NativeCalls };
  surface: {
    styleChanges: number;
    layoutPasses: number;
    layoutMs: number;
    invalidations: number;
    svgSceneUpdates?: number;
    svgPathParses?: number;
    svgDraws?: number;
  };
  // `collections` from Hermes builds, `allocations` (C allocator blocks)
  // from QuickJS ones.
  engine: {
    collections?: number;
    allocations?: number;
    allocatedBytes: number;
    heapBytesMax: number;
    /** Resident memory at the end of a frame's largest sample. */
    rssBytesMax?: number;
  };
}
/** What the benchmark's soundorBenchmark.run() resolves to, per scenario. */
interface ScenarioResult {
  scenario: string;
  scriptAverage: number;
  updateAverage: number;
  renderAverage: number;
  drawCalls: number;
  triangles: number;
}
interface RunReport {
  /** Creating the host (its modules, the UI's entry) and the heap after. */
  startup?: {
    ms: number;
    heapBytes: number;
    objects: number;
    /** Resident at startup; older reports do not have it. */
    rssBytes?: number;
  };
  device: {
    backend: string;
    renderer: string;
    vendor: string;
    software: boolean;
  };
  outcome: string;
  phases: Phase[];
  value: ScenarioResult[] | null;
}

/**
 * The measures compared between runs, per scenario: times in milliseconds
 * per frame, and counts of work per frame (which do not depend on timing).
 * `compare: false`: shown, not compared (derived, or constant).
 */
const MEASURES = {
  frame: { label: 'frame ms', timing: true, compare: true },
  frameP95: { label: 'p95', timing: true, compare: true },
  frameP50: { label: 'p50', timing: true, compare: true },
  frameP99: { label: 'p99', timing: true, compare: true },
  frameMax: { label: 'max', timing: true, compare: true },
  frameDeviation: { label: 'stddev', timing: true, compare: true },
  tick: { label: 'tick', timing: true, compare: true },
  allTick: { label: 'all tick ms', timing: true, compare: true },
  allTickP95: { label: 'all tick p95', timing: true, compare: true },
  allTickP99: { label: 'all tick p99', timing: true, compare: true },
  build: { label: 'build', timing: true, compare: true },
  composite: { label: 'composite', timing: true, compare: true },
  script: { label: 'JS', timing: true, compare: true },
  update: { label: 'update', timing: true, compare: true },
  render: { label: 'render', timing: true, compare: true },
  nativeMs: { label: 'native calls', timing: true, compare: true },
  layoutMs: { label: 'layout', timing: true, compare: true },
  animationStorageKiB: {
    label: 'animation owned storage KiB',
    timing: false,
    compare: false,
  },
  animationMs: { label: 'native animation ms', timing: true, compare: true },
  cachedRasterKB: { label: 'cached raster KB', timing: false, compare: true },
  // A tick that renders nothing (a UI that does not change), per such tick.
  idleTick: { label: 'idle tick', timing: true, compare: true },
  fps: { label: 'fps', timing: false, compare: false },
  uiCalls: { label: 'ui calls', timing: false, compare: true },
  canvasCalls: { label: 'canvas calls', timing: false, compare: true },
  webglCalls: { label: 'WebGL calls', timing: false, compare: true },
  styleChanges: { label: 'styles', timing: false, compare: true },
  layouts: { label: 'layouts', timing: false, compare: true },
  invalidations: { label: 'invalidations', timing: false, compare: true },
  svgSceneUpdates: { label: 'SVG scene updates', timing: false, compare: true },
  svgPathParses: { label: 'SVG path parses', timing: false, compare: true },
  svgDraws: { label: 'SVG scene draws', timing: false, compare: true },
  // What the engine allocates and collects depends on the heap it is in
  // (when the garbage collector last ran), and so on what ran before: shown,
  // not compared. Hermes allocates in its own heap (allocated KB: its
  // objects) and collects (GCs); QuickJS counted C allocator blocks
  // (allocations).
  collections: { label: 'GCs', timing: false, compare: false },
  allocations: { label: 'allocations', timing: false, compare: false },
  allocatedKB: { label: 'allocated KB', timing: false, compare: false },
  rssKB: { label: 'RSS KB', timing: false, compare: false },
  rasterized: { label: 'rasterized', timing: false, compare: true },
  uploadedKB: { label: 'uploaded KB', timing: false, compare: true },
  readbacks: { label: 'read-backs', timing: false, compare: true },
  drawCalls: { label: 'draw calls', timing: false, compare: false },
} as const;
type Measure = keyof typeof MEASURES;

interface Statistic {
  median: number;
  min: number;
  max: number;
  /** Half the range across runs, relative to the median, in percent. */
  spread: number;
}
type Summary = Record<string, Record<Measure, Statistic>>;

interface Report {
  schema: 1;
  environment: {
    commit: string;
    dirty: boolean;
    date: string;
    backend: string;
    renderer: string;
    software: boolean;
    cpu: string;
    cores: number;
    platform: string;
    build?: BuildInfo;
  };
  config: {
    runs: number;
    frames: number;
    warmup: number;
    size: string;
    only?: string[];
    animations?: 'js' | 'native';
    animationStepMs?: number;
  };
  summary: Summary;
  runs: RunReport[];
  /** The saved build run alternately with this one (--against). */
  against?: { name: string; build: BuildInfo; summary: Summary };
}

/**
 * Startup, measured once a run: its time, what the engine's heap holds
 * after it (deterministic for a build, so compared as a count) and the
 * process's resident memory — the floor a plugin editor gets with nothing
 * of its own in it. Builds from before RSS was measured report it as NaN.
 */
const STARTUP = {
  startupMs: { label: 'startup ms', timing: true },
  heapKB: { label: 'engine heap KB', timing: false },
  rssKB: { label: 'RSS KB', timing: false },
} as const;
type StartupMeasure = keyof typeof STARTUP;

function startupOf(reports: RunReport[]): Record<StartupMeasure, Statistic> {
  return {
    startupMs: statistic(reports.map((report) => report.startup!.ms)),
    heapKB: statistic(
      reports.map((report) => report.startup!.heapBytes / 1024),
    ),
    rssKB: statistic(
      reports.map((report) =>
        report.startup!.rssBytes !== undefined
          ? report.startup!.rssBytes / 1024
          : NaN,
      ),
    ),
  };
}

/** A build of soundor_run_ui and the UI bundle, and where it came from. */
interface Build {
  runner: string;
  ui: string;
  info: BuildInfo;
}
interface BuildInfo {
  commit: string;
  dirty: boolean;
  date: string;
  hermesRevision?: string;
  compilerSha256?: string;
  runnerSha256?: string;
  bundleSha256?: string;
  execution?: 'source' | 'hermes-bytecode';
  buildType?: 'Release';
  collectBetweenPhases?: boolean;
  animationMode?: 'js' | 'native';
  scriptScale?: boolean;
}

function run(command: string, args: string[], cwd: string): void {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed (${result.status})`);
  }
}

function git(...args: string[]): string {
  const result = spawnSync('git', args, { cwd: benchmark, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : '';
}

/** The bench preset's script that compiles a module as its build does. */
function findCompiler(): string {
  const script = path.join(native, 'build/bench/soundor-compile-js.cmake');
  if (!existsSync(script)) {
    throw new Error(
      `${script} not found; configure it with \`cmake --workflow --preset bench\` in ${native}`,
    );
  }
  return script;
}

function hash(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function compilerInfo(): Pick<BuildInfo, 'hermesRevision' | 'compilerSha256'> {
  const script = readFileSync(findCompiler(), 'utf8');
  const revision = /set\(REVISION "([a-f0-9]+)"\)/.exec(script)?.[1];
  const compiler = /set\(HERMESC "([^"]+)"\)/.exec(script)?.[1];
  if (!revision || !compiler)
    throw new Error('cannot identify the matching Hermes compiler');
  return { hermesRevision: revision, compilerSha256: hash(compiler) };
}

function findRunner(): string {
  const exe = process.platform === 'win32' ? '.exe' : '';
  const candidates = [
    path.join(native, 'build/bench/tests', `soundor_run_ui${exe}`),
    // Visual Studio puts each configuration in a directory of its own.
    path.join(native, 'build/bench/tests/Release', `soundor_run_ui${exe}`),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error(
      `soundor_run_ui not found; build it with \`cmake --workflow --preset bench\` in ${native}`,
    );
  }
  return found;
}

function statistic(values: number[]): Statistic {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? sorted[middle]!
      : (sorted[middle - 1]! + sorted[middle]!) / 2;
  const min = sorted[0]!;
  const max = sorted.at(-1)!;
  return {
    median,
    min,
    max,
    spread: median === 0 ? 0 : ((max - min) / 2 / Math.abs(median)) * 100,
  };
}

function measures(phase: Phase, scenario: ScenarioResult | undefined) {
  const perFrame = (value: number) =>
    phase.frames > 0 ? value / phase.frames : 0;
  const calls = phase.nativeCalls;
  return {
    frame: phase.frameMs.mean,
    frameP95: phase.frameMs.p95,
    frameP50: phase.frameMs.p50,
    frameP99: phase.frameMs.p99 ?? NaN,
    frameMax: phase.frameMs.max,
    frameDeviation: phase.frameMs.standardDeviation ?? NaN,
    tick: phase.tickMs.mean,
    allTick: phase.allTickMs?.mean ?? NaN,
    allTickP95: phase.allTickMs?.p95 ?? NaN,
    allTickP99: phase.allTickMs?.p99 ?? NaN,
    build: phase.buildMs.mean,
    composite: phase.compositeMs.mean,
    script: scenario?.scriptAverage ?? 0,
    update: scenario?.updateAverage ?? 0,
    render: scenario?.renderAverage ?? 0,
    nativeMs: calls.ui.ms + calls.canvas.ms + calls.webgl.ms,
    layoutMs: phase.surface.layoutMs,
    animationMs: phase.tickSteps?.nativeAnimations ?? NaN,
    animationStorageKiB: (phase.animationStorageBytesAtStart ?? NaN) / 1024,
    cachedRasterKB: (phase.cachedRasterBytesMax ?? NaN) / 1024,
    idleTick: phase.idleTickMs,
    fps: phase.fps,
    uiCalls: calls.ui.perFrame,
    canvasCalls: calls.canvas.perFrame,
    webglCalls: calls.webgl.perFrame,
    styleChanges: phase.surface.styleChanges,
    layouts: phase.surface.layoutPasses,
    invalidations: phase.surface.invalidations,
    svgSceneUpdates: phase.surface.svgSceneUpdates ?? NaN,
    svgPathParses: phase.surface.svgPathParses ?? NaN,
    svgDraws: phase.surface.svgDraws ?? NaN,
    collections: phase.engine.collections ?? 0,
    allocations: phase.engine.allocations ?? 0,
    allocatedKB: phase.engine.allocatedBytes / 1024,
    rssKB: (phase.engine.rssBytesMax ?? NaN) / 1024,
    rasterized: perFrame(phase.layersRasterized),
    uploadedKB: perFrame(phase.bytesUploaded) / 1024,
    readbacks: perFrame(phase.gpuReadbacks),
    drawCalls: scenario?.drawCalls ?? 0,
  } satisfies Record<Measure, number>;
}

/** The pseudo-scenario startup is summarized under. */
const STARTUP_KEY = '(startup)';

function summarize(reports: RunReport[]): Summary {
  const scenarios = reports[0]!.phases.map((phase) => phase.name);
  const summary: Summary = {};
  for (const name of scenarios) {
    const perRun = reports.map((report) => {
      const phase = report.phases.find((candidate) => candidate.name === name);
      if (!phase) throw new Error(`a run has no phase "${name}"`);
      return measures(
        phase,
        report.value?.find((result) => result.scenario === name),
      );
    });
    summary[name] = Object.fromEntries(
      (Object.keys(MEASURES) as Measure[]).map((measure) => [
        measure,
        statistic(perRun.map((values) => values[measure])),
      ]),
    ) as Record<Measure, Statistic>;
  }
  // Builds from before startup was measured do not report it.
  if (reports.every((report) => report.startup !== undefined)) {
    summary[STARTUP_KEY] = startupOf(reports) as unknown as Record<
      Measure,
      Statistic
    >;
  }
  return summary;
}

/** The measures a row of the summary has: startup's, or a scenario's. */
function measuresOf(scenario: string) {
  return scenario === STARTUP_KEY
    ? (STARTUP as unknown as Record<
        string,
        { label: string; timing: boolean; compare?: boolean }
      >)
    : (MEASURES as Record<
        string,
        { label: string; timing: boolean; compare: boolean }
      >);
}

function format(value: number): string {
  if (!Number.isFinite(value)) return 'unavailable';
  if (Number.isInteger(value)) return String(value);
  if (Math.abs(value) >= 100) return value.toFixed(0);
  if (Math.abs(value) >= 10) return value.toFixed(1);
  return value.toFixed(2);
}

function table(rows: string[][]): string {
  const widths = rows[0]!.map((_, column) =>
    Math.max(...rows.map((row) => row[column]!.length)),
  );
  return rows
    .map((row) =>
      row
        .map((cell, column) =>
          column === 0
            ? cell.padEnd(widths[column]!)
            : cell.padStart(widths[column]!),
        )
        .join('  '),
    )
    .join('\n');
}

function printSummary(summary: Summary): void {
  const all = Object.keys(MEASURES) as Measure[];
  for (const [title, shown] of [
    [
      'Time per frame (ms; median ± spread across runs)',
      all.filter((measure) => MEASURES[measure].timing || measure === 'fps'),
    ],
    [
      'Work per frame',
      all.filter((measure) => !MEASURES[measure].timing && measure !== 'fps'),
    ],
  ] as const) {
    const rows = [
      ['scenario', ...shown.map((measure) => MEASURES[measure].label)],
    ];
    for (const [scenario, values] of Object.entries(summary)) {
      if (scenario === STARTUP_KEY) continue;
      rows.push([
        scenario,
        ...shown.map((measure) => {
          const { median, spread } = values[measure];
          return MEASURES[measure].timing
            ? `${format(median)} ±${spread.toFixed(0)}%`
            : format(median);
        }),
      ]);
    }
    console.log(`\n${title}:\n${table(rows)}`);
  }
  const startup = summary[STARTUP_KEY] as unknown as
    | Record<StartupMeasure, Statistic>
    | undefined;
  if (startup) {
    console.log(
      `\nStartup: ${format(startup.startupMs.median)} ms ±${startup.startupMs.spread.toFixed(0)}%, engine heap ${format(startup.heapKB.median)} KB, resident ${format(startup.rssKB.median)} KB`,
    );
  }
}

/** What changed from `before` to `now`, per compared measure. */
function compare(
  now: Summary,
  before: Summary,
): { rows: Change[]; regressed: boolean } {
  const rows: Change[] = [];
  let regressed = false;
  for (const [scenario, values] of Object.entries(now)) {
    const previous = before[scenario];
    if (!previous) continue;
    const known = measuresOf(scenario);
    for (const measure of Object.keys(known) as Measure[]) {
      if (known[measure]!.compare === false) continue;
      const after = values[measure];
      const then = previous[measure];
      if (
        then === undefined ||
        !Number.isFinite(then.median) ||
        !Number.isFinite(after.median)
      )
        continue;
      // Below a hundredth of what is measured, a change is not one.
      if (Math.abs(then.median) < 0.01 && Math.abs(after.median) < 0.01) {
        continue;
      }
      const change =
        then.median === 0
          ? Infinity
          : ((after.median - then.median) / then.median) * 100;
      // A difference counts when it is larger than both sides' spread and
      // the threshold (1% for counts, which do not depend on timing); work
      // that appears from nothing always counts.
      const noise = Math.max(
        known[measure]!.timing ? threshold : 1,
        after.spread + then.spread,
      );
      const significant = Math.abs(change) > noise;
      const worse = change > 0;
      if (significant && worse) regressed = true;
      rows.push({
        scenario,
        measure: known[measure]!.label,
        before: then.median,
        after: after.median,
        change: Number.isFinite(change) ? change : null,
        noise,
        significant,
        worse,
      });
    }
  }
  return { rows, regressed };
}

function printCompare(rows: Change[]): string {
  return table([
    ['scenario', 'measure', 'before', 'after', 'change', 'noise', ''],
    ...rows.map((row) => [
      row.scenario,
      row.measure,
      format(row.before),
      format(row.after),
      row.change === null
        ? 'new'
        : `${row.change > 0 ? '+' : ''}${row.change.toFixed(1)}%`,
      `±${row.noise.toFixed(0)}%`,
      row.significant ? (row.worse ? 'WORSE' : 'better') : '',
    ]),
  ]);
}

function differences(current: Report, baseline: Report): string[] {
  const problems: string[] = [];
  const a = current.environment;
  const b = baseline.environment;
  for (const key of ['backend', 'software', 'platform'] as const) {
    if (a[key] !== b[key]) problems.push(`${key}: ${b[key]} → ${a[key]}`);
  }
  if (a.renderer !== b.renderer) {
    problems.push(`renderer: ${b.renderer} → ${a.renderer}`);
  }
  if (a.cpu !== b.cpu) problems.push(`CPU: ${b.cpu} → ${a.cpu}`);
  if (a.build?.animationMode === 'native') {
    for (const key of [
      'hermesRevision',
      'compilerSha256',
      'execution',
    ] as const)
      if (a.build[key] !== b.build?.[key])
        problems.push(
          `${key}: native animation comparisons require matching Hermes builds`,
        );
  }
  for (const key of ['frames', 'warmup', 'size'] as const) {
    if (current.config[key] !== baseline.config[key]) {
      problems.push(`${key}: ${baseline.config[key]} → ${current.config[key]}`);
    }
  }
  return problems;
}

function describeBuild(info: BuildInfo): string {
  return `${info.commit || 'unknown'}${info.dirty ? ' (uncommitted changes)' : ''}`;
}

/** One run of `build`: soundor_run_ui's report. */
function runOnce(build: Build, scratch: string, index: number): RunReport {
  const file = path.join(scratch, `run-${index}.json`);
  const args = [
    build.ui,
    '--size',
    options.size,
    '--eval',
    `soundorBenchmark.run(${frames}, ${warmup}, ${JSON.stringify(only ?? null)}, ${build.info.animationMode === 'native'})`,
    '--json',
    file,
    // Costs nothing measurable (a clock read per call), so always on.
    '--time-native-calls',
  ];
  if (build.info.collectBetweenPhases) args.push('--collect-between-phases');
  if (build.info.animationMode === 'native')
    args.push('--animation-step-ms', String(1000 / 60));
  if (options.backend) args.push('--backend', options.backend);
  if (options.software) args.push('--software');
  if (options['script-scale']) args.push('--script-scale');
  // A build whose bundle was compiled runs it as bytecode (builds from
  // before bytecode have none, and a runner without the flag): Hermes
  // bytecode, or QuickJS's in a build saved before Hermes.
  if (
    existsSync(path.join(build.ui, 'bundle.js.hbc')) ||
    existsSync(path.join(build.ui, 'bundle.js.qjsbc'))
  )
    args.push('--bytecode');
  const result = spawnSync(build.runner, args, { encoding: 'utf8' });
  if (result.status !== 0 || !existsSync(file)) {
    console.error(result.stderr.split('\n').slice(-20).join('\n'));
    throw new Error(
      `soundor_run_ui failed (${result.status ?? result.signal})`,
    );
  }
  const report = JSON.parse(readFileSync(file, 'utf8')) as RunReport;
  if (report.outcome !== 'ok')
    throw new Error(`benchmark outcome: ${report.outcome}`);
  return report;
}

// --- main ---

const bench = path.join(benchmark, '.soundor/bench');
if (!options['no-build']) {
  console.log('Building the UI bundle and soundor_run_ui (Release)…');
  // The bundle takes the workspace packages (@soundor/react…) as built:
  // build them first, or a change to one would not be measured.
  run(
    'pnpm',
    // Not `soundor-benchmark^...`: cmd.exe drops the ^, which would build the
    // benchmark's own plugin too.
    [
      'turbo',
      'run',
      'build',
      '--filter=soundor-benchmark...',
      '--filter=!soundor-benchmark',
    ],
    benchmark,
  );
  run('pnpm', ['exec', 'soundor', 'build', 'web'], benchmark);
  run('cmake', ['--workflow', '--preset', 'bench'], native);
}
const ui = path.join(benchmark, '.soundor/ui/production');
// The bundle in the engine's module form, as the native runtimes make it.
run(
  process.execPath,
  [
    path.join(native, 'cmake/SoundorLowerJs.mjs'),
    path.join(ui, 'bundle.mjs'),
    path.join(ui, 'bundle.js'),
  ],
  benchmark,
);
const compiled = path.join(ui, 'bundle.js.hbc');
rmSync(compiled, { force: true });
if (!options.source) {
  run(
    'cmake',
    [
      `-DINPUT=${path.join(ui, 'bundle.js')}`,
      `-DOUTPUT=${compiled}`,
      '-DNAME=/bundle.js',
      '-P',
      findCompiler(),
    ],
    benchmark,
  );
}
const current: Build = {
  runner: findRunner(),
  ui,
  info: {
    commit: git('rev-parse', 'HEAD'),
    dirty: git('status', '--porcelain').length > 0,
    date: new Date().toISOString(),
    ...compilerInfo(),
    runnerSha256: hash(findRunner()),
    bundleSha256: hash(options.source ? path.join(ui, 'bundle.js') : compiled),
    execution: options.source ? 'source' : 'hermes-bytecode',
    buildType: 'Release',
    collectBetweenPhases: true,
    animationMode: options.animations as 'js' | 'native',
    scriptScale: options['script-scale'],
  },
};

if (options.save) {
  const directory = path.join(bench, 'builds', options.save);
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  const runner = path.join(directory, path.basename(current.runner));
  cpSync(current.runner, runner);
  cpSync(current.ui, path.join(directory, 'ui'), { recursive: true });
  writeFileSync(
    path.join(directory, 'build.json'),
    `${JSON.stringify(current.info, null, 2)}\n`,
  );
  console.log(`Saved this build as "${options.save}".`);
}

let against: Build | null = null;
if (options.against) {
  const directory = path.join(bench, 'builds', options.against);
  const exe = process.platform === 'win32' ? '.exe' : '';
  if (!existsSync(path.join(directory, 'build.json'))) {
    throw new Error(
      `no saved build "${options.against}" (save one with --save ${options.against})`,
    );
  }
  against = {
    runner: path.join(directory, `soundor_run_ui${exe}`),
    ui: path.join(directory, 'ui'),
    info: JSON.parse(
      readFileSync(path.join(directory, 'build.json'), 'utf8'),
    ) as BuildInfo,
  };
  if (
    options.animations === 'native' &&
    (against.info.hermesRevision !== current.info.hermesRevision ||
      against.info.compilerSha256 !== current.info.compilerSha256 ||
      against.info.execution !== current.info.execution)
  ) {
    throw new Error(
      'native animation comparisons require the same Hermes revision, compiler and execution mode',
    );
  }
  console.log(
    `Against "${options.against}": ${describeBuild(against.info)}, built ${against.info.date}`,
  );
}

const reports: RunReport[] = [];
const againstReports: RunReport[] = [];
const scratch = mkdtempSync(path.join(os.tmpdir(), 'soundor-bench-'));
try {
  for (let index = 0; index < runs; index++) {
    const started = Date.now();
    // Alternating which goes first spreads a drift over both.
    if (against && index % 2 === 0) {
      againstReports.push(runOnce(against, scratch, index * 2));
    }
    const report = runOnce(current, scratch, index * 2 + 1);
    reports.push(report);
    if (against && index % 2 === 1) {
      againstReports.push(runOnce(against, scratch, index * 2));
    }
    if (index === 0) {
      console.log(
        `Device: ${report.device.backend}, ${report.device.renderer}`,
      );
    }
    console.log(
      `run ${index + 1}/${runs}: ${((Date.now() - started) / 1000).toFixed(0)} s`,
    );
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

for (const run of [...reports, ...againstReports]) {
  const device = reports[0]!.device;
  if (
    run.device.backend !== device.backend ||
    run.device.renderer !== device.renderer ||
    run.device.software !== device.software
  )
    throw new Error('refusing comparison across different graphics devices');
}

const report: Report = {
  schema: 1,
  environment: {
    commit: current.info.commit,
    dirty: current.info.dirty,
    date: current.info.date,
    backend: reports[0]!.device.backend,
    renderer: reports[0]!.device.renderer,
    software: reports[0]!.device.software,
    cpu: os.cpus()[0]?.model ?? 'unknown',
    cores: os.availableParallelism(),
    platform: `${process.platform} ${os.release()}`,
    build: current.info,
  },
  config: {
    runs,
    frames,
    warmup,
    size: options.size,
    only,
    animations: options.animations as 'js' | 'native',
    ...(options.animations === 'native' ? { animationStepMs: 1000 / 60 } : {}),
  },
  summary: summarize(reports),
  runs: reports,
};
if (against) {
  report.against = {
    name: options.against!,
    build: against.info,
    summary: summarize(againstReports),
  };
}

console.log();
printSummary(report.summary);

mkdirSync(bench, { recursive: true });
const saved = path.join(
  bench,
  `${current.info.date.replaceAll(':', '-')}-${current.info.commit || 'unknown'}.json`,
);
const text = `${JSON.stringify(report, null, 2)}\n`;
writeFileSync(saved, text);
if (options.out) writeFileSync(path.resolve(options.out), text);
console.log(`\nReport: ${path.relative(process.cwd(), saved)}`);

let regressed = false;
let compared: { rows: Change[]; regressed: boolean } | null = null;
if (report.against) {
  console.log(
    `\nThis build (${describeBuild(current.info)}) against "${report.against.name}" (${describeBuild(report.against.build)}), run alternately:`,
  );
  compared = compare(report.summary, report.against.summary);
  console.log(printCompare(compared.rows));
  regressed ||= compared.regressed;
}
if (options.pr) {
  // The PR description's benchmark section: what was, what is, what it ran
  // on. Nothing benchmark-shaped is committed.
  const scope = only?.length ? only.join(', ') : 'all';
  const file = path.join(
    bench,
    `pr-${options.against}.${only?.join('_') ?? 'all'}.md`,
  );
  writeFileSync(
    file,
    prMarkdown(
      {
        scope,
        against: options.against!,
        base: report.against!.build as BuildFacts,
        candidate: current.info as BuildFacts,
        run: {
          platform: report.environment.platform,
          cpu: report.environment.cpu,
          cores: report.environment.cores,
          backend: report.environment.backend,
          vendor: reports[0]!.device.vendor,
          renderer: report.environment.renderer,
          software: report.environment.software,
          node: process.version,
        },
        config: {
          runs,
          frames,
          warmup,
          size: options.size,
          animations: options.animations,
        },
        regressed: compared?.regressed ?? false,
        changes: compared?.rows ?? [],
        summary: report.summary,
        baseSummary: report.against!.summary,
      },
      measuresOf,
    ),
  );
  console.log(
    `\nPR description snippet: ${path.relative(process.cwd(), file)}`,
  );
}
if (options.baseline) {
  const baseline = JSON.parse(
    readFileSync(path.resolve(options.baseline), 'utf8'),
  ) as Report;
  console.log(
    `\nAgainst the report from ${baseline.environment.date} (${describeBuild(baseline.environment)}); between sessions, expect drift of several percent:`,
  );
  for (const problem of differences(report, baseline)) {
    console.log(`  not comparable: ${problem}`);
  }
  if (differences(report, baseline).length > 0)
    throw new Error(
      'refusing comparison across different measurement environments',
    );
  const compared = compare(report.summary, baseline.summary);
  console.log(printCompare(compared.rows));
  regressed ||= compared.regressed;
}
if (options.check && regressed) {
  console.log('\nSomething got worse.');
  process.exitCode = 1;
}
