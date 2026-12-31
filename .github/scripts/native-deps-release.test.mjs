import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  assetName,
  completeInstalls,
  dependencyGroup,
  download,
  fetchInstall,
  nextTag,
  offeredArchives,
  parseAsset,
  recipeHash,
  releasedIndex,
  verificationArgs,
} from './native-deps-release.mjs';

const tool = fileURLToPath(
  new URL('./native-deps-archive.py', import.meta.url),
);
const commit = 'a'.repeat(40);
const skia = 'skia-ed427fd003-linux-x64-14bb906dacac';
const hermes = 'hermes-602befee34-mac-arm64-x86_64-lto-0fe54dadc94e/md';
const temporary = () => mkdtempSync(join(tmpdir(), 'native-deps-'));
const sha256 = (data) =>
  `sha256:${createHash('sha256').update(data).digest('hex')}`;

const asset = (name, extra = {}) => ({
  name,
  browser_download_url: `https://github.com/o/r/releases/download/x/${name}`,
  digest: `sha256:${'b'.repeat(64)}`,
  size: 1,
  ...extra,
});
const release = (tag, names, extra = {}) => ({
  tag_name: tag,
  target_commitish: commit,
  draft: false,
  assets: [asset('attestation.jsonl'), ...names.map((name) => asset(name))],
  ...extra,
});

test('the recipes label covers only what builds Skia, ANGLE and Hermes', () => {
  const root = temporary();
  const cmake = join(root, 'engine/cmake');
  for (const directory of ['skia', 'angle', 'hermes', 'yoga'])
    mkdirSync(join(cmake, directory), { recursive: true });
  const write = (path, text) => writeFileSync(join(cmake, path), text);
  mkdirSync(join(root, 'engine/licenses/skia'), { recursive: true });
  write('../licenses/skia/LICENSE', 'original');
  write('SoundorSkiaBuild.cmake', 'skia');
  write('SoundorDependencies.cmake', 'pins');
  write('hermes/CMakeLists.txt', 'hermes');
  write('SoundorYoga.cmake', 'yoga');
  write('yoga/patch', 'yoga');
  const before = recipeHash(root);
  assert.match(before, /^[a-f0-9]{12}$/);
  write('SoundorYoga.cmake', 'yoga 2');
  write('yoga/patch', 'yoga 2');
  assert.equal(recipeHash(root), before);
  write('hermes/CMakeLists.txt', 'hermes\r\n');
  assert.equal(recipeHash(root), recipeHash(root));
  write('../licenses/skia/LICENSE', 'different');
  assert.notEqual(recipeHash(root), before);
  write('../licenses/skia/LICENSE', 'original');
  write('hermes/CMakeLists.txt', 'hermes 2');
  assert.notEqual(recipeHash(root), before);
});

test('a group names the job and the toolchain install names leave out', () => {
  const version = (compiler) => ({ clang: '18' })[compiler];
  assert.equal(
    dependencyGroup({
      job: 'linux-clang',
      platform: 'linux',
      env: { CC: 'clang', ImageOS: 'ubuntu24' },
      version,
    }),
    'linux-clang-ubuntu24-clang18',
  );
  assert.equal(
    dependencyGroup({
      job: 'macos-universal',
      platform: 'darwin',
      env: { SOUNDOR_XCODE: '16.4' },
      version,
    }),
    'macos-universal-xcode16.4',
  );
  assert.equal(
    dependencyGroup({
      job: 'windows-static',
      platform: 'win32',
      env: { SOUNDOR_MSVC_TOOLSET: 'v143-14.44' },
      version,
    }),
    'windows-static-msvcv143-14.44',
  );
  assert.throws(
    () =>
      dependencyGroup({ job: 'macos', platform: 'darwin', env: {}, version }),
    /SOUNDOR_XCODE/,
  );
  assert.throws(
    () =>
      dependencyGroup({
        job: 'bad--job',
        platform: 'win32',
        env: { SOUNDOR_MSVC_TOOLSET: 'v143' },
        version,
      }),
    /Invalid/,
  );
});

