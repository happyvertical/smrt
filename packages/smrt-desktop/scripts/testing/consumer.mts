import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isBuiltin, registerHooks } from 'node:module';
import { join } from 'node:path';
import type {
  ModelBankOptions,
  ModelPackManifest,
} from '@happyvertical/smrt-linux/managed-inference';

assert.equal(process.permission?.has('net'), false);
assert.throws(
  () => import.meta.resolve('@happyvertical/smrt-desktop/model-bank'),
  {
    code: 'ERR_MODULE_NOT_FOUND',
  },
);
const browserOnly = registerHooks({
  resolve(specifier, context, next) {
    assert.ok(
      !isBuiltin(specifier),
      `Node dependency in browser entry: ${specifier}`,
    );
    return next(specifier, context);
  },
});
const { contextError, ready } = await import('./browser.mjs');
assert.equal(contextError, 'context-exceeded');
browserOnly.deregister();

const {
  checkManagedLlamaRuntime,
  createModelBank,
  createOnDemandLlamaProvider,
  LLAMA_MODEL_CATALOG,
} = await import('@happyvertical/smrt-linux/managed-inference');
const [pinned] = LLAMA_MODEL_CATALOG.packs;
assert.ok(pinned?.files.length);

const id = 'fixture';
const pack: ModelPackManifest = {
  target: { id, kind: 'managed', label: 'Offline fixture' },
  license: { id: 'MIT', notice: 'Test pack.' },
  revision: 'v1',
  origin: 'https://fixture.invalid',
  requirements: {
    backend: 'fixture',
    minimumMemoryBytes: 128,
    architectures: ['x64'],
  },
  files: [
    {
      name: 'fixture.gguf',
      url: 'https://fixture.invalid/fixture.gguf',
      bytes: 5,
      sha256:
        '9372c470eeadd5ecd9c3c74c2b3cb633f8e2f2fad799250a0f70d652b6b825e4',
    },
  ],
};
const dataRoot = join(process.cwd(), 'data');
let transfers = 0;
let contents = 'wrong';
const hardware = { platform: process.platform, arch: 'x64', memoryBytes: 1024 };
const options: ModelBankOptions = {
  dataRoot,
  catalog: { version: 1, packs: [pack] },
  hardware,
  checkRuntime: async () => 'ready',
  async downloadFile({ storageRoot, destination }) {
    transfers++;
    await writeFile(join(storageRoot, destination), contents);
  },
};

const phase = process.argv[2];
if (phase === 'foreign') {
  assert.equal(await checkManagedLlamaRuntime(dataRoot), 'unsupported-backend');
  await assert.rejects(createModelBank(options), /requires a .* host/);
} else if (phase === 'install') {
  // Frozen 0.83.1 layout + binding for the manifest above. Regenerating these
  // through today's writer would miss an accidental inventory migration.
  const binding =
    '8f1cce92550703f585a393bb7a0e91232d4844480fd3c91597cb61232081f9b9';
  const legacy = join(dataRoot, 'model-bank-v1', id);
  const installed = join(legacy, 'data', 'installed', binding);
  await mkdir(join(legacy, 'licenses', binding), { recursive: true });
  await mkdir(installed, { recursive: true });
  await writeFile(join(installed, 'fixture.gguf'), 'model');
  const bank = await createModelBank(options);
  assert.ok(ready((await bank.status(id)).readiness));
  assert.ok(await bank.resolveInstalled(id, { expected: pack }));
  assert.equal(transfers, 0);
  await bank.remove(id);

  const fresh = await createModelBank({
    ...options,
    dataRoot: join(dataRoot, 'fresh'),
  });
  assert.equal((await fresh.install(id)).readiness.reason, 'license-required');
  assert.equal(await fresh.resolveInstalled(id), null);
  const unsupported = await createModelBank({
    ...options,
    hardware: { ...hardware, arch: 'unsupported' },
  });
  assert.equal(
    (await unsupported.install(id)).readiness.reason,
    'unsupported-hardware',
  );
  assert.equal(transfers, 0);
  assert.equal((await bank.status(id)).readiness.state, 'not-installed');
  assert.equal((await bank.install(id)).readiness.reason, 'integrity-failure');
  assert.equal(await bank.resolveInstalled(id), null);
  contents = 'model';
  assert.ok(ready((await bank.install(id)).readiness));
  assert.equal(transfers, 2);
} else {
  assert.equal(phase, 'restart');
  const bank = await createModelBank(options);
  assert.ok(ready((await bank.list())[0].readiness));
  const files = await bank.resolveInstalled(id, { expected: pack });
  assert.ok(files);
  assert.equal(await readFile(files[0], 'utf8'), 'model');
  assert.equal(transfers, 0);
  await bank.remove(id);
  assert.equal(await bank.resolveInstalled(id), null);
  assert.equal((await bank.status(id)).readiness.state, 'not-installed');

  // No runtime files, hosted credentials or network access in this process.
  const provider = createOnDemandLlamaProvider({
    bank,
    binaryDirectory: dataRoot,
    modelId: pinned.target.id,
  });
  let hostedAttempts = 0;
  globalThis.fetch = async () => {
    hostedAttempts++;
    throw new Error('Hosted fallback attempted');
  };
  try {
    assert.ok(!ready((await provider.status()).readiness));
    await assert.rejects(
      provider.complete({
        system: 'Local',
        prompt: 'Offline',
        maxOutputTokens: 8,
      }),
      /unavailable/,
    );
  } finally {
    await provider.stop();
  }
  assert.equal(hostedAttempts, 0);
}
