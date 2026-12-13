// Copied into an explicit generic smoke bundle by build-desktop-app.mjs.
// The wrapper supplies the real app data directory. Start the app first so its
// runtime claims that directory before the bank writes any model files.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { createModelBank } from '@happyvertical/smrt-desktop/model-bank';

const dataRoot = process.env.SMRT_DATA_DIR;
assert(dataRoot && isAbsolute(dataRoot), 'wrapper must supply its app data root');
await import('./build/index.js');
const root = await realpath(dataRoot);
const modelFiles = new Map([
  ['fixture-00001-of-00002.gguf', Buffer.from('first model shard')],
  ['fixture-00002-of-00002.gguf', Buffer.from('second model shard')],
]);
const target = { id: 'wrapper-model-fixture', label: 'Model bank fixture', kind: 'managed' };
const revision = 'fixture-1';
const origin = 'https://fixture.invalid';
const options = {
  dataRoot: root,
  catalog: {
    version: 1,
    packs: [{
      target,
      origin,
      revision,
      license: { id: 'MIT', notice: 'Disposable fixture.' },
      requirements: { backend: 'fixture', minimumMemoryBytes: 1 },
      files: [...modelFiles].map(([name, bytes]) => ({
        name,
        url: `${origin}/${revision}/${name}`,
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      })),
    }],
  },
  checkRuntime: async () => 'ready',
  async downloadFile({ destination, storageRoot, onProgress, signal }) {
    signal.throwIfAborted();
    const bytes = modelFiles.get(destination);
    assert(bytes);
    await writeFile(join(storageRoot, destination), bytes);
    onProgress({ bytesWritten: bytes.length });
  },
};

const bank = await createModelBank(options);
const initial = (await bank.status(target.id)).readiness.state;
const persisted = initial === 'ready';
if (!persisted) {
  assert(['license-required', 'not-installed'].includes(initial));
  assert.equal(await bank.resolveInstalled(target.id), null);
  await bank.acknowledgeLicense(target.id, revision);
  assert.equal((await bank.install(target.id)).readiness.state, 'ready');
}

const reopened = await createModelBank(options);
const installed = await reopened.resolveInstalled(target.id);
assert.equal(installed?.length, modelFiles.size);
for (const [index, [name, bytes]] of [...modelFiles].entries()) {
  const path = installed[index];
  const appRelativePath = relative(root, await realpath(path));
  assert(appRelativePath.startsWith(`model-bank-v1${sep}`), 'model must live under the wrapper data root');
  assert(path.endsWith(name));
  assert.deepEqual(await readFile(path), bytes);
}
if (persisted) {
  await reopened.remove(target.id);
  assert.equal(await reopened.resolveInstalled(target.id), null);
  assert.equal((await reopened.status(target.id)).readiness.state, 'not-installed');
}

await writeFile(
  join(root, 'model-bank-smoke-result.json'),
  JSON.stringify({ phase: persisted ? 'removed-after-restart' : 'installed' }),
  { mode: 0o600 },
);