test('asset names round-trip and reject anything that is not an install', () => {
  for (const install of [
    skia,
    hermes,
    'angle-7e08726e32-win-x64-0cbcd53782c0',
  ]) {
    const name = assetName('windows-msvcv143-14.44', install);
    assert.deepEqual(parseAsset(name), {
      group: 'windows-msvcv143-14.44',
      install,
    });
  }
  assert.equal(
    assetName('verify-ubuntu24-clang18', hermes),
    'verify-ubuntu24-clang18--hermes-602befee34-mac-arm64-x86_64-lto-0fe54dadc94e--md.tar.gz',
  );
  for (const name of [
    'attestation.jsonl',
    'g--skia-x.zip',
    'g--yoga-1.tar.gz',
    'g--hermes-x.tar.gz',
    'g--hermes-x--debug.tar.gz',
    'g--skia-x.partial.tar.gz',
    'g--../skia-x.tar.gz',
    'G--skia-x.tar.gz',
  ])
    assert.equal(parseAsset(name), null, name);
  assert.throws(() => assetName('g', 'skia-x/../../etc'), /Invalid/);
  assert.throws(() => assetName('g', 'hermes-x'), /Invalid/);
});

test('complete installs are those CMake finished, each Hermes flavor on its own', () => {
  const cache = temporary();
  const make = (path, marker) => {
    mkdirSync(join(cache, path), { recursive: true });
    if (marker) writeFileSync(join(cache, path, marker), 'done');
  };
  make(skia, 'defines.txt');
  make('skia-unfinished', null);
  make('angle-x64-1', 'libs.txt');
  make('angle-x64-2.partial', 'libs.txt');
  make('hermes-a-linux-x86_64-1/release', 'hermes.txt');
  make('hermes-a-linux-x86_64-1/md', null);
  make('yoga-1', 'defines.txt');
  writeFileSync(join(cache, 'skia-file'), '');
  assert.deepEqual(completeInstalls(cache), [
    'angle-x64-1',
    'hermes-a-linux-x86_64-1/release',
    skia,
  ]);
  assert.deepEqual(completeInstalls(join(cache, 'missing')), []);
});

test('only published native-deps releases with an attestation are indexed', () => {
  const a = assetName('g', skia);
  const b = assetName('g', hermes);
  const index = releasedIndex([
    release('native-deps-0123456789ab-r2', [a, b]),
    release('native-deps-0123456789ab-r1', [a]),
    release('native-deps-0123456789ab-r3', [assetName('h', skia)], {
      draft: true,
    }),
    release('@soundor/engine@1.0.0', [assetName('i', skia)]),
    release('native-deps-0123456789ab-r4', [assetName('j', skia)], {
      target_commitish: 'main',
    }),
    {
      ...release('native-deps-0123456789ab-r5', []),
      assets: [asset(assetName('k', skia))],
    },
  ]);
  assert.deepEqual(Object.keys(index).sort(), [a, b].sort());
  assert.equal(index[a].tag, 'native-deps-0123456789ab-r2');
  assert.equal(index[a].commit, commit);
  assert.match(index[a].bundle.url, /attestation\.jsonl$/);
});

test('each publish takes the next revision of its recipes, drafts included', () => {
  const releases = [
    release('native-deps-0123456789ab-r1', []),
    release('native-deps-0123456789ab-r3', [], { draft: true }),
    release('native-deps-ffffffffffff-r7', []),
    release('vst3-adapters-v0.1.0-433d2aea-r9', []),
  ];
  assert.equal(
    nextTag(releases, '0123456789ab'),
    'native-deps-0123456789ab-r4',
  );
  assert.equal(
    nextTag(releases, 'aaaaaaaaaaaa'),
    'native-deps-aaaaaaaaaaaa-r1',
  );
});

test('fetched archives must come from Verify on main at the release commit', () => {
  assert.deepEqual(verificationArgs('f', 'b', 'o/r', commit), [
    'attestation',
    'verify',
    'f',
    '--bundle',
    'b',
    '--repo',
    'o/r',
    '--signer-workflow',
    'o/r/.github/workflows/verify.yml',
    '--source-ref',
    'refs/heads/main',
    '--source-digest',
    commit,
    '--deny-self-hosted-runners',
  ]);
});

