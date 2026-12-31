// The Actions pages over real packages (#6693): an app with stock and
// products on offers their operations as forms made from what the packages
// declare, a person records a product, receives stock for it and sees the
// level change, and the package's own refusal reaches them word for word.
// No line here, or in the pages, names a package's screen.
import {
  type ApprovedOperationForm,
  type OperationFormView,
  parseOperationForm,
} from '@happyvertical/smrt-svelte/operations/forms';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Command } from '../engine/index.ts';
import { ModelAccessGrant } from '../lib/objects/ModelAccessGrant.ts';
import { getHost } from '../lib/server/host.ts';
import type { Principal } from '../lib/server/owner.ts';
import { staffDescription } from '../lib/server/staff-access.ts';
import {
  openShell,
  runAs,
  type ShellHarness,
} from '../lib/server/test-support.ts';
import { can } from '../lib/ui/access.ts';
import { buildMenu } from '../lib/ui/menu.ts';
import type { Description, RecordRow } from '../lib/ui/types.ts';
import { hostOwner } from '../test/engine-principal.ts';
import { load as loadIndex } from './actions/+page.server.ts';
import { load as loadForm } from './actions/[recipe]/[operation]/+page.server.ts';
import { GET as describeApp } from './api/shell/describe/+server.ts';
import { GET as operations } from './api/shell/package-operations/+server.ts';
import { POST as run } from './api/shell/package-operations/[recipe]/[operation]/+server.ts';
import { GET as records } from './api/shell/records/[model]/+server.ts';
import { PUT as updateRecord } from './api/shell/records/[model]/[id]/+server.ts';

const PACKAGES = [
  '@happyvertical/smrt-products',
  '@happyvertical/smrt-inventory',
];
const STOCK = 'inventory.stock';
const PRODUCTS = 'products.simple';
let h: ShellHarness;

