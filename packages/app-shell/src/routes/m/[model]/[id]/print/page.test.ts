import { afterAll, beforeAll, expect, it } from 'vitest';
import { getHost } from '../../../../../lib/server/host.ts';
import type { Principal } from '../../../../../lib/server/owner.ts';
import { callTool, toolsFor } from '../../../../../lib/server/policy.ts';
import {
  applyWaiting,
  openShell,
  type ShellHarness,
} from '../../../../../lib/server/test-support.ts';
import { hostOwner } from '../../../../../test/engine-principal.ts';
import { PUT as grant } from '../../../../api/shell/access/+server.ts';
import { load } from './+page.server.ts';

let harness: ShellHarness;
let order: string;
let other: string;
const currency = { type: 'money', money: { currency: 'CAD', scale: 2 } };

beforeAll(async () => {
  harness = await openShell();
  const who = harness.owner;
  await callTool(who, 'app_definemodel', {
    name: 'Purchase',
    fields: {
      number: { type: 'text' },
      buyer: { type: 'text' },
      supplier: { type: 'text' },
      orderDate: { type: 'date' },
      total: currency,
    },
  });
  await callTool(who, 'app_definemodel', {
    name: 'PurchaseLine',
    fields: {
      purchase: { type: 'reference', ref: 'Purchase' },
      item: { type: 'text' },
      quantity: { type: 'number' },
      price: currency,
    },
  });
  await callTool(who, 'app_definemodel', {
    name: 'OrdinarySale',
    fields: { total: currency },
  });
  await applyWaiting(who);
  const host = await getHost();
  const owner = hostOwner(host);
  order = String(
    (
      await host.create(owner, 'Purchase', {
        number: 'PO-001',
        buyer: 'North Farm',
        supplier: 'Co-op',
        orderDate: '2026-12-15',
        total: 375,
      })
    ).id,
  );
  other = String((await host.create(owner, 'OrdinarySale', { total: 500 })).id);
  await host.create(owner, 'PurchaseLine', {
    purchase: order,
    item: 'Feed',
    quantity: 1.5,
    price: 250,
  });

  expect((await toolsFor(who)).map(({ name }) => name)).toContain(
    'app_definetransaction',
  );
  expect(
    (await toolsFor(harness.member)).map(({ name }) => name),
  ).not.toContain('app_definetransaction');
  await callTool(who, 'app_definetransaction', {
    definition: {
      kind: 'purchase-order',
      model: 'Purchase',
      header: {
        reference: 'number',
        organization: 'buyer',
        counterparty: 'supplier',
        date: 'orderDate',
        total: 'total',
      },
      lines: {
        model: 'PurchaseLine',
        parentField: 'purchase',
        subject: 'item',
        quantity: 'quantity',
        unitPrice: 'price',
      },
    },
  });
  expect(host.def.transactions).toBeUndefined();
  await applyWaiting(who);
});

afterAll(async () => harness?.close());

function request(path: string, who: Principal, body?: object) {
  const url = new URL(path, 'http://localhost');
  return {
    url,
    request: new Request(
      url,
      body && {
        method: 'PUT',
        headers: { origin: url.origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
    ),
    locals: { user: { id: who.id }, tenantId: who.tenantId },
    cookies: { get: () => undefined },
  };
}

function print(who: Principal, model: string, id: string, search = '') {
  const path = `/m/${model}/${id}/print${search}`;
  const setHeaders = (headers: Record<string, string>) =>
    expect(headers).toEqual({ 'cache-control': 'private, no-store' });
  return load({
    ...request(path, who),
    params: { model, id },
    setHeaders,
    depends: () => {},
    parent: () => ({ i18n: { locale: 'en-CA' } }),
  } as never);
}

async function allowRead(model: string) {
  const result = await grant(
    request('/api/shell/access', harness.owner, {
      model,
      action: 'read',
      allowed: true,
    }) as never,
  );
  expect(result.status).toBe(200);
}

it('previews an approved purchase order with exact arithmetic, paper links and no record changes', async () => {
  const host = await getHost();
  const before = await host.get(hostOwner(host), 'Purchase', order);
  const result = await print(
    harness.owner,
    'Purchase',
    order,
    '?lang=es&paper=a4',
  );
  expect(result).toMatchObject({
    paper: 'a4',
    document: {
      kind: 'purchase-order',
      header: { reference: 'PO-001', date: '2026-12-15' },
      lines: [
        { subject: 'Feed', quantity: 1.5, amount: { amountMinor: '375' } },
      ],
      totals: { total: { amountMinor: '375', currency: 'CAD', scale: 2 } },
    },
    backHref: `/m/Purchase/${order}?lang=es`,
    paperHrefs: {
      letter: `/m/Purchase/${order}/print?lang=es&paper=letter`,
    },
    issues: [],
  });
  expect(await host.get(hostOwner(host), 'Purchase', order)).toEqual(before);
  expect(
    (await print(harness.owner, 'Purchase', order, '?paper=unknown'))?.paper,
  ).toBe('letter');
  await expect(
    print(harness.owner, 'OrdinarySale', other),
  ).rejects.toMatchObject({ status: 404 });
});

it('keeps a staff print closed until both grants exist and blocks missing totals', async () => {
  const h = harness;
  await expect(print(h.member, 'Purchase', order)).rejects.toMatchObject({
    status: 404,
  });
  await allowRead('Purchase');
  await expect(print(h.member, 'Purchase', order)).resolves.toMatchObject({
    document: null,
    issues: expect.arrayContaining(['lines-unavailable']),
  });
  await allowRead('PurchaseLine');
  expect(
    (await print(h.member, 'Purchase', order))?.document?.lines,
  ).toHaveLength(1);
  const host = await getHost();
  await host.update(hostOwner(host), 'Purchase', order, { total: null });
  await expect(print(h.owner, 'Purchase', order)).resolves.toMatchObject({
    document: null,
    issues: expect.arrayContaining(['total-unavailable']),
  });
});
