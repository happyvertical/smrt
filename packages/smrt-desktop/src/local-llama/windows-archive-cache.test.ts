import { createHash } from 'node:crypto';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, win32 } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createModelBank,
  type ModelPackManifest,
} from '../model-bank/index.js';
import {
  createLlamaRuntimeArchiveBank,
  prepareWindowsLlamaRuntime,
  selectLlamaRuntimeArchive,
} from './index.js';
import {
  prepareRuntimeArchiveCache,
  tarMemberSource,
  windowsRuntimePathsFit,
} from './windows-archive-cache.js';
import { WINDOWS_LLAMA_RUNTIME_MEMBERS } from './windows-pins.js';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

const payload = [Buffer.from('server'), Buffer.from('runtime dependency')];
const digest = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex');
const files = payload.map((bytes, index) => ({
  name: `runtime-${index}.zip`,
  url: `https://fixture.invalid/runtime-${index}.zip`,
  bytes: bytes.length,
  sha256: digest(bytes),
}));
const pack: ModelPackManifest = {
  target: { id: 'runtime-fixture', label: 'Runtime fixture', kind: 'managed' },
  origin: 'https://fixture.invalid',
  revision: 'fixture',
  license: { id: 'MIT', notice: 'Fixture' },
  requirements: {
    backend: 'llama.cpp-cuda',
    minimumMemoryBytes: 1,
    platforms: ['win32'],
    architectures: ['x64'],
  },
  files,
};
const members = payload.map((bytes, archiveIndex) => ({
  archiveIndex,
  name: archiveIndex ? 'cudart.dll' : 'llama-server.exe',
  bytes: bytes.length,
  sha256: digest(bytes),
}));

async function fixture() {
  const dataRoot = await mkdtemp(join(tmpdir(), 'windows-archive-cache-'));
  roots.push(dataRoot);
  const bank = await createModelBank({
    dataRoot,
    catalog: { version: 1, packs: [pack] },
    hardware: { platform: 'win32', arch: 'x64', memoryBytes: 16 * 1024 ** 3 },
    checkRuntime: async () => 'ready',
    downloadFile: async ({ destination, storageRoot }) => {
      const index = files.findIndex((file) => file.name === destination);
      await writeFile(join(storageRoot, destination), payload[index]);
    },
  });
  return bank;
}

function memberSource() {
  return vi.fn(async function* (archive: string, member: string) {
    const expected = members.find((entry) => entry.name === member);
    if (!expected || !archive.endsWith(files[expected.archiveIndex].name))
      throw new Error('Wrong archive member');
    yield payload[expected.archiveIndex];
  });
}

