import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { Command } from '../../engine/index.ts';
import { POST as create } from '../../routes/api/shell/sales/+server.ts';
import { POST as post } from '../../routes/api/shell/sales/[id]/post/+server.ts';
import { hostOwner } from '../../test/engine-principal.ts';
import { getHost } from './host.ts';
import type { Principal } from './owner.ts';
import { callTool, toolsFor } from './policy.ts';
import { openShell } from './test-support.ts';

function event(
  who: Principal | null,
  id: string,
  body?: unknown,
  origin?: string,
) {
  const url = new URL(
    body
      ? 'http://localhost/api/shell/sales'
      : `http://localhost/api/shell/sales/${id}/post`,
  );
  return {
    url,
    params: { id },
    request: new Request(url, {
      method: 'POST',
      headers: {
        origin: origin ?? url.origin,
        'content-type': 'application/json',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    locals: who ? { user: { id: who.id }, tenantId: who.tenantId } : {},
  } as never;
}

it('serves a local sale through the owner routes and MCP with one shared retry identity', async () => {
  const shell = await openShell();
  try {
    const host = await getHost();
    const owner = () => hostOwner(host, shell.owner.id);
    const money = {
      type: 'money',
      money: { currency: 'USD', scale: 2 },
    } as const;
    const id = randomUUID();
    expect((await post(event(null, id))).status).toBe(401);
    expect((await post(event(shell.member, id))).status).toBe(403);
    expect(
      (await post(event(shell.owner, id, undefined, 'https://elsewhere.test')))
        .status,
    ).toBe(403);
    expect(
      (await toolsFor(shell.owner)).some(({ name }) => name === 'app_postsale'),
    ).toBe(false);
    const commands: Command[] = [
      {
        type: 'defineModel',
        name: 'Product',
        fields: { stock: { type: 'integer' } },
      },
      {
        type: 'defineModel',
        name: 'Sale',
        fields: { total: money, requestHash: { type: 'text' } },
      },
      {
        type: 'defineModel',
        name: 'Item',
        fields: {
          sale: { type: 'reference', ref: 'Sale', required: true },
          product: { type: 'reference', ref: 'Product', required: true },
          quantity: { type: 'integer' },
          price: money,
        },
      },
      {
        type: 'defineSalePosting',
        definition: {
          sale: { model: 'Sale', gross: 'total', request: 'requestHash' },
          line: {
            model: 'Item',
            sale: 'sale',
            product: 'product',
            quantity: 'quantity',
            unitPrice: 'price',
          },
          stock: { model: 'Product', onHand: 'stock' },
        },
      },
    ];
    for (const command of commands) {
      await host.execute(owner(), command, { author: shell.owner.id });
    }
    expect((await toolsFor(shell.owner)).map(({ name }) => name)).toContain(
      'app_postsale',
    );
    const first = String(
      (await host.create(owner(), 'Product', { stock: 10 })).id,
    );
    const second = String(
      (await host.create(owner(), 'Product', { stock: 6 })).id,
    );
    const body = {
      id,
      data: {},
      lines: [
        { product: first, quantity: 2, unitPrice: 500 },
        { product: second, quantity: 1, unitPrice: 800 },
      ],
    };
    expect((await create(event(shell.member, id, body))).status).toBe(403);
    expect(
      (await create(event(shell.owner, id, { ...body, lines: [] }))).status,
    ).toBe(400);
    host.setFrozen(true);
    for (const blocked of [
      await create(event(shell.owner, id, body)),
      await post(event(shell.owner, id)),
    ]) {
      expect(blocked.status).toBe(409);
      expect(await blocked.json()).toMatchObject({
        code: 'changes_waiting',
        error: 'Apply or discard waiting changes before posting a sale.',
      });
    }
    expect(await host.list(owner(), 'Sale')).toHaveLength(0);
    expect(await host.list(owner(), 'Item')).toHaveLength(0);
    expect(await host.get(owner(), 'Product', first)).toMatchObject({
      stock: 10,
    });
    host.setFrozen(false);

    const posted = await create(event(shell.owner, id, body));
    expect(posted.status).toBe(200);
    expect(await posted.json()).toEqual({
      id,
      gross: 1800,
      alreadyPosted: false,
    });
    const retry = await post(event(shell.owner, id));
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({
      id,
      gross: 1800,
      alreadyPosted: true,
    });
    expect(
      await callTool(shell.owner, 'app_createpostedsale', body),
    ).toMatchObject({
      structuredContent: { id, gross: 1800, alreadyPosted: true },
    });
    expect(await host.get(owner(), 'Product', first)).toMatchObject({
      stock: 8,
    });
    expect(await host.get(owner(), 'Product', second)).toMatchObject({
      stock: 5,
    });
  } finally {
    await shell.close();
  }
});
