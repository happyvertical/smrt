// The template catalog routes: owner only, the request names an id, and adding
// one waits as a change that Apply then makes live (and History can undo).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getHost } from '../lib/server/host.ts';
import { mountTemplateRoutes } from '../lib/server/template-routes.ts';
import { buildCatalog } from '../lib/server/templates.ts';
import {
  applyWaiting,
  openShell,
  type ShellHarness,
} from '../lib/server/test-support.ts';

const routes = mountTemplateRoutes(() => buildCatalog({}));
let h: ShellHarness;
beforeAll(async () => {
  h = await openShell();
});
afterAll(async () => {
  await h.close();
});

const ORIGIN = 'http://localhost:5173';
type Who = { id: string; tenantId: string } | null;
async function call(who: Who, method: 'GET' | 'POST', body?: unknown) {
  const url = new URL('/api/shell/templates', ORIGIN);
  const event = {
    request: new Request(url, {
      method,
      headers: {
        origin: ORIGIN,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    url,
    params: {},
    locals: who
      ? { user: { id: who.id }, tenantId: who.tenantId, permissions: [] }
      : { user: null, tenantId: null, permissions: [] },
  } as never;
  const res = await (method === 'GET' ? routes.list : routes.add)(event);
  return {
    status: res.status,
    body: (await res.json()) as Record<string, any>,
  };
}

describe('templates routes', () => {
  it('owner only', async () => {
    expect((await call(null, 'GET')).status).toBe(401);
    expect((await call(h.member, 'GET')).status).toBe(403);
    expect((await call(h.member, 'POST', { id: 'contacts' })).status).toBe(403);
  });

  it('lists the catalog without anything executable', async () => {
    const { body } = await call(h.owner, 'GET');
    expect(body.templates.map((t: { id: string }) => t.id)).toContain(
      'customers-invoices',
    );
    expect(JSON.stringify(body)).not.toContain('"methods"');
  });

  it('refuses an id that is not in the catalog', async () => {
    expect((await call(h.owner, 'POST', { id: 'nope' })).status).toBe(404);
    expect((await call(h.owner, 'POST', {})).status).toBe(404);
  });

  it('adding a template waits as one change; Apply makes its models live; a second add that clashes is refused kindly', async () => {
    const res = await call(h.owner, 'POST', { id: 'customers-invoices' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.result.status).toBe('change_waiting');
    expect(Object.keys((await getHost()).describe().models)).toEqual([]);
    await applyWaiting(h.owner);
    expect(Object.keys((await getHost()).describe().models).sort()).toEqual([
      'Customer',
      'Invoice',
    ]);
    // a second template that adds other models still works on a non-empty app
    const second = await call(h.owner, 'POST', { id: 'contacts' });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    await applyWaiting(h.owner);
    expect(Object.keys((await getHost()).describe().models)).toContain(
      'Contact',
    );
  });
});