function request(path: string, who: Principal, body?: object) {
  const url = new URL(path, 'http://localhost');
  return {
    url,
    request: new Request(
      url,
      body && {
        method: 'POST',
        headers: { origin: url.origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
    ),
    locals: { user: { id: who.id }, tenantId: who.tenantId },
    cookies: { get: () => undefined },
  };
}

const describe = async (who: Principal): Promise<Description> =>
  (await describeApp(request('/api/shell/describe', who) as never)).json();

/** A page's load, reading the shell's own routes as the browser's would. */
function page(who: Principal, path: string, params: Record<string, string>) {
  return {
    ...request(path, who),
    params,
    depends: () => {},
    parent: async () => ({ description: await describe(who) }),
    fetch: async (target: string) => {
      const event = request(target, who);
      const parts = event.url.pathname.split('/');
      return parts[3] === 'records'
        ? records({ ...event, params: { model: parts[4] } } as never)
        : operations(event as never);
    },
  } as never;
}

type FormPage = {
  admitted: ApprovedOperationForm;
  view: OperationFormView;
  operationId: string | null;
  title: string;
  missing: { label: string; model: string; addable: boolean }[];
};
const form = async (recipe: string, operation: string) =>
  (await loadForm(
    page(h.owner, `/actions/${recipe}/${operation}`, { recipe, operation }),
  )) as unknown as FormPage;

/** What the page sends: the form's fields, read by the shared parser. */
async function send(
  recipe: string,
  operation: string,
  typed: Record<string, string>,
) {
  const opened = await form(recipe, operation);
  const data = new FormData();
  if (opened.operationId) data.set('operationId', opened.operationId);
  for (const [name, value] of Object.entries(typed)) data.set(name, value);
  const parsed = parseOperationForm(opened.admitted, opened.view, data);
  expect(parsed.invalidField).toBeUndefined();
  return run({
    ...request(
      `/api/shell/package-operations/${recipe}/${operation}`,
      h.owner,
      parsed.input,
    ),
    params: { recipe, operation },
  } as never);
}

const choice = (view: OperationFormView, field: string, label: RegExp) => {
  const options = view.fields.find((f) => f.name === field)?.options ?? [];
  const hit = options.find((option) => label.test(option.label));
  expect(hit, `${field}: ${JSON.stringify(options)}`).toBeTruthy();
  return hit?.id ?? '';
};

async function levels(): Promise<RecordRow[]> {
  const description = await describe(h.owner);
  const model = Object.keys(description.models).find((name) =>
    description.models[name].extends?.endsWith(':StockLevel'),
  );
  const response = await records({
    ...request(`/api/shell/records/${model}`, h.owner),
    params: { model },
  } as never);
  return (await response.json()).records;
}

beforeAll(async () => {
  h = await openShell({ packages: PACKAGES });
  const host = await getHost();
  const commands: Command[] = [
    { type: 'enableRecipe', recipe: PRODUCTS },
    { type: 'enableRecipe', recipe: STOCK },
  ];
  for (const command of commands)
    await host.execute(hostOwner(host, h.owner.id), command, {
      author: h.owner.id,
      approved: true,
    });
}, 120_000);
afterAll(async () => h?.close());

it('offers the packages’ actions in the menu and on the Actions page', async () => {
  const description = await describe(h.owner);
  expect(description.packageActions).toBeGreaterThan(0);
  expect(buildMenu(description).map(({ href }) => href)).toContain('/actions');
  // A stock level is the sum of its movements: nobody edits one by hand, so
  // the list offers no Add, Edit or Delete. The engine refuses them anyway.
  expect(description.packageKept?.StockLevel).toEqual([
    'create',
    'update',
    'delete',
  ]);
  for (const action of ['create', 'update', 'delete'] as const)
    expect(can(description, 'StockLevel', action)).toBe(false);

  const { groups } = (await loadIndex(page(h.owner, '/actions', {}))) as {
    groups: { recipe: string; actions: { href: string; title: string }[] }[];
  };
  expect(groups.map(({ recipe }) => recipe).sort()).toEqual([STOCK, PRODUCTS]);
  // Named as the package's own form names it, else after the operation.
  const stock = groups.find(({ recipe }) => recipe === STOCK)?.actions;
  expect(stock).toContainEqual(
    expect.objectContaining({
      href: `/actions/${STOCK}/postReceipt`,
      title: 'Receive stock',
    }),
  );
  expect(stock).toContainEqual(
    expect.objectContaining({
      href: `/actions/${STOCK}/postIssue`,
      title: 'Post issue',
    }),
  );
});

it('is the owner’s alone, and knows only what the packages published', async () => {
  await expect(loadIndex(page(h.member, '/actions', {}))).rejects.toMatchObject(
    { status: 403 },
  );
  await expect(
    loadForm(
      page(h.member, `/actions/${STOCK}/postReceipt`, {
        recipe: STOCK,
        operation: 'postReceipt',
      }),
    ),
  ).rejects.toMatchObject({ status: 403 });
  await expect(form(STOCK, 'notAnOperation')).rejects.toMatchObject({
    status: 404,
  });
});

it('records a product, receives stock for it, and the level changes', async () => {
  // Nothing to choose yet: the form says which list is empty.
  const before = await form(STOCK, 'postReceipt');
  expect(before.missing).toEqual([
    expect.objectContaining({ model: 'InventoryLocation', addable: true }),
  ]);

  const product = await send(PRODUCTS, 'setupStockProduct', { name: 'Mug' });
  expect(product.status, await product.clone().text()).toBe(200);
  const { result } = (await product.json()) as { result: { skuId: string } };
  const skuId = result.skuId;
  expect(skuId).toBeTruthy();
  const place = await send(STOCK, 'setupLocation', { name: 'Shop' });
  expect(place.status, await place.clone().text()).toBe(200);

  const opened = await form(STOCK, 'postReceipt');
  expect(opened.operationId).toMatch(/^[\da-f-]{36}$/);
  expect(opened.missing).toEqual([]);
  const field = (name: string) =>
    opened.view.fields.find((f) => f.name === name);
  // The request key is the form's own, never a box to fill in.
  expect(field('operationId')).toBeUndefined();
  expect(field('qty')).toMatchObject({ kind: 'number', required: true });
  expect(field('effectiveAt')).toMatchObject({ kind: 'date' });
  // The app's own list of locations is a picker, each named as that list
  // names it (its first text field, here the location's code).
  const locationId = choice(opened.view, 'locationId', /^LOC-/);
  expect(field('locationId')?.options).toHaveLength(1);
  // This app has no list of stock-keeping units, so that one is typed.
  expect(field('skuId')).toMatchObject({ kind: 'text', required: true });

  const received = await send(STOCK, 'postReceipt', {
    skuId,
    locationId,
    qty: '5',
  });
  expect(received.status, await received.clone().text()).toBe(200);
  expect(await received.json()).toMatchObject({ status: 'done' });
  expect((await levels()).find((row) => row.skuId === skuId)?.qty).toBe(5);

  // More than there is: the package's own reason, as it gave it.
  const refused = await send(STOCK, 'postIssue', {
    skuId,
    locationId,
    qty: '99',
  });
  expect(refused.status).toBe(400);
  expect((await refused.json()).error).toMatch(/Insufficient stock/);
  expect((await levels()).find((row) => row.skuId === skuId)?.qty).toBe(5);
});

it('keeps a package’s list from staff too, whatever they were granted', async () => {
  for (const action of ['read', 'create', 'update'] as const)
    await runAs(h.owner, () => ModelAccessGrant.grant('StockLevel', action));
  const seen = await staffDescription(h.member);
  expect(Object.keys(seen.models)).toEqual(['StockLevel']);
  expect(seen.access?.StockLevel?.create).toBe(true);
  expect(can(seen, 'StockLevel', 'create')).toBe(false);
  expect(can(seen, 'StockLevel', 'update')).toBe(false);
});

it('leaves Edit on a kept list for a field the app added to it', async () => {
  const host = await getHost();
  await host.execute(
    hostOwner(host, h.owner.id),
    {
      type: 'addField',
      model: 'StockLevel',
      field: 'shelf',
      definition: { type: 'text' },
    },
    { author: h.owner.id, approved: true },
  );
  const description = await describe(h.owner);
  expect(description.packageKept?.StockLevel).toEqual(['create', 'delete']);
  expect(can(description, 'StockLevel', 'update')).toBe(true);
  // What the page offers is what the engine takes: the app's field saves,
  // the package's own does not.
  const [row] = await levels();
  const put = (body: object) =>
    updateRecord({
      ...request(`/api/shell/records/StockLevel/${row.id}`, h.owner),
      request: new Request(
        `http://localhost/api/shell/records/StockLevel/${row.id}`,
        {
          method: 'PUT',
          headers: {
            origin: 'http://localhost',
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
        },
      ),
      params: { model: 'StockLevel', id: String(row.id) },
    } as never);
  expect((await put({ shelf: 'B2' })).status).toBe(200);
  expect((await put({ qty: 500 })).status).toBe(400);
  expect((await levels())[0]).toMatchObject({ shelf: 'B2', qty: 5 });
});