test('downloads refuse bytes that are not the published ones', async () => {
  const file = join(temporary(), 'f');
  const fetcher = async () => new Response('payload');
  await download('https://x/f', file, sha256('payload'), { fetcher });
  assert.equal(readFileSync(file, 'utf8'), 'payload');
  await assert.rejects(
    download('https://x/f', file, sha256('other'), { fetcher }),
    /does not match/,
  );
  await assert.rejects(
    download('https://x/f', file, null, {
      fetcher: async () => new Response('', { status: 404 }),
    }),
    /HTTP 404/,
  );
});

test('a fetch verifies the attestation before unpacking, and misses build', async () => {
  const scratch = temporary();
  const name = assetName('g', skia);
  const index = {
    [name]: {
      tag: 'native-deps-0123456789ab-r1',
      commit,
      url: 'https://x/archive',
      digest: sha256('archive'),
      bundle: { url: 'https://x/bundle', digest: sha256('bundle') },
    },
  };
  const calls = [];
  const fetched = await fetchInstall({
    cache: '/cache',
    install: skia,
    group: 'g',
    index,
    repository: 'o/r',
    scratch,
    fetcher: async (url) =>
      new Response(url.endsWith('archive') ? 'archive' : 'bundle'),
    execute: (program, args) => calls.push([program, args[0], args[1]]),
    log: () => {},
  });
  assert.equal(fetched, true);
  assert.deepEqual(
    calls.map(([program, first]) => [
      program === 'gh' ? 'gh' : 'python',
      first,
    ]),
    [
      ['gh', 'attestation'],
      ['python', tool],
    ],
  );
  assert.equal(existsSync(join(scratch, name)), false);
  assert.equal(
    await fetchInstall({
      cache: '/cache',
      install: hermes,
      group: 'g',
      index,
      repository: 'o/r',
      scratch,
      fetcher: () => assert.fail('no download for a miss'),
      execute: () => assert.fail('nothing to verify'),
      log: () => {},
    }),
    false,
  );
  await assert.rejects(
    fetchInstall({
      cache: '/cache',
      install: skia,
      group: 'g',
      index,
      repository: 'o/r',
      scratch: temporary(),
      fetcher: async () => new Response('tampered'),
      execute: () => assert.fail('nothing verified or unpacked'),
      log: () => {},
    }),
    /does not match/,
  );
});

const python = process.platform === 'win32' ? 'python' : 'python3';
const archive = (...args) =>
  execFileSync(python, ['-I', tool, ...args], { stdio: 'pipe' });

function installNotices(cache, install, component, os) {
  const script = join(cache, 'notices.cmake');
  const helper = fileURLToPath(
    new URL(
      '../../engine/cmake/SoundorDependencyNotices.cmake',
      import.meta.url,
    ),
  );
  writeFileSync(
    script,
    `cmake_minimum_required(VERSION 3.22)
include([=[${helper.replaceAll('\\', '/')}]=])
soundor_install_notices(${component} ${os} [=[${join(cache, install).replaceAll('\\', '/')}]=])
`,
  );
  execFileSync('cmake', ['-P', script]);
  writeFileSync(join(cache, install, 'LICENSE'), 'root notice');
}

test('standalone Skia archives require the notices of their codecs', () => {
  const cache = temporary();
  installNotices(cache, skia, 'skia', 'linux');
  writeFileSync(join(cache, skia, 'defines.txt'), 'flags');
  const file = join(cache, 'skia.tar.gz');
  archive('pack', cache, skia, file);
  const target = join(cache, 'unpacked');
  archive('unpack', file, target, skia);
  const notice = 'licenses/libwebp/COPYING';
  assert.match(readFileSync(join(target, skia, notice), 'utf8'), /Google/);
  writeFileSync(join(cache, skia, notice), '');
  assert.throws(
    () => archive('pack', cache, skia, file),
    /missing license notice.*libwebp/,
  );
});

