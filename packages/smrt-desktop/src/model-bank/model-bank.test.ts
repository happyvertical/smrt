import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createModelBank,
  type ModelBankDownload,
  type ModelBankOptions,
  ModelBankPrerequisiteError,
  type ModelPackManifest,
} from './index.js';

const targetId = 'local-fixture';
const revision = 'source-123';
const origin = 'https://curated.example.invalid';
const first = Buffer.from('one shiny file');
const second = Buffer.from('the other shard');
const target = {
  id: targetId,
  label: 'Local fixture',
  kind: 'managed',
} as const;
const names = ['test-00001-of-00002.gguf', 'test-00002-of-00002.gguf'] as const;
const sources = new Map<string, Buffer>([
  [names[0], first],
  [names[1], second],
]);
const files = [...sources].map(([name, value]) => ({
  name,
  url: `${origin}/${revision}/${name}`,
  bytes: value.length,
  sha256: createHash('sha256').update(value).digest('hex'),
}));
const manifest: ModelPackManifest = {
  target,
  origin,
  revision,
  license: { id: 'MIT', notice: 'Fixture notice.' },
  requirements: { backend: 'fixture', minimumMemoryBytes: 128 },
  files,
};

const roots: string[] = [];
afterEach(async () => {
  while (roots.length) {
    const root = roots.pop();
    if (root) await rm(root, { recursive: true, force: true });
  }
});

async function fixture(options: Partial<ModelBankOptions> = {}) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'smrt-model-bank-'));
  roots.push(dataRoot);
  const writeTransfer = async ({
    destination,
    storageRoot,
    onProgress,
  }: ModelBankDownload) => {
    const contents = sources.get(destination);
    if (!contents) throw new Error('unregistered fixture');
    await writeFile(join(storageRoot, destination), contents);
    onProgress({ bytesWritten: contents.length });
  };
  const config = {
    dataRoot,
    catalog: { version: 1, packs: [manifest] },
    checkRuntime: async () => 'ready',
    downloadFile: writeTransfer,
    hardware: { platform: 'linux', arch: 'x64', memoryBytes: 1_024 },
    availableBytes: async () => 1_024n,
    ...options,
  } satisfies ModelBankOptions;
  const bank = await createModelBank(config);
  return { config, bank, writeTransfer };
}

async function restart(config: ModelBankOptions) {
  vi.resetModules();
  return (await import('./index.js')).createModelBank(config);
}

