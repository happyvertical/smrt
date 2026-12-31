// A starter (#6694): a product hands App Shell a template file that names
// package recipes, and a fresh profile started with it opens with those
// packages on, their lists in the menu and their actions offered. The file
// is the product's data; nothing in the shell names a package.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getHost } from '../lib/server/host.ts';
import { mountTemplateRoutes } from '../lib/server/template-routes.ts';
import { buildCatalog } from '../lib/server/templates.ts';
import {
  applyWaiting,
  openShell,
  type ShellHarness,
} from '../lib/server/test-support.ts';
import { buildMenu } from '../lib/ui/menu.ts';
import type { Description } from '../lib/ui/types.ts';
import { load as loadActions } from './actions/+page.server.ts';
import { GET as describeApp } from './api/shell/describe/+server.ts';
import { GET as operations } from './api/shell/package-operations/+server.ts';

const dir = mkdtempSync(join(tmpdir(), 'starter-'));
const file = (id: string, name: string, recipes: string[]) =>
  writeFileSync(
    join(dir, `${id}.template.json`),
    JSON.stringify({
      id,
      name,
      description: 'Products, stock on hand and what moved.',
      icon: 'box',
      template: {
        format: 1,
        definition: {
          format: 1,
          name,
          // Written in no useful order: the shell puts each after what it
          // builds on.
          recipes,
          models: {
            Reminder: {
              label: 'Reminders',
              titleField: 'title',
              fields: { title: { type: 'text', required: true } },
            },
          },
        },
      },
    }),
  );
file('stock', 'Stock', ['inventory.stock', 'products.simple']);
// One that only turns a package on.
writeFileSync(
  join(dir, 'products.template.json'),
  JSON.stringify({
    id: 'products',
    name: 'Products',
    description: 'Products only.',
    icon: 'box',
    template: {
      format: 1,
      definition: {
        format: 1,
        name: 'Products',
        recipes: ['products.simple'],
        models: {},
      },
    },
  }),
);
// A starter for a package this product did not ship.
file('orders', 'Orders', ['commerce.sales']);

// Read before any package is installed: a starter must not need them to load.
const warnings: string[] = [];
const catalog = buildCatalog(
  { SMRT_APP_SHELL_TEMPLATES_DIR: dir, SMRT_APP_SHELL_TEMPLATES_HIDE: '' },
  (message) => warnings.push(message),
);
const routes = mountTemplateRoutes(() => catalog);
let h: ShellHarness;

function request(path: string, body?: object) {
  const url = new URL(path, 'http://localhost');
  return {
    url,
    params: {},
    request: new Request(url, {
      method: body ? 'POST' : 'GET',
      headers: body
        ? { origin: url.origin, 'content-type': 'application/json' }
        : {},
      body: body && JSON.stringify(body),
    }),
    locals: { user: { id: h.owner.id }, tenantId: h.owner.tenantId },
    cookies: { get: () => undefined },
  } as never;
}
const describe = async (): Promise<Description> =>
  (await describeApp(request('/api/shell/describe'))).json();

beforeAll(async () => {
  h = await openShell({
    packages: ['@happyvertical/smrt-products', '@happyvertical/smrt-inventory'],
  });
}, 120_000);
afterAll(async () => {
  await h?.close();
  rmSync(dir, { recursive: true, force: true });
});

it('loads the product’s starters with no package installed', () => {
  expect(warnings).toEqual([]);
  expect(catalog.get('stock')).toBeTruthy();
  expect(catalog.get('orders')).toBeTruthy();
});

it('offers only the starters whose packages this shell has', async () => {
  const { templates } = (await (
    await routes.list(request('/api/shell/templates'))
  ).json()) as {
    templates: { id: string; recipes?: { id: string; label: string }[] }[];
  };
  const ids = templates.map(({ id }) => id);
  expect(ids).toContain('stock');
  expect(ids).toContain('contacts');
  expect(ids).not.toContain('orders');
  expect(
    templates.find(({ id }) => id === 'stock')?.recipes?.map(({ id }) => id),
  ).toEqual(['inventory.stock', 'products.simple']);
  // Asked for by id all the same, it is refused in words; nothing waits.
  const refused = await routes.add(
    request('/api/shell/templates', { id: 'orders' }),
  );
  expect(refused.status).toBe(409);
  expect((await refused.json()).error).toContain('commerce.sales');
});

it('starts a fresh profile with the packages on, their lists and their actions', async () => {
  expect((await describe()).recipes).toEqual([]);
  // A change already waiting counts: Products is asked for first, and the
  // Stock starter then turns on only what that waiting copy lacks.
  const first = await routes.add(
    request('/api/shell/templates', { id: 'products' }),
  );
  expect(first.status, await first.clone().text()).toBe(200);
  const added = await routes.add(
    request('/api/shell/templates', { id: 'stock' }),
  );
  expect(added.status, await added.clone().text()).toBe(200);
  expect((await added.json()).result.status).toBe('change_waiting');
  // One change waiting; nothing is on until it is applied.
  expect((await getHost()).def.recipes).toEqual([]);
  await applyWaiting(h.owner);

  const description = await describe();
  expect(description.recipes).toEqual(['products.simple', 'inventory.stock']);
  const lists = Object.keys(description.models);
  for (const list of ['Product', 'StockLevel', 'InventoryLocation', 'Reminder'])
    expect(lists).toContain(list);
  expect(description.packageActions).toBeGreaterThan(0);
  expect(buildMenu(description).map(({ href }) => href)).toEqual(
    expect.arrayContaining(['/m/Product', '/m/StockLevel', '/actions']),
  );
  const page = (await loadActions({
    ...(request('/actions') as object),
    depends: () => {},
    parent: async () => ({ description }),
    fetch: async (target: string) => operations(request(target)),
  } as never)) as { groups: { recipe: string; actions: unknown[] }[] };
  expect(page.groups.map(({ recipe }) => recipe).sort()).toEqual([
    'inventory.stock',
    'products.simple',
  ]);

  // Added again, it turns nothing on twice: only what the app lacks is asked.
  const again = await routes.add(
    request('/api/shell/templates', { id: 'stock' }),
  );
  expect(again.status).toBe(409);
  // A starter with nothing left to add says so, and no change waits.
  const nothing = await routes.add(
    request('/api/shell/templates', { id: 'products' }),
  );
  expect(nothing.status).toBe(409);
  expect((await nothing.json()).error).toMatch(/already has everything/);
});