test('an install packs and unpacks whole, under its own name only', () => {
  const root = temporary();
  const cache = join(root, 'cache');
  const install = 'hermes-a-linux-x86_64-1/release';
  mkdirSync(join(cache, install, 'bin'), { recursive: true });
  writeFileSync(join(cache, install, 'hermes.txt'), 'revision a\n');
  writeFileSync(join(cache, install, 'bin/hermesc'), 'binary');
  const file = join(root, 'install.tar.gz');
  assert.throws(
    () => archive('pack', cache, install, file),
    /missing license notice/,
  );
  installNotices(cache, install, 'hermes', 'linux');
  archive('pack', cache, install, file);
  const target = join(root, 'target');
  archive('unpack', file, target, install);
  assert.equal(
    readFileSync(join(target, install, 'bin/hermesc'), 'utf8'),
    'binary',
  );
  const dtoa = readFileSync(
    join(target, install, 'licenses/dtoa/NOTICE'),
    'utf8',
  );
  assert.match(dtoa, /1991, 1996/);
  assert.match(dtoa, /1991, 2000, 2001/);
  assert.ok(existsSync(join(target, install, 'licenses/quickjs-ng/LICENSE')));
  assert.equal(existsSync(join(target, `${install}.fetching`)), false);
  // Over what a build left unfinished, never over an install, never as
  // another one, never an incomplete one.
  const unfinished = join(root, 'unfinished');
  mkdirSync(join(unfinished, install, 'bin'), { recursive: true });
  writeFileSync(join(unfinished, install, 'bin/stale'), 'stale');
  archive('unpack', file, unfinished, install);
  assert.equal(existsSync(join(unfinished, install, 'bin/stale')), false);
  assert.equal(existsSync(join(unfinished, install, 'hermes.txt')), true);
  assert.throws(
    () => archive('unpack', file, target, install),
    /already exists/,
  );
  assert.throws(
    () =>
      archive(
        'unpack',
        file,
        join(root, 'other'),
        'hermes-a-linux-x86_64-1/md',
      ),
    /Unsafe archive member/,
  );
  mkdirSync(join(cache, 'skia-unfinished'));
  assert.throws(
    () => archive('pack', cache, 'skia-unfinished', join(root, 'x.tar.gz')),
    /Incomplete install/,
  );
  assert.throws(
    () => archive('pack', cache, '../skia-x', join(root, 'x.tar.gz')),
    /Not a native dependency install/,
  );
});

test('jobs offering the same installs keep one whole copy of each', () => {
  const root = temporary();
  const name = assetName('verify-ubuntu24-clang18', skia);
  const other = assetName('linux-clang', skia);
  for (const [job, file] of [
    ['static-analysis', name],
    ['benchmark', name],
    ['build', other],
  ]) {
    mkdirSync(join(root, job), { recursive: true });
    writeFileSync(join(root, job, file), job);
  }
  assert.deepEqual(
    [...offeredArchives(root)],
    [
      [name, join(root, 'benchmark', name)],
      [other, join(root, 'build', other)],
    ],
  );
  assert.equal(offeredArchives(join(root, 'none')).size, 0);
  writeFileSync(join(root, 'build', 'other.zip'), '');
  assert.throws(() => offeredArchives(root), /Unexpected native dependency/);
});

test('a damaged archive is refused before its release', () => {
  const root = temporary();
  const install = 'hermes-a-linux-x86_64-1/release';
  mkdirSync(join(root, install), { recursive: true });
  writeFileSync(join(root, install, 'hermes.txt'), 'revision a\n');
  writeFileSync(join(root, install, 'big'), randomBytes(200_000));
  installNotices(root, install, 'hermes', 'linux');
  const file = join(root, 'install.tar.gz');
  archive('pack', root, install, file);
  archive('check', file, install);
  const bytes = readFileSync(file);
  assert.throws(
    () => archive('check', file, 'hermes-a-linux-x86_64-1/md'),
    /Unsafe archive member/,
  );
  // Another archive's bytes over the middle, and a file cut short.
  const mixed = Buffer.from(bytes);
  randomBytes(4096).copy(mixed, 100_000);
  writeFileSync(file, mixed);
  assert.throws(() => archive('check', file, install), /Damaged archive/);
  writeFileSync(file, bytes.subarray(0, 100_000));
  assert.throws(() => archive('check', file, install), /Damaged archive/);
});

