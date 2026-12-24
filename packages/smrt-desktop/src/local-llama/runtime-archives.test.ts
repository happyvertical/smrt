import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { curateCatalog } from '../model-bank/catalog.js';
import {
  createLlamaRuntimeArchiveBank,
  DEFAULT_LLAMA_MODEL_PACK,
  LLAMA_LINUX_X64_CUDA_RELEASE,
  LLAMA_LINUX_X64_VULKAN_RELEASE,
  LLAMA_MODEL_CATALOG,
  LLAMA_RUNTIME_ARCHIVE_CATALOG,
  QWEN4_MODEL_PACK,
  selectLlamaRuntimeArchive,
} from './index.js';
import { verifyRuntimeFiles } from './process.js';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

it('recommends the light model and retains exact separate optional Qwen4 pins', () => {
  const catalog = curateCatalog(LLAMA_MODEL_CATALOG);
  expect([...catalog.keys()]).toEqual([
    DEFAULT_LLAMA_MODEL_PACK.target.id,
    'qwen3.5-9b-q4-k-m',
    'qwen3.5-27b-q4-k-m',
    QWEN4_MODEL_PACK.target.id,
  ]);
  const light = catalog.get(DEFAULT_LLAMA_MODEL_PACK.target.id);
  if (!light) throw new Error('Missing lightweight candidate.');
  expect(light.expectedBytes).toBe(3_413_361_504);
  // The fit estimate, so a 16 GB computer is offered the light model.
  expect(light.requirements.minimumMemoryBytes).toBeLessThan(16 * 1024 ** 3);
  expect(light.files[1].name).toBe('mmproj-F16.gguf');
  expect(Object.isFrozen(DEFAULT_LLAMA_MODEL_PACK.files[1])).toBe(true);
});

it.each([
  ['linux', 'cuda', 824_325_066, 2],
  ['linux', 'vulkan', 36_548_037, 1],
  ['win32', 'cuda', 767_276_384, 2],
  ['win32', 'vulkan', 38_631_857, 1],
] as const)('selects only the pinned %s x64 %s archives', async (platform, accelerator, bytes, count) => {
  const target = selectLlamaRuntimeArchive(platform, 'x64', accelerator);
  if (!target) throw new Error('Missing runtime archive candidate.');
  const catalog = curateCatalog(LLAMA_RUNTIME_ARCHIVE_CATALOG);
  expect(catalog.size).toBe(4);
  expect(catalog.get(target.target.id)?.expectedBytes).toBe(bytes);
  expect(target.files).toHaveLength(count);
  expect(
    selectLlamaRuntimeArchive(platform, 'arm64', accelerator),
  ).toBeUndefined();
  expect(
    selectLlamaRuntimeArchive('darwin', 'arm64', accelerator),
  ).toBeUndefined();

  const dataRoot = await mkdtemp(join(tmpdir(), 'llama-archives-'));
  roots.push(dataRoot);
  const transfer = vi.fn(
    async ({
      destination,
      storageRoot,
    }: {
      destination: string;
      storageRoot: string;
    }) => {
      await writeFile(join(storageRoot, destination), 'corrupt');
    },
  );
  const bank = await createLlamaRuntimeArchiveBank({
    dataRoot,
    hardware: { platform, arch: 'x64', memoryBytes: 16 * 1024 ** 3 },
    availableBytes: async () => BigInt(bytes),
    downloadFile: transfer,
  });
  await expect(bank.install(target.target.id)).resolves.toMatchObject({
    readiness: { state: 'license-required' },
  });
  expect(transfer).not.toHaveBeenCalled();
  await bank.acknowledgeLicense(target.target.id, target.revision);
  for (const wrong of LLAMA_RUNTIME_ARCHIVE_CATALOG.packs.filter(
    (entry) => !entry.requirements.platforms?.includes(platform),
  )) {
    await expect(bank.install(wrong.target.id)).resolves.toMatchObject({
      readiness: { state: 'incompatible', reason: 'unsupported-platform' },
    });
  }
  expect(transfer).not.toHaveBeenCalled();
  await expect(bank.install(target.target.id)).resolves.toMatchObject({
    readiness: { state: 'failed', reason: 'integrity-failure' },
  });
  expect(transfer).toHaveBeenCalledWith(
    expect.objectContaining({
      url: target.files[0].url,
      expectedBytes: target.files[0].bytes,
      digest: {
        algorithm: 'sha256',
        encoding: 'hex',
        value: target.files[0].sha256,
      },
    }),
  );
  expect(await bank.resolveInstalled(target.target.id)).toBeNull();
});

