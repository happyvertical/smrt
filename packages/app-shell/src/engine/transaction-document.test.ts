import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import {
  AppHost,
  ApprovalRequiredError,
  type Command,
  MemoryVersionStore,
} from './index.ts';
import { slugFor } from './permissions.ts';
import { enginePrincipal } from './principal.ts';
import type { TransactionBinding } from './transaction-document.ts';

const dir = mkdtempSync(join(tmpdir(), 'transaction-document-'));
const currency = {
  type: 'money',
  money: { currency: 'CAD', scale: 2 },
} as const;
const binding = {
  kind: 'purchase-order',
  model: 'Purchase',
  header: { counterparty: 'supplier', total: 'total' },
  lines: {
    model: 'PurchaseLine',
    parentField: 'purchase',
    subject: 'item',
    quantity: 'quantity',
    unitPrice: 'price',
  },
} satisfies TransactionBinding;

const command: Command = { type: 'defineTransaction', definition: binding };
let host: AppHost;
let purchase: string;
let first: string;
let second: string;

async function run(command: Command) {
  return host.execute(hostOwner(host), command, {
    author: 'test',
    approved: true,
  });
}

beforeAll(async () => {
  host = await AppHost.open(dir, { store: new MemoryVersionStore() });
  await run({
    type: 'defineModel',
    name: 'Purchase',
    fields: { supplier: { type: 'text' }, total: currency },
  });
  await run({
    type: 'defineModel',
    name: 'PurchaseLine',
    fields: {
      purchase: { type: 'reference', ref: 'Purchase' },
      item: { type: 'text' },
      quantity: { type: 'number' },
      price: currency,
    },
  });
  const owner = hostOwner(host);
  purchase = String(
    (
      await host.create(owner, 'Purchase', {
        supplier: 'Feed supply',
        total: 400,
      })
    ).id,
  );
  const other = String(
    (await host.create(owner, 'Purchase', { supplier: 'Another', total: 250 }))
      .id,
  );
  const line = (id: string, item: string) =>
    host.create(owner, 'PurchaseLine', {
      purchase: id,
      item,
      quantity: 2,
      price: 125,
    });
  first = String((await line(purchase, 'Seed')).id);
  second = String((await line(purchase, 'Feed')).id);
  await line(other, 'Different parent');
});

afterAll(async () => {
  await host?.close();
  rmSync(dir, { recursive: true, force: true });
});

it('requires approval to bind and unbind, and protects bound fields until unbound', async () => {
  expect(host.def.transactions).toBeUndefined();
  await expect(
    host.execute(hostOwner(host), command, { author: 'test' }),
  ).rejects.toBeInstanceOf(ApprovalRequiredError);
  expect(host.def.transactions).toBeUndefined();
  await expect(
    run({
      ...command,
      definition: {
        ...binding,
        lines: { ...binding.lines, parentField: 'item' },
      },
    }),
  ).rejects.toThrow(/visible reference/);
  await expect(
    run({
      ...command,
      definition: { ...binding, header: { tax: 'supplier' } },
    }),
  ).rejects.toThrow(/visible money/);
  await run(command);
  expect(host.def.transactions).toEqual([binding]);
  await expect(
    run({
      type: 'hideField',
      model: 'PurchaseLine',
      field: 'price',
    }),
  ).rejects.toThrow(/visible money/);
  await run({
    type: 'renameField',
    model: 'PurchaseLine',
    from: 'price',
    to: 'unitPrice',
  });
  expect(host.def.transactions?.[0].lines.unitPrice).toBe('unitPrice');

  const remove: Command = { type: 'removeTransaction', model: 'Purchase' };
  const owner = hostOwner(host);
  const header = await host.get(owner, 'Purchase', purchase);
  const lines = await host.list(owner, 'PurchaseLine');
  await expect(host.plan(remove)).resolves.toMatchObject({ risky: true });
  await expect(
    host.execute(owner, remove, { author: 'test' }),
  ).rejects.toBeInstanceOf(ApprovalRequiredError);
  expect(host.def.transactions).toHaveLength(1);

  await run(remove);
  expect(host.def.transactions).toBeUndefined();
  expect(await host.get(owner, 'Purchase', purchase)).toEqual(header);
  expect(await host.list(owner, 'PurchaseLine')).toEqual(lines);
  await expect(host.plan(remove)).rejects.toThrow(/no transaction view/i);

  await run({ type: 'hideField', model: 'PurchaseLine', field: 'unitPrice' });
  expect(host.def.models.PurchaseLine.fields.unitPrice.hidden).toBe(true);
});

it('requires the exact parent and both model permissions and reports overflow', async () => {
  const read = (
    caller: ReturnType<typeof hostOwner>,
    max = 10,
    id = purchase,
  ) => host.listRelatedExact(caller, 'PurchaseLine', 'purchase', id, max);
  const staff = (models: string[], tenantId = host.tenantId) =>
    enginePrincipal({
      kind: 'user',
      userId: 'member',
      tenantId,
      permissions: models.flatMap((model) => [
        slugFor(host.def, model, 'list'),
        slugFor(host.def, model, 'get'),
      ]),
    });
  const authorized = staff(['Purchase', 'PurchaseLine']);
  for (const actor of [hostOwner(host), authorized]) {
    const { rows, overflow } = await read(actor);
    expect(new Set(rows.map(({ id }) => id))).toEqual(new Set([first, second]));
    expect(overflow).toBe(false);
  }
  await expect(read(authorized, 1)).resolves.toMatchObject({
    overflow: true,
    rows: [expect.any(Object)],
  });
  await expect(read(staff(['Purchase']))).rejects.toMatchObject({
    code: 'forbidden',
  });
  await expect(read(staff(['PurchaseLine']))).rejects.toMatchObject({
    code: 'forbidden',
  });
  await expect(
    read(staff(['Purchase', 'PurchaseLine'], 'another-tenant')),
  ).rejects.toThrow(/tenant/);
  await expect(
    read(authorized, 10, '00000000-0000-4000-8000-000000000001'),
  ).rejects.toThrow(/no Purchase/);
  await expect(read(authorized, 1001)).rejects.toThrow(/limit/);
  await expect(
    host.listRelatedExact(authorized, 'PurchaseLine', 'item', purchase, 10),
  ).rejects.toThrow(/visible reference/);
});