test('archives with links or paths outside the install are refused', () => {
  const root = temporary();
  const file = join(root, 'evil.tar.gz');
  execFileSync(python, [
    '-I',
    '-c',
    `import io, tarfile, sys
with tarfile.open(sys.argv[1], 'w:gz') as t:
    for name in ['skia-x', 'skia-x/defines.txt']:
        info = tarfile.TarInfo(name)
        if name == 'skia-x':
            info.type = tarfile.DIRTYPE
            t.addfile(info)
        else:
            info.size = 1
            t.addfile(info, io.BytesIO(b'x'))
    link = tarfile.TarInfo('skia-x/link')
    link.type = tarfile.SYMTYPE
    link.linkname = '/etc/passwd'
    t.addfile(link)`,
    file,
  ]);
  assert.throws(
    () => archive('unpack', file, join(root, 'cache'), 'skia-x'),
    /Unsafe archive member: skia-x\/link/,
  );
  assert.equal(existsSync(join(root, 'cache', 'skia-x')), false);
});

test('ANGLE keeps shader and header credits and rejects unknown third-party sources', () => {
  const root = temporary();
  const source = join(root, 'angle').replaceAll('\\', '/');
  const out = join(root, 'licenses');
  const files = join(root, 'targets.cmake');
  const vulkan = 'src/libANGLE/renderer/vulkan';
  const shaders = `${vulkan}/shaders/src/third_party`;
  const write = (name, value) => {
    mkdirSync(join(source, name, '..'), { recursive: true });
    writeFileSync(join(source, name), value);
  };
  const header = '/* Copyright 2025 Header Authors. Permission granted. */';
  write('LICENSE', 'ANGLE');
  write('include/KHR/khrplatform.h', header);
  for (const dir of [
    'src/common/third_party/xxhash',
    'src/third_party/volk',
    `${shaders}/ffx_spd`,
    `${shaders}/etc_decoder`,
  ])
    write(`${dir}/LICENSE`, 'directory license');
  write('src/common/third_party/xxhash/src/xxhash.h', header);
  write('src/third_party/volk/src/volk.h', header);
  write(`${shaders}/etc_decoder/src/etc_decoder.h`, header);
  write(
    `${shaders}/ffx_spd/src/ffx_a.h`,
    '// Copyright 2014 Shader Author\n// Permission is hereby granted\n// DEALINGS IN THE SOFTWARE.\n',
  );
  const volk = 'src/third_party/volk/src/volk.c';
  const collect = (...sources) => {
    writeFileSync(
      files,
      sources.map((path) => `"${source}/${path}"`).join('\n'),
    );
    execFileSync(
      python,
      [
        '-I',
        fileURLToPath(
          new URL('../../engine/cmake/angle/notices.py', import.meta.url),
        ),
        source,
        out,
        files,
      ],
      { stdio: 'pipe' },
    );
  };
  collect(`${vulkan}/backend.cpp`, volk);
  assert.match(
    readFileSync(join(out, 'angle_ffx_spd/NOTICE'), 'utf8'),
    /Shader Author/,
  );
  assert.match(
    readFileSync(join(out, 'angle_etc_decoder/NOTICE'), 'utf8'),
    /Header Authors/,
  );
  assert.match(
    readFileSync(join(out, 'angle_volk/NOTICE'), 'utf8'),
    /Header Authors/,
  );
  // Windows compiles Volk for GPU detection without the Vulkan renderer.
  collect(volk);
  assert.match(
    readFileSync(join(out, 'angle_volk/NOTICE'), 'utf8'),
    /Header Authors/,
  );
  assert.equal(existsSync(join(out, 'angle_ffx_spd')), false);
  collect('src/libANGLE/renderer/metal/backend.mm');
  assert.equal(existsSync(join(out, 'angle_volk')), false);
  assert.throws(
    () => collect('third_party/new/library.cpp'),
    /compiled third-party code without a license/,
  );
});
