import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Command } from '../engine/index.ts';
import { App } from '../lib/objects/App.ts';
import { getHost } from '../lib/server/host.ts';
import type { Principal } from '../lib/server/owner.ts';
import { staffDescription } from '../lib/server/staff-access.ts';
import {
  applyWaiting,
  openShell,
  runAs,
  type ShellHarness,
} from '../lib/server/test-support.ts';
import type { RecordRow } from '../lib/ui/types.ts';
import { hostOwner } from '../test/engine-principal.ts';
import { PUT as grant } from './api/shell/access/+server.ts';
import { GET as describeApp } from './api/shell/describe/+server.ts';
import {
  POST as create,
  GET as list,
} from './api/shell/records/[model]/+server.ts';
import { GET as get } from './api/shell/records/[model]/[id]/+server.ts';
import { load } from './m/[model]/[id]/+page.server.ts';

let h: ShellHarness;
let client: string;
let visit: string;

function request(path: string, who: Principal, body?: object, method = 'POST') {
  const url = new URL(path, 'http://localhost');
  return {
    url,
    request: new Request(
      url,
      body && {
        method,
        headers: { origin: url.origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
    ),
    locals: { user: { id: who.id }, tenantId: who.tenantId },
    cookies: { get: () => undefined },
  };
}

async function seed(model: string, data: object): Promise<string> {
  const response = await create({
    ...request(`/api/shell/records/${model}`, h.owner, data),
    params: { model },
  } as never);
  expect(response.status).toBe(201);
  return (await response.json()).id;
}

beforeAll(async () => {
  h = await openShell();
  await runAs(h.owner, async () => {
    await App.defineModel('Client', {
      name: { type: 'text' },
      notes: { type: 'text' },
    });
    await App.defineModel('Visit', {
      client: { type: 'reference', ref: 'Client' },
    });
  });
  await applyWaiting(h.owner);
  client = await seed('Client', {
    name: 'Ada',
    notes: 'Only on client detail',
  });
  visit = await seed('Visit', { client });
  for (let i = 0; i < 500; i++) await seed('Client', { name: `Client ${i}` });
}, 120_000);
afterAll(async () => h?.close());

async function profile(
  who: Principal,
  model: string,
  id: string,
  override?: {
    client: unknown;
  },
  returnTo?: string,
) {
  const owner = who === h.owner;
  return load({
    ...request(
      `/m/${model}/${id}${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ''}`,
      who,
    ),
    params: { model, id },
    depends: () => {},
    parent: async () => ({
      description: owner
        ? await (
            await describeApp(request('/api/shell/describe', who) as never)
          ).json()
        : await staffDescription(who),
    }),
    fetch: async (path: string) => {
      const event = request(path, who);
      const [, , , , name, key] = event.url.pathname.split('/');
      if (!key) return list({ ...event, params: { model: name } } as never);
      const response = await get({
        ...event,
        params: { model: name, id: key },
      } as never);
      return override && name === model && key === id
        ? Response.json({ ...(await response.json()), ...override })
        : response;
    },
  } as never);
}

it('links an exact visible reference outside the edit options and preserves reverse relations', async () => {
  const out = await profile(h.owner, 'Visit', visit);
  expect(out?.record.client).toBe(client);
  expect(out?.references.Client).toHaveLength(500);
  expect(
    out?.references.Client.some((row: RecordRow) => row.id === client),
  ).toBe(false);
  expect(out?.referenceLinks).toEqual({
    client: { href: `/m/Client/${client}`, label: 'Ada' },
  });
  expect(JSON.stringify(out)).not.toContain('Only on client detail');
  const target = await profile(h.owner, 'Client', client);
  expect(target?.record.name).toBe('Ada');
  expect(target?.related).toMatchObject([
    { key: 'Visit.client', records: [{ id: visit }] },
  ]);
});

it.each([
  'missing',
  '.',
  '..',
  'new',
  'malformed/id',
  null,
])('keeps an unresolved reference (%s) as the original page value', async (value) => {
  const out = await profile(h.owner, 'Visit', visit, { client: value });
  expect(out?.record.client).toBe(value);
  expect(out?.referenceLinks).toEqual({});
});

it('uses the staff member’s grants and rejects a caller from the wrong tenant', async () => {
  async function allowRead(model: string) {
    const response = await grant(
      request(
        '/api/shell/access',
        h.owner,
        { model, action: 'read', allowed: true },
        'PUT',
      ) as never,
    );
    expect(response.status).toBe(200);
  }
  await allowRead('Visit');
  const denied = await profile(h.member, 'Visit', visit);
  expect(denied?.record.client).toBe(client);
  expect(denied?.referenceLinks).toEqual({});
  expect(JSON.stringify(denied)).not.toContain('Ada');
  await allowRead('Client');
  const allowed = await profile(h.member, 'Visit', visit);
  expect(allowed?.referenceLinks).toEqual({
    client: { href: `/m/Client/${client}`, label: 'Ada' },
  });
  await expect(
    profile({ ...h.owner, tenantId: 'wrong-tenant' }, 'Visit', visit),
  ).rejects.toMatchObject({ status: 403 });
});

it('loads exact transaction items in the record view under the same staff grants', async () => {
  const host = await getHost();
  const actor = () => hostOwner(host, h.owner.id);
  const price = {
    type: 'money',
    money: { currency: 'CAD', scale: 2 },
  } as const;
  const commands: Command[] = [
    {
      type: 'defineModel',
      name: 'Purchase',
      fields: {
        supplier: { type: 'text' },
        business: { type: 'text' },
        day: { type: 'date' },
        code: { type: 'text' },
        payable: price,
      },
    },
    {
      type: 'defineModel',
      name: 'Entry',
      fields: {
        purchase: { type: 'reference', ref: 'Purchase' },
        description: { type: 'text' },
        units: { type: 'integer' },
        price,
      },
    },
    {
      type: 'defineTransaction',
      definition: {
        kind: 'purchase-order',
        model: 'Purchase',
        header: {
          counterparty: 'supplier',
          organization: 'business',
          date: 'day',
          reference: 'code',
          total: 'payable',
        },
        lines: {
          model: 'Entry',
          parentField: 'purchase',
          subject: 'description',
          quantity: 'units',
          unitPrice: 'price',
        },
      },
    },
  ];
  for (const command of commands)
    await host.execute(actor(), command, { author: h.owner.id });
  const purchase = await seed('Purchase', {
    supplier: 'North Co-op',
    business: 'South Farm',
    day: '2026-12-14',
    code: 'PO-14',
    payable: 500,
  });
  const item = await seed('Entry', {
    purchase,
    description: 'Feed',
    units: 2,
    price: 250,
  });
  const context = '/m/Purchase?sort=day:desc&page=2';
  const ownerData = await profile(
    h.owner,
    'Purchase',
    purchase,
    undefined,
    context,
  );
  expect(ownerData?.returnTo).toBe(context);
  expect(ownerData?.related).toEqual([]);
  expect(ownerData?.transaction).toMatchObject({
    kind: 'purchase-order',
    printable: true,
    lineRelationKey: 'Entry.purchase',
    lines: [{ id: item, subject: 'Feed', amount: { amountMinor: '500' } }],
  });
  const unsafe = await profile(
    h.owner,
    'Purchase',
    purchase,
    undefined,
    '//example.org',
  );
  expect(unsafe?.returnTo).toBe('/m/Purchase');

  const allowRead = async (model: string) => {
    const response = await grant(
      request(
        '/api/shell/access',
        h.owner,
        { model, action: 'read', allowed: true },
        'PUT',
      ) as never,
    );
    expect(response.status).toBe(200);
  };
  await allowRead('Purchase');
  expect((await staffDescription(h.member)).transactions).toBeUndefined();
  const deniedLines = await profile(h.member, 'Purchase', purchase);
  expect(deniedLines?.transaction).toMatchObject({
    issues: ['lines-unavailable'],
    lines: [],
    printable: false,
  });
  expect(JSON.stringify(deniedLines)).not.toContain('Entry.purchase');

  await allowRead('Entry');
  expect((await staffDescription(h.member)).transactions).toHaveLength(1);
  const authorized = await profile(h.member, 'Purchase', purchase);
  expect(authorized?.transaction).toEqual(ownerData?.transaction);
});
