// A starter that turns on recipes of five packages, written in no useful
// order (#6694): the shell turns each on after what it builds on, in one
// change. The packages are found from a product's folder, as a product that
// installs them beside itself would say.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mountTemplateRoutes } from '../lib/server/template-routes.ts';
import {
  applyWaiting,
  openShell,
  type ShellHarness,
} from '../lib/server/test-support.ts';
import { TemplateCatalog } from '../lib/templates/catalog.ts';
import type { Description } from '../lib/ui/types.ts';
import { GET as describeApp } from './api/shell/describe/+server.ts';

const RECIPES = [
  'commerce.customers',
  'commerce.historical-sales',
  'commerce.market-stock',
  'commerce.purchase-stock',
  'commerce.purchases',
  'commerce.sales',
  'commerce.vendors',
  'inventory.stock',
  'products.simple',
  'profiles.identity',
  'reports.runtime',
];
const routes = mountTemplateRoutes(
  () =>
    new TemplateCatalog([
      {
        id: 'stock-and-orders',
        name: 'Stock and orders',
        description: 'Products, stock, customers, suppliers and orders.',
        icon: 'box',
        template: {
          format: 1,
          definition: {
            format: 1,
            name: 'Stock and orders',
            recipes: RECIPES,
            models: {},
          },
        },
      },
    ]),
);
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

beforeAll(async () => {
  if (!built) return;
  h = await openShell({
    packages: [
      '@happyvertical/smrt-profiles',
      '@happyvertical/smrt-products',
      '@happyvertical/smrt-inventory',
      '@happyvertical/smrt-commerce',
      '@happyvertical/smrt-reports',
    ],
    // A workspace package that has all five installed beside it.
    packagesFrom: fileURLToPath(
      new URL('../../../template-sveltekit/package.json', import.meta.url),
    ),
  });
}, 120_000);
afterAll(async () => h?.close());

// Commerce is not a dependency of this package, so a run that built only
// App Shell's own dependencies has no commerce to load: the test then waits
// for a run that built the workspace.
const built = existsSync(
  fileURLToPath(new URL('../../../commerce/dist/index.js', import.meta.url)),
);

it.skipIf(!built)(
  'turns all of them on from one pick',
  async () => {
    const added = await routes.add(
      request('/api/shell/templates', { id: 'stock-and-orders' }),
    );
    expect(added.status, await added.clone().text()).toBe(200);
    await applyWaiting(h.owner);
    const description: Description = await (
      await describeApp(request('/api/shell/describe'))
    ).json();
    expect([...description.recipes].sort()).toEqual(RECIPES);
    for (const list of ['Product', 'StockLevel', 'Customer', 'Vendor', 'Order'])
      expect(Object.keys(description.models)).toContain(list);
    expect(description.packageActions).toBeGreaterThan(0);
  },
  // Four to five minutes on a hosted CI runner; a retry finds the starter
  // already added, so it cannot rescue a run that ends early.
  600_000,
);
