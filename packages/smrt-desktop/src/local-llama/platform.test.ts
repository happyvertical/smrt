import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { ModelBankOptions } from '../model-bank/index.js';
import {
  bindManagedInference,
  DEFAULT_LLAMA_MODEL_PACK,
  LLAMA_MODEL_CATALOG,
  QWEN4_MODEL_PACK,
} from './index.js';

const platforms = ['darwin', 'linux', 'win32'] as const;
const host = platforms.find((platform) => platform === process.platform);
const sidecar = {
  bank: { resolveInstalled: vi.fn(async () => null) },
  binaryDirectory: tmpdir(),
};

it.each(
  platforms.filter((platform) => platform !== host),
)('refuses the %s package before storage or provider creation on another host', async (platform) => {
  const api = bindManagedInference(platform);
  await expect(api.checkManagedLlamaRuntime(tmpdir())).resolves.toBe(
    'unsupported-backend',
  );
  await expect(
    api.createModelBank({
      dataRoot: 'invalid',
      catalog: LLAMA_MODEL_CATALOG,
      checkRuntime: async () => 'ready',
      downloadFile: vi.fn(),
    }),
  ).rejects.toThrow(`requires a ${platform} host`);
  expect(() => api.createManagedLlamaProvider(sidecar)).toThrow(
    `requires a ${platform} host`,
  );
  expect(() => api.createOnDemandLlamaProvider(sidecar)).toThrow(
    `requires a ${platform} host`,
  );
});

it.skipIf(!host)(
  'checks injected hardware before creating inventory',
  async () => {
    if (!host) return;
    const api = bindManagedInference(host);
    const dataRoot = await mkdtemp(join(tmpdir(), 'smrt-model-host-'));
    const options: ModelBankOptions = {
      dataRoot,
      catalog: LLAMA_MODEL_CATALOG,
      checkRuntime: async () => 'ready',
      downloadFile: vi.fn(),
    };
    try {
      await expect(
        api.createModelBank({
          ...options,
          hardware: {
            platform: host === 'darwin' ? 'linux' : 'darwin',
            arch: process.arch,
            memoryBytes: 1,
          },
        }),
      ).rejects.toThrow('hardware does not match');
      expect(await readdir(dataRoot)).toEqual([]);
      const bank = await api.createModelBank(options);
      expect((await bank.list()).map(({ target }) => target)).toEqual(
        LLAMA_MODEL_CATALOG.packs.map(({ target }) => target),
      );
      expect(await readdir(dataRoot)).toEqual(['model-bank-v1']);
      expect(options.downloadFile).not.toHaveBeenCalled();
    } finally {
      await rm(dataRoot, { recursive: true, force: true });
    }
  },
);

it.skipIf(!host)(
  'preserves legacy and explicit model selection without starting a child',
  () => {
    if (!host) return;
    const api = bindManagedInference(host);
    expect(api.createManagedLlamaProvider(sidecar).target).toEqual(
      QWEN4_MODEL_PACK.target,
    );
    expect(
      api.createOnDemandLlamaProvider({
        ...sidecar,
        modelId: DEFAULT_LLAMA_MODEL_PACK.target.id,
      }).target,
    ).toEqual(DEFAULT_LLAMA_MODEL_PACK.target);
    expect(sidecar.bank.resolveInstalled).not.toHaveBeenCalled();
  },
);