describe('curated model bank', () => {
  it('discloses the licence text page without changing the installed pack', async () => {
    const { bank, config } = await fixture();
    expect(await bank.disclose(targetId)).not.toHaveProperty('licenseTextUrl');
    await bank.acknowledgeLicense(targetId, revision);
    expect((await bank.install(targetId)).readiness.state).toBe('ready');

    const textUrl = 'https://licenses.example.invalid/LICENSE';
    const linked = await restart({
      ...config,
      catalog: {
        version: 1,
        packs: [{ ...manifest, license: { ...manifest.license, textUrl } }],
      },
    });
    expect((await linked.disclose(targetId)).licenseTextUrl).toBe(textUrl);
    const status = await linked.status(targetId);
    // Same bytes, same acceptance: a better link never asks again.
    expect(status.readiness.state).toBe('ready');
    expect(status.model.license).toEqual(manifest.license);
  });

  it('uses a safe, isolated public view and requires acknowledgment for the exact pack pins', async () => {
    const { bank, config } = await fixture();
    const [profile] = await bank.list();
    expect(profile).toEqual({
      target,
      model: {
        revision,
        license: manifest.license,
        expectedBytes: first.length + second.length,
      },
      readiness: { state: 'license-required', reason: 'license-required' },
    });
    expect(JSON.stringify(profile)).not.toContain(origin);
    await expect(bank.install(targetId)).resolves.toMatchObject({
      readiness: { state: 'license-required' },
    });
    await expect(bank.status('../private')).rejects.toThrow(
      'Unknown model target.',
    );
    await expect(bank.acknowledgeLicense(targetId, 'future')).rejects.toThrow(
      'Unknown model revision.',
    );
    await bank.acknowledgeLicense(targetId, revision);
    expect((await bank.status(targetId)).readiness.state).toBe('not-installed');

    const restored = await restart(config);
    expect((await restored.install(targetId)).readiness.state).toBe('ready');
    const edited = await restart({
      ...config,
      catalog: {
        version: 1,
        packs: [{ ...manifest, license: { id: 'MIT', notice: 'Changed.' } }],
      },
    });
    expect((await edited.status(targetId)).readiness.state).toBe(
      'license-required',
    );
    expect(await edited.resolveInstalled(targetId)).toBeNull();
  });

  it.each([
    { ...manifest, origin: 'http://curated.example.invalid' },
    { ...manifest, target: { ...target, id: 'aux' } },
    { ...manifest, target: { ...target, id: '../other' } },
    { ...manifest, files: [{ ...files[0], name: 'x/y.gguf' }] },
    {
      ...manifest,
      files: [files[0], { ...files[1], name: files[0].name.toUpperCase() }],
    },
    {
      ...manifest,
      files: [{ ...files[0], url: 'https://different.invalid/file' }],
    },
    {
      ...manifest,
      files: [{ ...files[0], url: `${origin}/x?credential=private` }],
    },
    { ...manifest, files: [{ ...files[0], bytes: Infinity }] },
    { ...manifest, files: [{ ...files[0], sha256: 'mismatch' }] },
  ])('rejects malformed catalog authority', async (pack) => {
    const { config } = await fixture();
    await expect(
      createModelBank({ ...config, catalog: { version: 1, packs: [pack] } }),
    ).rejects.toThrow(/^Invalid model bank catalog\.$/);
  });

  it('checks platform, architecture, backend, memory and disk before transfers', async () => {
    const downloadFile = vi.fn();
    const { bank, config } = await fixture({ downloadFile });
    await bank.acknowledgeLicense(targetId, revision);
    const hardware = {
      platform: 'linux',
      arch: 'x64',
      memoryBytes: 1_024,
    } as const;
    const cases = [
      [
        { hardware: { ...hardware, memoryBytes: 64 } },
        'incompatible',
        'insufficient-memory',
      ],
      [
        { checkRuntime: async () => 'unsupported-backend' },
        'incompatible',
        'unsupported-backend',
      ],
      [
        {
          checkRuntime: async () => {
            throw new Error('provider secret');
          },
        },
        'unavailable',
        'runtime-unavailable',
      ],
      [
        { availableBytes: async () => 1n },
        'insufficient-disk',
        'insufficient-disk',
      ],
      [
        {
          catalog: {
            version: 1,
            packs: [
              {
                ...manifest,
                requirements: {
                  ...manifest.requirements,
                  platforms: ['win32'],
                },
              },
            ],
          },
        },
        'incompatible',
        'unsupported-platform',
      ],
      [
        {
          catalog: {
            version: 1,
            packs: [
              {
                ...manifest,
                requirements: {
                  ...manifest.requirements,
                  architectures: ['arm64'],
                },
              },
            ],
          },
        },
        'incompatible',
        'unsupported-hardware',
      ],
    ] satisfies [Partial<ModelBankOptions>, string, string][];
    for (const [override, state, reason] of cases) {
      const handle = await createModelBank({ ...config, ...override });
      expect((await handle.status(targetId)).readiness).toEqual({
        state,
        reason,
      });
      expect((await handle.install(targetId)).readiness).toEqual({
        state,
        reason,
      });
      expect(await handle.resolveInstalled(targetId)).toBeNull();
    }
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it('coalesces an install and never publishes a partial pack, including after restart', async () => {
    const reachedSecond = Promise.withResolvers<void>();
    const finishSecond = Promise.withResolvers<void>();
    const { bank, config, writeTransfer } = await fixture();
    const downloadFile = vi.fn(async (input: ModelBankDownload) => {
      if (input.destination === names[1]) {
        reachedSecond.resolve();
        await finishSecond.promise;
        throw Error('raw upstream credential must be redacted');
      }
      await writeTransfer(input);
    });
    const handle = await createModelBank({ ...config, downloadFile });
    await bank.acknowledgeLicense(targetId, revision);
    const current = handle.install(targetId);
    const duplicated = bank.install(targetId);
    await reachedSecond.promise;
    expect((await bank.status(targetId)).readiness).toEqual({
      state: 'installing',
      progress: {
        bytesWritten: first.length,
        expectedBytes: first.length + second.length,
        phase: 'downloading',
      },
    });
    expect(await handle.resolveInstalled(targetId)).toBeNull();
    await expect(handle.remove(targetId)).rejects.toThrow(
      'Model target is busy.',
    );
    finishSecond.resolve();
    const failure = await current;
    expect(failure).toEqual(await duplicated);
    expect(failure.readiness).toEqual({
      state: 'failed',
      reason: 'transfer-failed',
    });
    expect((await bank.status(targetId)).readiness).toEqual(failure.readiness);
    expect(downloadFile).toHaveBeenCalledTimes(2);

    const retry = vi.fn(writeTransfer);
    const restarted = await restart({
      ...config,
      downloadFile: retry,
      // The space already used by the first verified shard counts toward the
      // requirement because promotion moves the files without copying.
      availableBytes: async () => BigInt(second.length),
    });
    expect((await restarted.status(targetId)).readiness).toEqual({
      state: 'not-installed',
      reason: 'interrupted',
    });
    expect((await restarted.install(targetId)).readiness.state).toBe('ready');
    expect(retry).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ destination: names[1] }),
    );
    expect((await restarted.install(targetId)).readiness.state).toBe('ready');
    expect(retry).toHaveBeenCalledTimes(1);
    const paths = await restarted.resolveInstalled(targetId, {
      expected: manifest,
    });
    expect(paths).toHaveLength(2);
    const [p1, p2] = paths ?? [];
    expect(dirname(p1)).toBe(dirname(p2));
    expect(await readFile(p1)).toEqual(first);
    expect(await readFile(p2)).toEqual(second);
    expect(
      await restarted.resolveInstalled(targetId, {
        expected: { ...manifest, revision: 'wrong' },
      }),
    ).toBeNull();
    expect(await (await restart(config)).resolveInstalled(targetId)).toEqual(
      paths,
    );
  });

  it('reclaims an invalid staged shard and never credits unrelated transport bytes', async () => {
    const { config, bank, writeTransfer } = await fixture();
    let stage = '';
    let opaque = '';
    const interrupted = await createModelBank({
      ...config,
      async downloadFile(input) {
        stage = dirname(dirname(input.storageRoot));
        if (input.destination === names[1]) {
          opaque = join(input.storageRoot, 'opaque-transport-file');
          await writeFile(opaque, Buffer.alloc(second.length));
          throw new Error('interrupted');
        }
        await writeTransfer(input);
      },
    });
    await bank.acknowledgeLicense(targetId, revision);
    expect((await interrupted.install(targetId)).readiness.state).toBe(
      'failed',
    );

    const invalid = join(stage, 'payload', names[0]);
    const corrupt = Buffer.alloc(first.length);
    await writeFile(invalid, corrupt);
    const transfer = vi.fn(writeTransfer);
    let free = BigInt(second.length);
    const restarted = await restart({
      ...config,
      downloadFile: transfer,
      availableBytes: async () => free,
    });
    expect((await restarted.status(targetId)).readiness.state).toBe(
      'insufficient-disk',
    );
    expect(await readFile(invalid)).toEqual(corrupt);
    expect((await restarted.install(targetId)).readiness.state).toBe(
      'insufficient-disk',
    );
    expect(transfer).not.toHaveBeenCalled();
    await expect(readFile(invalid)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(opaque)).toHaveLength(second.length);

    free = BigInt(first.length + second.length);
    expect((await restarted.install(targetId)).readiness.state).toBe('ready');
    expect(transfer).toHaveBeenCalledTimes(2);
  });

  it('credits and promotes a complete delivered file after a restart', async () => {
    const { config, bank, writeTransfer } = await fixture();
    const interrupted = await createModelBank({
      ...config,
      async downloadFile(input) {
        await writeTransfer(input);
        throw new Error('stopped after file delivery');
      },
    });
    await bank.acknowledgeLicense(targetId, revision);
    expect((await interrupted.install(targetId)).readiness.state).toBe(
      'failed',
    );
    expect(await interrupted.resolveInstalled(targetId)).toBeNull();

    const transfer = vi.fn(writeTransfer);
    const restarted = await restart({
      ...config,
      downloadFile: transfer,
      availableBytes: async () => BigInt(second.length),
    });
    expect((await restarted.status(targetId)).readiness.state).toBe(
      'not-installed',
    );
    expect((await restarted.install(targetId)).readiness.state).toBe('ready');
    expect(transfer).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        destination: names[1],
      }),
    );
    expect(await restarted.resolveInstalled(targetId)).toHaveLength(2);
  });

  it.each([
    ['the runtime probe', 'runtime'],
    ['the disk probe', 'disk'],
  ] as const)('honors cancellation while waiting for %s', async (_label, probe) => {
    const started = Promise.withResolvers<void>();
    const completion = Promise.withResolvers<void>();
    const downloadFile = vi.fn();
    const { bank } = await fixture({
      downloadFile,
      async checkRuntime() {
        if (probe !== 'runtime') return 'ready';
        started.resolve();
        await completion.promise;
        return 'unsupported-backend';
      },
      async availableBytes() {
        started.resolve();
        await completion.promise;
        return 0n;
      },
    });

    await bank.acknowledgeLicense(targetId, revision);
    const installing = bank.install(targetId);
    await started.promise;
    expect(await bank.cancel(targetId)).toBe(true);
    completion.resolve();

    expect((await installing).readiness).toEqual({ state: 'cancelled' });
    expect(await bank.cancel(targetId)).toBe(false);
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it('records cancellation accepted after the install outcome is selected', async () => {
    const probeStarted = Promise.withResolvers<void>();
    const space = Promise.withResolvers<bigint>();
    const downloadFile = vi.fn();
    const { bank } = await fixture({
      downloadFile,
      availableBytes() {
        probeStarted.resolve();
        return space.promise;
      },
    });
    await bank.acknowledgeLicense(targetId, revision);
    const installing = bank.install(targetId);
    await probeStarted.promise;

    space.resolve(0n);
    // Let the capacity check finish, then let installPack select its result.
    // Cancel before install resumes to publish the result and remove the guard.
    await Promise.resolve();
    await Promise.resolve();
    expect(await bank.cancel(targetId)).toBe(true);

    expect((await installing).readiness).toEqual({ state: 'cancelled' });
    expect((await bank.status(targetId)).readiness).toEqual({
      state: 'cancelled',
    });
    expect(await bank.cancel(targetId)).toBe(false);
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it('cancels safely and explicitly retries, without resetting acknowledgment', async () => {
    const started = Promise.withResolvers<void>();
    const downloadFile = vi.fn(
      ({ signal }: ModelBankDownload) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('secret')), {
            once: true,
          });
          started.resolve();
        }),
    );
    const { bank, config } = await fixture({ downloadFile });
    await bank.acknowledgeLicense(targetId, revision);
    const pending = bank.install(targetId);
    await started.promise;
    expect(await bank.cancel(targetId)).toBe(true);
    expect((await pending).readiness.state).toBe('cancelled');
    expect((await bank.status(targetId)).readiness.state).toBe('cancelled');
    expect(await bank.cancel(targetId)).toBe(false);
    expect(await bank.resolveInstalled(targetId)).toBeNull();

    const { writeTransfer } = await fixture();
    const retry = await createModelBank({
      ...config,
      downloadFile: writeTransfer,
    });
    expect((await retry.install(targetId)).readiness.state).toBe('ready');
  });

  it('checks downloaded integrity independently, then repairs corruption seen on restart', async () => {
    const { bank, config, writeTransfer } = await fixture();
    const corruptDownload = await createModelBank({
      ...config,
      async downloadFile(input) {
        await writeFile(
          join(input.storageRoot, input.destination),
          Buffer.alloc(input.expectedBytes),
        );
      },
    });
    await bank.acknowledgeLicense(targetId, revision);
    expect((await corruptDownload.install(targetId)).readiness).toEqual({
      state: 'failed',
      reason: 'integrity-failure',
    });
    expect(await bank.resolveInstalled(targetId)).toBeNull();
    expect((await bank.install(targetId)).readiness.state).toBe('ready');
    const [p1] = (await bank.resolveInstalled(targetId)) ?? [];
    await writeFile(p1, Buffer.alloc(first.length));
    expect(await bank.resolveInstalled(targetId)).toBeNull();
    const restarted = await restart({ ...config, downloadFile: writeTransfer });
    expect((await restarted.status(targetId)).readiness).toEqual({
      state: 'failed',
      reason: 'integrity-failure',
    });
    expect((await restarted.install(targetId)).readiness.state).toBe('ready');
    expect(await readFile(p1)).toEqual(first);
    await restarted.remove(targetId);
    await restarted.remove(targetId);
    const removed = await restart(config);
    expect(await removed.resolveInstalled(targetId)).toBeNull();
    expect((await removed.status(targetId)).readiness.state).toBe(
      'not-installed',
    );
  });

  it.skipIf(process.platform === 'win32')(
    'will neither follow nor remove a linked external file',
    async () => {
      const { bank, config } = await fixture();
      await bank.acknowledgeLicense(targetId, revision);
      await bank.install(targetId);
      const [p1] = (await bank.resolveInstalled(targetId)) ?? [];
      const external = join(config.dataRoot, 'outside-fixture');
      await writeFile(external, first);
      await rm(p1);
      await symlink(external, p1);
      expect(await bank.resolveInstalled(targetId)).toBeNull();
      expect((await bank.status(targetId)).readiness).toEqual({
        state: 'failed',
        reason: 'integrity-failure',
      });
      await bank.remove(targetId);
      expect(await readFile(external)).toEqual(first);
    },
  );
});