it('requires a verified pack, coalesces and reuses exact derived cache, repairs corruption, and removes cache with the bank', async () => {
  const bank = await fixture();
  const source = memberSource();
  const signal = AbortSignal.timeout(10_000);
  const prepare = () =>
    prepareRuntimeArchiveCache(bank, pack, members, source, signal);
  await expect(prepare()).rejects.toThrow(
    'Verified runtime archives are unavailable',
  );
  expect(source).not.toHaveBeenCalled();
  await bank.acknowledgeLicense(pack.target.id, pack.revision);
  await bank.install(pack.target.id);
  const [first, second] = await Promise.all([prepare(), prepare()]);
  expect(first).toBe(second);
  expect(source).toHaveBeenCalledTimes(2);
  expect(await prepare()).toBe(first);
  expect(source).toHaveBeenCalledTimes(2);
  await writeFile(join(first, 'cudart.dll'), 'corrupt');
  expect(await prepare()).toBe(first);
  expect(source).toHaveBeenCalledTimes(4);
  await bank.remove(pack.target.id);
  await expect(stat(first)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(prepare()).rejects.toThrow(
    'Verified runtime archives are unavailable',
  );
});

it.each([
  'oversized member beyond its pin',
  'short',
])('rejects a corrupt or excessive streamed ZIP member %s without promoting a cache', async (contents) => {
  const bank = await fixture();
  await bank.acknowledgeLicense(pack.target.id, pack.revision);
  await bank.install(pack.target.id);
  const archives = await bank.resolveInstalled(pack.target.id);
  if (!archives) throw new Error('Fixture was not installed.');
  await expect(
    prepareRuntimeArchiveCache(
      bank,
      pack,
      members,
      async function* () {
        yield Buffer.from(contents);
      },
      AbortSignal.timeout(10_000),
    ),
  ).rejects.toThrow(/Invalid runtime archive member/);
  expect(
    (await readdir(dirname(archives[0]))).filter((entry) =>
      entry.startsWith('runtime-cache'),
    ),
  ).toEqual([]);
});

it('discards a staged cache if extraction is cancelled and retries', async () => {
  const bank = await fixture();
  await bank.acknowledgeLicense(pack.target.id, pack.revision);
  await bank.install(pack.target.id);
  const abort = new AbortController();
  await expect(
    prepareRuntimeArchiveCache(
      bank,
      pack,
      members,
      async function* () {
        abort.abort();
        yield payload[0];
      },
      abort.signal,
    ),
  ).rejects.toMatchObject({ name: 'AbortError' });
  const archives = await bank.resolveInstalled(pack.target.id);
  if (!archives) throw new Error('Fixture was not installed.');
  expect(
    (await readdir(dirname(archives[0]))).filter((entry) =>
      entry.startsWith('runtime-cache'),
    ),
  ).toEqual([]);
  await expect(
    prepareRuntimeArchiveCache(
      bank,
      pack,
      members,
      memberSource(),
      AbortSignal.timeout(10_000),
    ),
  ).resolves.toMatch(/runtime-cache-v1/);
});

it('recovers a crashed extraction and rejects a linked cache container', async () => {
  const bank = await fixture();
  await bank.acknowledgeLicense(pack.target.id, pack.revision);
  await bank.install(pack.target.id);
  const archives = await bank.resolveInstalled(pack.target.id);
  if (!archives) throw new Error('Fixture was not installed.');
  const root = dirname(archives[0]);
  const cache = join(root, 'runtime-cache-v1');
  const outside = await mkdtemp(join(tmpdir(), 'windows-cache-outside-'));
  roots.push(outside);
  await symlink(
    outside,
    cache,
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const prepare = () =>
    prepareRuntimeArchiveCache(
      bank,
      pack,
      members,
      memberSource(),
      AbortSignal.timeout(10_000),
    );
  await expect(prepare()).rejects.toThrow('Invalid runtime archive cache.');
  expect(await readdir(outside)).toEqual([]);
  await rm(cache);
  const abandoned = join(root, 'runtime-cache-stage-crash');
  await mkdir(abandoned);
  await writeFile(join(abandoned, 'partial'), 'incomplete');
  await expect(prepare()).resolves.toBe(cache);
  await expect(stat(abandoned)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(
    (await readdir(root)).filter((entry) => entry.startsWith('runtime-cache')),
  ).toEqual(['runtime-cache-v1']);
});

it('returns bounded extraction errors without exposing paths, headers or caller abort reasons', async () => {
  const hidden = 'C:\\secret\\pack.zip Authorization: Bearer hidden-token';
  const denied = {
    resolveInstalled: async () => {
      throw new Error(hidden);
    },
  };
  await expect(
    prepareRuntimeArchiveCache(
      denied,
      pack,
      members,
      memberSource(),
      AbortSignal.timeout(1000),
    ),
  ).rejects.toMatchObject({
    message: 'Windows runtime archive extraction failed.',
  });
  const abort = new AbortController();
  abort.abort(new Error(hidden));
  await expect(
    prepareRuntimeArchiveCache(
      denied,
      pack,
      members,
      memberSource(),
      abort.signal,
    ),
  ).rejects.toMatchObject({
    name: 'AbortError',
    message: 'Windows runtime archive extraction cancelled.',
  });
});

it.each([
  'cuda',
  'vulkan',
] as const)('fits Windows %s loader and tar paths within the runtime budget without a redundant digest directory', (accelerator) => {
  const target = selectLlamaRuntimeArchive('win32', 'x64', accelerator);
  if (!target) throw new Error('Missing runtime archive candidate.');
  const root = win32.join(
    String.raw`C:\Users\Will\AppData\Local\Ergot`,
    'model-bank-v1',
    target.target.id,
    'data',
    'installed',
    'a'.repeat(64),
  );
  const archives = target.files.map((file) => win32.join(root, file.name));
  const pins = WINDOWS_LLAMA_RUNTIME_MEMBERS[accelerator];
  expect(windowsRuntimePathsFit(root, archives, pins)).toBe(true);
  const longest = Math.max(
    ...archives.map((path) => path.length),
    ...pins.map(
      (member) =>
        win32.join(root, 'runtime-cache-stage-XXXXXX', member.name).length,
    ),
  );
  // Windows custody uses a 240 UTF-16-unit budget. Extending an archive path
  // or the cache stage one unit beyond the budget must prevent extraction.
  const extendedRoot = `${root}${'x'.repeat(240 - longest)}`;
  expect(
    windowsRuntimePathsFit(
      extendedRoot,
      target.files.map((file) => win32.join(extendedRoot, file.name)),
      pins,
    ),
  ).toBe(true);
  const overBudget = `${extendedRoot}x`;
  expect(
    windowsRuntimePathsFit(
      overBudget,
      target.files.map((file) => win32.join(overBudget, file.name)),
      pins,
    ),
  ).toBe(false);
});

const official = process.env.SMRT_LLAMA_WINDOWS_ARCHIVE_SMOKE;
it.skipIf(!official).each(['cuda', 'vulkan'] as const)(
  'extracts and reuses only pinned Windows %s runtime members from the official ZIPs',
  async (accelerator) => {
    if (!official) throw new Error('Missing Windows archive fixture.');
    const target = selectLlamaRuntimeArchive('win32', 'x64', accelerator);
    if (!target) throw new Error('Missing runtime archive target.');
    const dataRoot = await mkdtemp(join(tmpdir(), 'windows-runtime-smoke-'));
    roots.push(dataRoot);
    const bank = await createLlamaRuntimeArchiveBank({
      dataRoot,
      hardware: { platform: 'win32', arch: 'x64', memoryBytes: 16 * 1024 ** 3 },
      downloadFile: async ({ destination, storageRoot }) => {
        await copyFile(
          join(official, destination),
          join(storageRoot, destination),
        );
      },
    });
    await bank.acknowledgeLicense(target.target.id, target.revision);
    expect((await bank.install(target.target.id)).readiness.state).toBe(
      'ready',
    );
    const prepare = () =>
      process.platform === 'win32'
        ? prepareWindowsLlamaRuntime(bank, accelerator)
        : prepareRuntimeArchiveCache(
            bank,
            target,
            WINDOWS_LLAMA_RUNTIME_MEMBERS[accelerator],
            tarMemberSource('/usr/bin/tar', {}),
            AbortSignal.timeout(180_000),
          );
    const cache = await prepare();
    expect(await readdir(cache)).toHaveLength(
      WINDOWS_LLAMA_RUNTIME_MEMBERS[accelerator].length,
    );
    expect(await prepare()).toBe(cache);
    await bank.remove(target.target.id);
    await expect(stat(cache)).rejects.toMatchObject({ code: 'ENOENT' });
  },
  240_000,
);
