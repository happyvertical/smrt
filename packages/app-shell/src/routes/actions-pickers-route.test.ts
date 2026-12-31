// Receiving stock by choosing, never by typing an id (#6693): where the app
// has a list for each thing an action points at (`products.clothing` gives
// stock-keeping units a list), the form offers both as choices by name.
import {
  type ApprovedOperationForm,
  type OperationFormView,
  parseOperationForm,
} from '@happyvertical/smrt-svelte/operations/forms';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getHost } from '../lib/server/host.ts';
import { openShell, type ShellHarness } from '../lib/server/test-support.ts';
import type { Description } from '../lib/ui/types.ts';
import { hostOwner } from '../test/engine-principal.ts';
import { load as loadForm } from './actions/[recipe]/[operation]/+page.server.ts';
import { GET as describeApp } from './api/shell/describe/+server.ts';
import { GET as operations } from './api/shell/package-operations/+server.ts';
import { POST as run } from './api/shell/package-operations/[recipe]/[operation]/+server.ts';
import { GET as records } from './api/shell/records/[model]/+server.ts';

const STOCK = 'inventory.stock';
let h: ShellHarness;

function request(path: string, body?: object) {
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
    locals: { user: { id: h.owner.id }, tenantId: h.owner.tenantId },
    cookies: { get: () => undefined },
  };
}

const list = async (model: string) =>
  (
    await (
      await records({
        ...request(`/api/shell/records/${model}`),
        params: { model },
      } as never)
    ).json()
  ).records as Record<string, unknown>[];

type FormPage = {
  admitted: ApprovedOperationForm;
  view: OperationFormView;
  operationId: string | null;
  missing: unknown[];
};
async function form(operation: string): Promise<FormPage> {
  const describe = async (): Promise<Description> =>
    (await describeApp(request('/api/shell/describe') as never)).json();
  return (await loadForm({
    ...request(`/actions/${STOCK}/${operation}`),
    params: { recipe: STOCK, operation },
    depends: () => {},
    parent: async () => ({ description: await describe() }),
    fetch: async (target: string) => operations(request(target) as never),
  } as never)) as unknown as FormPage;
}

async function send(operation: string, typed: Record<string, string>) {
  const opened = await form(operation);
  const data = new FormData();
  if (opened.operationId) data.set('operationId', opened.operationId);
  for (const [name, value] of Object.entries(typed)) data.set(name, value);
  const parsed = parseOperationForm(opened.admitted, opened.view, data);
  expect(parsed.invalidField).toBeUndefined();
  return run({
    ...request(
      `/api/shell/package-operations/${STOCK}/${operation}`,
      parsed.input,
    ),
    params: { recipe: STOCK, operation },
  } as never);
}

beforeAll(async () => {
  h = await openShell({
    packages: ['@happyvertical/smrt-products', '@happyvertical/smrt-inventory'],
  });
  const host = await getHost();
  const owner = () => hostOwner(host, h.owner.id);
  for (const recipe of ['products.clothing', STOCK])
    await host.execute(
      owner(),
      { type: 'enableRecipe', recipe },
      { author: h.owner.id, approved: true },
    );
  // The product and its unit are ordinary records here: the Add pages.
  const product = await host.create(owner(), 'Product', { name: 'Mug' });
  await host.create(owner(), 'Sku', {
    productId: product.id,
    code: 'MUG-1',
    name: 'Mug, blue',
  });
}, 120_000);
afterAll(async () => h?.close());

it('offers the unit and the place as choices, and the level follows', async () => {
  expect((await send('setupLocation', { name: 'Shop' })).status).toBe(200);
  const receive = await form('postReceipt');
  expect(receive.missing).toEqual([]);
  const options = (field: string) =>
    receive.view.fields.find(({ name }) => name === field)?.options ?? [];
  expect(options('skuId')).toHaveLength(1);
  expect(options('locationId')).toHaveLength(1);
  // A person reads a name or a code there, never a record id.
  for (const field of ['skuId', 'locationId'])
    expect(options(field)[0].label).not.toBe(options(field)[0].id);

  const answer = await send('postReceipt', {
    skuId: options('skuId')[0].id,
    locationId: options('locationId')[0].id,
    qty: '4',
  });
  expect(answer.status, await answer.clone().text()).toBe(200);
  const description: Description = await (
    await describeApp(request('/api/shell/describe') as never)
  ).json();
  const level = Object.keys(description.models).find((name) =>
    description.models[name].extends?.endsWith(':StockLevel'),
  );
  expect((await list(level ?? '')).map(({ qty }) => Number(qty))).toEqual([4]);
});
