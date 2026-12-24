import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type ModelBankDownload,
  ModelBankPrerequisiteError,
} from '../model-bank/index.js';
import { type TarEntrySpec, tarGz } from '../testing/tar-fixtures.js';
import { LLAMA_DARWIN_ARM64_RELEASE } from './pins.js';
import { verifyRuntimeFiles } from './process.js';
import {
  installLlamaRuntime,
  LLAMA_RUNTIME_DIRECTORY,
  LLAMA_RUNTIME_STAGING_DIRECTORY,
  type LlamaRuntimeArchivePin,
  LlamaRuntimeBusyError,
  llamaRuntimeInstalled,
} from './runtime-install.js';

// Tiny dummy files and TEST pins injected through the installer's `pin`
// option. The production pins are never modified, and no test touches the
// network: the download adapter below only writes local bytes.
const server = Buffer.from('#!/bin/sh\necho fixture llama-server\n');
const ggml = Buffer.from('fixture ggml dylib bytes');
const llama = Buffer.from('fixture llama dylib bytes');
const sha = (bytes: Buffer | string) =>
  createHash('sha256').update(bytes).digest('hex');
const top = 'llama-b0-bin-macos-arm64';

/** Upstream-shaped: a top directory, aliases and files that are not pinned. */
function releaseEntries(): TarEntrySpec[] {
  return [
    { name: `${top}/`, type: '5' },
    { name: `${top}/LICENSE`, data: 'MIT License\n' },
    { name: `${top}/llama-server`, data: server },
    { name: `${top}/libggml.0.9.1.dylib`, data: ggml },
    // Symlink alias to a sibling, as the release does for loader names.
    {
      name: `${top}/libggml.1.dylib`,
      type: '2',
      linkName: 'libggml.0.9.1.dylib',
    },
    { name: `${top}/libllama.1.0.0.dylib`, data: llama },
    // Hardlink alias: the target is an archive path in the same directory.
    {
      name: `${top}/libllama.1.dylib`,
      type: '1',
      linkName: `${top}/libllama.1.0.0.dylib`,
    },
    { name: `${top}/llama-cli`, data: 'not pinned, never installed' },
  ];
}

function pinFor(
  archive: Buffer,
  overrides: Partial<LlamaRuntimeArchivePin> = {},
): LlamaRuntimeArchivePin {
  return {
    url: 'https://example.invalid/llama-b0-bin-macos-arm64.tar.gz',
    bytes: archive.length,
    sha256: sha(archive),
    executable: 'llama-server',
    files: {
      'llama-server': sha(server),
      'libggml.1.dylib': sha(ggml),
      'libllama.1.dylib': sha(llama),
    },
    maxExtractedBytes: 1024 * 1024,
    maxEntries: 64,
    ...overrides,
  };
}

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

async function dataRoot() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-runtime-')));
  roots.push(root);
  const data = join(root, 'data');
  await mkdir(data, { mode: 0o700 });
  return data;
}

/** A local stand-in for the verified-download adapter: no network. */
function adapter(archive: Buffer, options: { lax?: Buffer } = {}) {
  return vi.fn(async (input: ModelBankDownload) => {
    input.signal.throwIfAborted();
    const bytes = options.lax ?? archive;
    await writeFile(join(input.storageRoot, input.destination), bytes);
    input.onProgress({
      bytesWritten: Math.min(bytes.length, input.expectedBytes),
    });
  });
}

async function install(
  data: string,
  archive: Buffer,
  pin = pinFor(archive),
  extra: Partial<Parameters<typeof installLlamaRuntime>[0]> = {},
) {
  return installLlamaRuntime({
    dataRoot: data,
    pin,
    downloadFile: adapter(archive),
    signal: new AbortController().signal,
    ...extra,
  });
}

async function expectNoRuntime(data: string) {
  await expect(
    lstat(join(data, LLAMA_RUNTIME_DIRECTORY)),
  ).rejects.toMatchObject({ code: 'ENOENT' });
  // No stage or extraction directory survives a failure.
  const staging = join(data, LLAMA_RUNTIME_STAGING_DIRECTORY);
  const left = await readdir(staging).catch(() => []);
  expect(left.filter((name) => name !== 'download')).toEqual([]);
}

const integrity = { reason: 'integrity-failure' };

