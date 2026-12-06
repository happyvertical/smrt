import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ReportTimeoutError } from '../../engine/errors.ts';
import { AppHost } from '../../engine/host.ts';
import { GET as recordGet } from '../../routes/api/shell/records/[model]/[id]/+server.ts';
import { GET as reportGet } from '../../routes/api/shell/reports/[name]/+server.ts';
import { load as recordLoad } from '../../routes/m/[model]/[id]/+page.server.ts';
import { load as reportLoad } from '../../routes/reports/[name]/+page.server.ts';
import { REPORT_FAILURE_HEADER } from '../ui/report-failure.ts';
import { callTool } from './policy.ts';
import { applyWaiting, openShell, type ShellHarness } from './test-support.ts';

let h: ShellHarness;
const reportDef = {
  label: '{Informe}',
  spec: {
    version: 1,
    title: '{title}',
    source: 'Sale',
    measures: [{ fn: 'count', as: 'total' }],
  },
};
beforeAll(async () => {
  h = await openShell();
  await callTool(h.owner, 'app_definemodel', {
    name: 'Sale',
    fields: { amount: { type: 'money' } },
  });
  await callTool(h.owner, 'app_definereport', {
    name: 'sales',
    definition: reportDef,
  });
  await applyWaiting(h.owner);
});
afterAll(async () => h?.close());

function event(path: string, params: Record<string, string>, who = h.owner) {
  const url = new URL(path, 'https://app.test');
  return {
    url,
    params,
    request: new Request(url),
    locals: { user: { id: who.id }, tenantId: who.tenantId },
    cookies: { get: () => undefined },
    depends: vi.fn(),
    parent: async () => ({
      description: {
        mode: 'live',
        models: { Sale: { fields: { amount: { type: 'money' } } } },
        reports: { sales: reportDef },
      },
    }),
  };
}

it('localizes a malformed ID after access and model checks, with the exact REST 400 diagnostic', async () => {
  const params = { model: 'Sale', id: 'bad{id}' };
  const api = await recordGet(
    event('/api/shell/records/Sale/bad%7Bid%7D', params) as never,
  );
  expect(api.status).toBe(400);
  expect(await api.json()).toEqual({ error: 'invalid id' });
  const fetch = vi.fn(async () =>
    recordGet(event('/api/shell/records/Sale/bad%7Bid%7D', params) as never),
  );
  await expect(
    recordLoad({
      ...event('/m/Sale/bad%7Bid%7D?lang=es', params),
      fetch,
    } as never),
  ).rejects.toMatchObject({
    status: 400,
    body: { message: 'El ID del registro no es válido.' },
  });
  await expect(
    recordLoad({
      ...event('/m/Sale/bad%7Bid%7D?lang=es', params, h.stranger),
      fetch,
    } as never),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    recordLoad({
      ...event('/m/Missing/bad%7Bid%7D?lang=es', {
        ...params,
        model: 'Missing',
      }),
      fetch,
    } as never),
  ).rejects.toMatchObject({ status: 303, location: '/' });
});

it('carries the saved report timeout from the owning GET while retaining its 409 and diagnostic', async () => {
  const run = vi
    .spyOn(AppHost.prototype, 'runReport')
    .mockRejectedValue(new ReportTimeoutError());
  const path = '/api/shell/reports/sales';
  const params = { name: 'sales' };
  try {
    const api = await reportGet(event(path, params) as never);
    expect(api.status).toBe(409);
    expect(api.headers.get(REPORT_FAILURE_HEADER)).toBe('timeout');
    const body = {
      error: 'This report took too long. Try a smaller period or fewer groups.',
    };
    expect(await api.json()).toEqual(body);
    const native = event('/reports/sales?lang=es', params);
    const stock = () => reportGet(event(path, params) as never);
    expect(
      await reportLoad({ ...native, fetch: stock } as never),
    ).toMatchObject({
      name: 'sales',
      problem: body.error,
      problemReason: 'timeout',
    });
    for (const message of [body.error, 'app_shell.report.failure.timeout']) {
      const rawFetch = async () =>
        Response.json({ error: message }, { status: 409 });
      expect(
        await reportLoad({ ...native, fetch: rawFetch } as never),
      ).toMatchObject({
        problem: message,
        problemReason: undefined,
      });
    }
    const denied = await reportGet(event(path, params, h.stranger) as never);
    expect(denied.status).toBe(403);
    expect(denied.headers.get(REPORT_FAILURE_HEADER)).toBeNull();
  } finally {
    run.mockRestore();
  }
});
