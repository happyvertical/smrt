// Child process for worker-loads.test.ts: starts ONE app worker through the
// real handle, serves it, and exits. Its main thread imports only the handle
// (not the host), so the load log's reports entries come from the worker.
//   argv: <workerEntry> <dataDir> [report | package]
import { enginePrincipal } from '../src/engine/principal.ts';
import {
  installRecipePackages,
  RECIPES,
} from '../src/engine/recipe-catalog.ts';
import { AppWorker } from '../src/engine/worker-handle.ts';

const [entry, dataDir, mode] = process.argv.slice(2);
// The host offers packages in every mode (#6516): reading their manifests
// must not load them, and a worker loads them only for an app that has one on.
installRecipePackages([
  '@happyvertical/smrt-products',
  '@happyvertical/smrt-inventory',
]);
const on = mode === 'package' ? ['products.clothing', 'inventory.stock'] : [];
const def = {
  format: 1 as const,
  name: 'loads',
  recipes: on,
  models: {
    Chore: { fields: { title: { type: 'text' as const } } },
    ...Object.fromEntries(
      on.flatMap((id) =>
        Object.entries(RECIPES[id].models).map(([name, model]) => [
          name,
          { label: name, extends: model.parent, fields: {}, methods: {} },
        ]),
      ),
    ),
  },
};
const worker = new AppWorker(entry, { dataDir, def, version: 1 });
const me = enginePrincipal({
  kind: 'user',
  tenantId: worker.tenantId,
  userId: 'owner',
  permissions: ['u_chores.list', 'u_chores.get', 'u_chores.create'],
});
await worker.ready;
const row = await worker.call<{ id: string }>('create', me, 'Chore', {
  title: 'kept',
});
await worker.call('get', me, 'Chore', row.id);
await worker.call('list', me, 'Chore');
if (mode === 'report') {
  await worker.call('runReport', me, {
    version: 1,
    title: 'Chores',
    source: 'Chore',
    dimensions: [],
    measures: [{ fn: 'count', as: 'n' }],
  }, { maxRows: 10 });
}
await worker.retire();
process.exit(0);