describe('installLlamaRuntime', () => {
  it('installs exactly the pinned files as regular files, ignoring extras', async () => {
    const data = await dataRoot();
    const archive = tarGz(releaseEntries());
    const pin = pinFor(archive);
    const progress = vi.fn();
    const downloadFile = adapter(archive);
    await install(data, archive, pin, { downloadFile, onProgress: progress });
    const runtime = join(data, LLAMA_RUNTIME_DIRECTORY);
    expect((await readdir(runtime)).sort()).toEqual(
      Object.keys(pin.files).sort(),
    );
    for (const name of Object.keys(pin.files)) {
      const info = await lstat(join(runtime, name));
      expect(info.isFile()).toBe(true);
      expect(info.isSymbolicLink()).toBe(false);
      expect(info.nlink).toBe(1);
    }
    expect((await lstat(join(runtime, 'llama-server'))).mode & 0o777).toBe(
      0o500,
    );
    expect((await lstat(join(runtime, 'libggml.1.dylib'))).mode & 0o777).toBe(
      0o400,
    );
    expect(await readFile(join(runtime, 'libllama.1.dylib'))).toEqual(llama);
    await expect(
      verifyRuntimeFiles(runtime, pin, AbortSignal.timeout(1000)),
    ).resolves.toBeUndefined();
    expect(await llamaRuntimeInstalled(data, pin)).toBe(true);
    // The adapter received the exact pin and a private resumable location.
    expect(downloadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        url: pin.url,
        expectedBytes: archive.length,
        digest: { algorithm: 'sha256', encoding: 'hex', value: pin.sha256 },
        storageRoot: join(data, LLAMA_RUNTIME_STAGING_DIRECTORY, 'download'),
      }),
    );
    expect(progress).toHaveBeenLastCalledWith({ bytesWritten: archive.length });
    // Nothing else is left behind, not even the archive.
    await expect(
      lstat(join(data, LLAMA_RUNTIME_STAGING_DIRECTORY)),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('accepts files at the top level of the archive too', async () => {
    const data = await dataRoot();
    const archive = tarGz([
      { name: 'llama-server', data: server },
      { name: 'libggml.1.dylib', data: ggml },
      { name: './libllama.1.dylib', data: llama },
    ]);
    await install(data, archive);
    expect(await llamaRuntimeInstalled(data, pinFor(archive))).toBe(true);
  });

  it('refuses a download of the wrong size even if the adapter accepted it', async () => {
    const data = await dataRoot();
    const archive = tarGz(releaseEntries());
    const longer = Buffer.concat([archive, Buffer.from('x')]);
    await expect(
      install(data, archive, pinFor(archive), {
        downloadFile: adapter(archive, { lax: longer }),
      }),
    ).rejects.toMatchObject(integrity);
    await expectNoRuntime(data);
    // A bad archive is never kept for a resume.
    await expect(
      lstat(join(data, LLAMA_RUNTIME_STAGING_DIRECTORY, 'download')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses an archive whose digest does not match the pin', async () => {
    const data = await dataRoot();
    const archive = tarGz(releaseEntries());
    await expect(
      install(data, archive, pinFor(archive, { sha256: sha('other') })),
    ).rejects.toMatchObject(integrity);
    await expectNoRuntime(data);
  });

  it('maps the adapter’s own integrity error and discards the partial', async () => {
    const data = await dataRoot();
    const archive = tarGz(releaseEntries());
    const error = Object.assign(new Error('digest'), { code: 'digest' });
    await expect(
      install(data, archive, pinFor(archive), {
        downloadFile: vi.fn(async () => {
          throw error;
        }),
        isDownloadIntegrityError: (caught) => caught === error,
      }),
    ).rejects.toMatchObject(integrity);
    await expect(
      lstat(join(data, LLAMA_RUNTIME_STAGING_DIRECTORY, 'download')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses a pinned file whose bytes do not match its digest', async () => {
    const data = await dataRoot();
    const archive = tarGz(releaseEntries());
    const pin = pinFor(archive);
    await expect(
      install(data, archive, {
        ...pin,
        files: { ...pin.files, 'libggml.1.dylib': sha('tampered') },
      }),
    ).rejects.toMatchObject(integrity);
    await expectNoRuntime(data);
  });

  it.each([
    ['a parent-directory entry', { name: `${top}/../evil`, data: 'x' }],
    ['an absolute entry', { name: '/tmp/evil', data: 'x' }],
    [
      'a symlink alias leaving the directory',
      { name: `${top}/libggml.1.dylib`, type: '2', linkName: '../../evil' },
    ],
    [
      'an absolute symlink alias',
      { name: `${top}/libggml.1.dylib`, type: '2', linkName: '/etc/hosts' },
    ],
    [
      'a hardlink alias to another directory',
      { name: `${top}/libllama.1.dylib`, type: '1', linkName: 'other/lib' },
    ],
    [
      'a pinned name that is a device',
      { name: `${top}/libggml.1.dylib`, type: '3' },
    ],
  ] as const)('refuses %s, writing nothing', async (_label, hostile) => {
    const data = await dataRoot();
    const name = (hostile as TarEntrySpec).name;
    const entries = releaseEntries().filter((entry) => entry.name !== name);
    const archive = tarGz([...entries, hostile as TarEntrySpec]);
    await expect(install(data, archive)).rejects.toMatchObject(integrity);
    await expectNoRuntime(data);
    const parent = join(data, '..');
    expect(await readdir(parent)).toEqual(['data']);
  });

  it('refuses a pinned name that appears twice', async () => {
    const data = await dataRoot();
    const archive = tarGz([
      ...releaseEntries(),
      { name: `${top}/llama-server`, data: 'a second, different server' },
    ]);
    await expect(install(data, archive)).rejects.toMatchObject(integrity);
    await expectNoRuntime(data);
  });

  it('caps decompressed bytes and the number of entries', async () => {
    const data = await dataRoot();
    const archive = tarGz([
      ...releaseEntries(),
      { name: `${top}/padding`, data: Buffer.alloc(64 * 1024) },
    ]);
    await expect(
      install(data, archive, pinFor(archive, { maxExtractedBytes: 16 * 1024 })),
    ).rejects.toMatchObject(integrity);
    const many = tarGz([
      ...releaseEntries(),
      ...Array.from({ length: 20 }, (_, index) => ({
        name: `${top}/extra-${index}`,
        data: 'x',
      })),
    ]);
    await expect(
      install(data, many, pinFor(many, { maxEntries: 10 })),
    ).rejects.toMatchObject(integrity);
    await expectNoRuntime(data);
  });

  it('cancels mid-download, keeps the partial and resumes on retry', async () => {
    const data = await dataRoot();
    const archive = tarGz(releaseEntries());
    const started = Promise.withResolvers<void>();
    const seen: string[] = [];
    const downloadFile = vi.fn(async (input: ModelBankDownload) => {
      const path = join(input.storageRoot, `${input.destination}.partial`);
      seen.push(`${input.storageRoot}|${input.destination}`);
      if (downloadFile.mock.calls.length === 1) {
        await writeFile(path, archive.subarray(0, 10));
        input.onProgress({ bytesWritten: 10 });
        started.resolve();
        await new Promise<never>((_resolve, reject) =>
          input.signal.addEventListener(
            'abort',
            () => reject(input.signal.reason),
            { once: true },
          ),
        );
      }
      // The resume continues from the bytes already on disk.
      const partial = await readFile(path);
      expect(partial).toEqual(archive.subarray(0, 10));
      await writeFile(join(input.storageRoot, input.destination), archive);
      await rm(path);
      input.onProgress({ bytesWritten: archive.length });
    });
    const cancel = new AbortController();
    const first = install(data, archive, pinFor(archive), {
      downloadFile,
      signal: cancel.signal,
    });
    await started.promise;
    cancel.abort();
    await expect(first).rejects.toThrow();
    await expectNoRuntime(data);
    await install(data, archive, pinFor(archive), { downloadFile });
    expect(seen[0]).toBe(seen[1]);
    expect(await llamaRuntimeInstalled(data, pinFor(archive))).toBe(true);
  });

  it('reports a transfer failure and lets a retry succeed', async () => {
    const data = await dataRoot();
    const archive = tarGz(releaseEntries());
    const downloadFile = vi
      .fn(adapter(archive))
      .mockRejectedValueOnce(new Error('connection reset'));
    await expect(
      install(data, archive, pinFor(archive), { downloadFile }),
    ).rejects.toMatchObject({ reason: 'transfer-failed' });
    await expectNoRuntime(data);
    await install(data, archive, pinFor(archive), { downloadFile });
    expect(await llamaRuntimeInstalled(data, pinFor(archive))).toBe(true);
  });

  it('refuses a concurrent install for the same data root', async () => {
    const data = await dataRoot();
    const archive = tarGz(releaseEntries());
    const gate = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    const slow = adapter(archive);
    const downloadFile = vi.fn(async (input: ModelBankDownload) => {
      entered.resolve();
      await gate.promise;
      return slow(input);
    });
    const first = install(data, archive, pinFor(archive), { downloadFile });
    await entered.promise;
    await expect(install(data, archive)).rejects.toBeInstanceOf(
      LlamaRuntimeBusyError,
    );
    gate.resolve();
    await first;
    expect(downloadFile).toHaveBeenCalledOnce();
  });

  it('replaces a damaged runtime, and leaves a good one untouched on failure', async () => {
    const data = await dataRoot();
    const archive = tarGz(releaseEntries());
    const runtime = join(data, LLAMA_RUNTIME_DIRECTORY);
    await mkdir(runtime);
    await writeFile(join(runtime, 'llama-server'), 'damaged');
    await writeFile(join(runtime, 'stray'), 'left by someone');
    expect(await llamaRuntimeInstalled(data, pinFor(archive))).toBe(false);
    await install(data, archive);
    expect((await readdir(runtime)).sort()).toEqual([
      'libggml.1.dylib',
      'libllama.1.dylib',
      'llama-server',
    ]);
    const before = await readFile(join(runtime, 'llama-server'));
    await expect(
      install(data, archive, pinFor(archive, { sha256: sha('other') })),
    ).rejects.toBeInstanceOf(ModelBankPrerequisiteError);
    expect(await readFile(join(runtime, 'llama-server'))).toEqual(before);
    expect(await llamaRuntimeInstalled(data, pinFor(archive))).toBe(true);
  });

  it('keeps the production pin shape the installer needs', () => {
    const pin: LlamaRuntimeArchivePin = LLAMA_DARWIN_ARM64_RELEASE;
    expect(pin.executable).toBe('llama-server');
    expect(Object.keys(pin.files)).toHaveLength(11);
    expect(LLAMA_DARWIN_ARM64_RELEASE.license).toEqual({
      id: 'MIT',
      notice: `https://github.com/ggml-org/llama.cpp/blob/${LLAMA_DARWIN_ARM64_RELEASE.revision}/LICENSE`,
    });
  });
});