it('omits archive download paths, request headers and credentials from failure reports', async () => {
  const target = selectLlamaRuntimeArchive('win32', 'x64', 'cuda');
  if (!target) throw new Error('Missing runtime archive candidate.');
  const dataRoot = await mkdtemp(join(tmpdir(), 'llama-archives-'));
  roots.push(dataRoot);
  const bank = await createLlamaRuntimeArchiveBank({
    dataRoot,
    hardware: { platform: 'win32', arch: 'x64', memoryBytes: 16 * 1024 ** 3 },
    availableBytes: async () => 1_000_000_000n,
    downloadFile: async ({ storageRoot, url }) => {
      throw new Error(
        `${storageRoot} ${url} Authorization: Bearer hidden-download-credential`,
      );
    },
  });
  await bank.acknowledgeLicense(target.target.id, target.revision);
  const result = await bank.install(target.target.id);
  expect(result.readiness).toEqual({
    state: 'failed',
    reason: 'transfer-failed',
  });
  const report = JSON.stringify([
    result,
    await bank.status(target.target.id),
    await bank.list(),
  ]);
  expect(report).not.toContain(dataRoot);
  expect(report).not.toContain(target.files[0].url);
  expect(report).not.toContain('Authorization');
  expect(report).not.toContain('hidden-download-credential');
});

// Optional local readback of the actual publisher archive. The fake transfer
// simulates an SDK interrupted install, then a resumed complete response.
const smokeArchive = process.env.SMRT_LLAMA_VULKAN_ARCHIVE_SMOKE;
it.skipIf(!smokeArchive)(
  'resumes and promotes the real pinned Linux Vulkan archive',
  async () => {
    if (!smokeArchive) throw new Error('Missing smoke fixture.');
    const dataRoot = await mkdtemp(join(tmpdir(), 'llama-archives-'));
    roots.push(dataRoot);
    const target = selectLlamaRuntimeArchive('linux', 'x64', 'vulkan');
    if (!target) throw new Error('Missing runtime archive candidate.');
    let interrupted = true;
    const options = {
      dataRoot,
      hardware: {
        platform: 'linux' as const,
        arch: 'x64',
        memoryBytes: 16 * 1024 ** 3,
      },
      availableBytes: async () => 100_000_000n,
      downloadFile: async ({
        storageRoot,
        destination,
      }: {
        storageRoot: string;
        destination: string;
      }) => {
        const partial = join(storageRoot, 'transport-partial');
        if (interrupted) {
          await writeFile(partial, 'partial');
          interrupted = false;
          throw new Error('interrupted');
        }
        expect(await readFile(partial, 'utf8')).toBe('partial');
        await copyFile(smokeArchive, join(storageRoot, destination));
      },
    };
    const bank = await createLlamaRuntimeArchiveBank(options);
    await bank.acknowledgeLicense(target.target.id, target.revision);
    expect((await bank.install(target.target.id)).readiness.state).toBe(
      'failed',
    );
    expect(await bank.resolveInstalled(target.target.id)).toBeNull();
    const restarted = await createLlamaRuntimeArchiveBank(options);
    expect((await restarted.install(target.target.id)).readiness.state).toBe(
      'ready',
    );
    expect(
      await restarted.resolveInstalled(target.target.id, { expected: target }),
    ).toHaveLength(1);
  },
);

it.skipIf(!smokeArchive)(
  'verifies the ELF loader names from the extracted Linux Vulkan vendor archive',
  async () => {
    if (!smokeArchive) throw new Error('Missing smoke fixture.');
    const source = join(dirname(smokeArchive), 'llama-b13016');
    const destination = await mkdtemp(join(tmpdir(), 'llama-elf-stage-'));
    roots.push(destination);
    await verifyRuntimeFiles(
      source,
      LLAMA_LINUX_X64_VULKAN_RELEASE,
      AbortSignal.timeout(10_000),
      destination,
    );
    await verifyRuntimeFiles(
      destination,
      LLAMA_LINUX_X64_VULKAN_RELEASE,
      AbortSignal.timeout(10_000),
    );
    // The verifier stages the executable read-only. Simulate a host-side replacement.
    const executable = join(
      destination,
      LLAMA_LINUX_X64_VULKAN_RELEASE.executable,
    );
    await rm(executable);
    await writeFile(executable, 'tampered');
    await expect(
      verifyRuntimeFiles(
        destination,
        LLAMA_LINUX_X64_VULKAN_RELEASE,
        AbortSignal.timeout(10_000),
      ),
    ).rejects.toThrow('Invalid local inference runtime files.');
  },
);

// Both pinned CUDA archives must be verified and extracted, then the three
// companion libraries copied into the same private release directory.
const cudaSmoke = process.env.SMRT_LLAMA_CUDA_RUNTIME_SMOKE;
it.skipIf(!cudaSmoke)(
  'verifies and streams the actual Linux CUDA ELFs and CUDA companion libraries',
  async () => {
    if (!cudaSmoke) throw new Error('Missing CUDA smoke fixture.');
    const destination = await mkdtemp(join(tmpdir(), 'llama-cuda-stage-'));
    roots.push(destination);
    await verifyRuntimeFiles(
      cudaSmoke,
      LLAMA_LINUX_X64_CUDA_RELEASE,
      AbortSignal.timeout(90_000),
      destination,
    );
    await verifyRuntimeFiles(
      destination,
      LLAMA_LINUX_X64_CUDA_RELEASE,
      AbortSignal.timeout(90_000),
    );
    await rm(join(destination, 'libcudart.so.12'));
    await expect(
      verifyRuntimeFiles(
        destination,
        LLAMA_LINUX_X64_CUDA_RELEASE,
        AbortSignal.timeout(90_000),
      ),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  },
  120_000,
);