describe('runtime prerequisite', () => {
  const runtimeLicense = { id: 'MIT', notice: 'Runtime notice.' };
  /** A runtime that is missing until its prerequisite step succeeds. */
  function runtimeFixture(
    install: (input: {
      signal: AbortSignal;
      onProgress(progress: { bytesWritten: number }): void;
    }) => Promise<void> = async ({ onProgress }) =>
      onProgress({ bytesWritten: 50 }),
  ) {
    const state = { installed: false };
    const step = vi.fn(async (input: Parameters<typeof install>[0]) => {
      await install(input);
      state.installed = true;
    });
    const options = {
      checkRuntime: async () =>
        state.installed ? ('ready' as const) : ('runtime-missing' as const),
      prerequisite: {
        label: 'Fixture runtime',
        license: runtimeLicense,
        expectedBytes: 50,
        requiredDiskBytes: 100,
        install: step,
      },
    } satisfies Partial<ModelBankOptions>;
    return { state, step, options };
  }
  const packBytes = first.length + second.length;

  it('offers a pack whose runtime is missing, with the runtime licence and size', async () => {
    const { options } = runtimeFixture();
    const { bank } = await fixture(options);
    const status = await bank.status(targetId);
    expect(status.readiness.state).toBe('license-required');
    expect(status.runtime).toEqual({
      label: 'Fixture runtime',
      license: runtimeLicense,
      expectedBytes: 50,
    });
    expect((await bank.disclose(targetId)).disk.requiredBytes).toBe(
      packBytes + 100,
    );
    // Without a prerequisite the same report blocks as before.
    const { bank: plain } = await fixture({
      checkRuntime: async () => 'runtime-missing',
    });
    expect((await plain.status(targetId)).readiness).toEqual({
      state: 'unavailable',
      reason: 'runtime-unavailable',
    });
  });

  it('fetches the runtime as its own first phase, then the pack', async () => {
    const phases: unknown[] = [];
    let bank: Awaited<ReturnType<typeof createModelBank>>;
    const { options, step } = runtimeFixture(async ({ onProgress }) => {
      onProgress({ bytesWritten: 20 });
      phases.push((await bank.status(targetId)).readiness.progress);
      onProgress({ bytesWritten: 50 });
    });
    const downloadFile = vi.fn(async (input: ModelBankDownload) => {
      phases.push((await bank.status(targetId)).readiness.progress);
      const contents = sources.get(input.destination) as Buffer;
      await writeFile(join(input.storageRoot, input.destination), contents);
    });
    ({ bank } = await fixture({ ...options, downloadFile }));
    await bank.acknowledgeLicense(targetId, revision);
    expect((await bank.install(targetId)).readiness.state).toBe('ready');
    expect(step).toHaveBeenCalledOnce();
    expect(phases[0]).toEqual({
      phase: 'runtime',
      bytesWritten: 20,
      expectedBytes: packBytes + 50,
    });
    expect(phases[1]).toEqual({
      phase: 'downloading',
      bytesWritten: 50,
      expectedBytes: packBytes + 50,
    });
    const status = await bank.status(targetId);
    expect(status.readiness).toEqual({ state: 'ready' });
    expect(status).not.toHaveProperty('runtime');
  });

  it('does nothing for a runtime that is already installed', async () => {
    const { options, state, step } = runtimeFixture();
    state.installed = true;
    const { bank } = await fixture(options);
    expect(await bank.status(targetId)).not.toHaveProperty('runtime');
    await bank.acknowledgeLicense(targetId, revision);
    expect((await bank.install(targetId)).readiness.state).toBe('ready');
    expect(step).not.toHaveBeenCalled();
  });

  it('fetches only the runtime for an installed pack whose runtime went missing', async () => {
    const { options, state, step } = runtimeFixture();
    const downloadFile = vi.fn(async (input: ModelBankDownload) => {
      const contents = sources.get(input.destination) as Buffer;
      await writeFile(join(input.storageRoot, input.destination), contents);
    });
    state.installed = true;
    const { bank } = await fixture({ ...options, downloadFile });
    await bank.acknowledgeLicense(targetId, revision);
    await bank.install(targetId);
    expect(downloadFile).toHaveBeenCalledTimes(2);
    state.installed = false;
    expect((await bank.status(targetId)).readiness).toEqual({
      state: 'not-installed',
      reason: 'runtime-unavailable',
    });
    expect(await bank.resolveInstalled(targetId)).toBeNull();
    expect((await bank.install(targetId)).readiness.state).toBe('ready');
    expect(step).toHaveBeenCalledOnce();
    expect(downloadFile).toHaveBeenCalledTimes(2);
  });

  it('cancels during the runtime phase and retries from the offer', async () => {
    const entered = Promise.withResolvers<void>();
    let hold = true;
    const { options } = runtimeFixture(async ({ signal }) => {
      if (!hold) return;
      hold = false;
      entered.resolve();
      await new Promise<never>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        }),
      );
    });
    const downloadFile = vi.fn();
    const { bank } = await fixture({ ...options, downloadFile });
    await bank.acknowledgeLicense(targetId, revision);
    const pending = bank.install(targetId);
    await entered.promise;
    expect((await bank.status(targetId)).readiness.progress?.phase).toBe(
      'runtime',
    );
    expect(await bank.cancel(targetId)).toBe(true);
    expect((await pending).readiness).toEqual({ state: 'cancelled' });
    const cancelled = await bank.status(targetId);
    expect(cancelled.readiness).toEqual({ state: 'cancelled' });
    expect(cancelled.runtime?.expectedBytes).toBe(50);
    expect(downloadFile).not.toHaveBeenCalled();
    expect(await bank.resolveInstalled(targetId)).toBeNull();
  });

  it.each([
    ['integrity-failure', 'integrity-failure'],
    ['transfer-failed', 'transfer-failed'],
    ['runtime-unavailable', 'runtime-unavailable'],
    [undefined, 'runtime-unavailable'],
  ] as const)('reports a %s runtime step as failed (%s), leaving the pack alone', async (thrown, reason) => {
    const { options } = runtimeFixture(async () => {
      throw thrown ? new ModelBankPrerequisiteError(thrown) : new Error('x');
    });
    const downloadFile = vi.fn();
    const { bank } = await fixture({ ...options, downloadFile });
    await bank.acknowledgeLicense(targetId, revision);
    expect((await bank.install(targetId)).readiness).toEqual({
      state: 'failed',
      reason,
    });
    expect(downloadFile).not.toHaveBeenCalled();
    expect((await bank.status(targetId)).readiness.state).toBe('failed');
  });

  it('fails as runtime-unavailable when the runtime still does not verify', async () => {
    const { options } = runtimeFixture();
    const { bank } = await fixture({
      ...options,
      checkRuntime: async () => 'runtime-missing',
    });
    await bank.acknowledgeLicense(targetId, revision);
    expect((await bank.install(targetId)).readiness).toEqual({
      state: 'failed',
      reason: 'runtime-unavailable',
    });
  });

  it('requires disk for the runtime as well as the pack', async () => {
    const { options, step } = runtimeFixture();
    const { bank } = await fixture({
      ...options,
      availableBytes: async () => BigInt(packBytes + 99),
    });
    await bank.acknowledgeLicense(targetId, revision);
    expect((await bank.status(targetId)).readiness.state).toBe(
      'insufficient-disk',
    );
    expect((await bank.install(targetId)).readiness.state).toBe(
      'insufficient-disk',
    );
    expect(step).not.toHaveBeenCalled();
  });
});
