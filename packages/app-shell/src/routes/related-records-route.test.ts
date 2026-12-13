// Related records: the records route filtered by a link field.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../lib/objects/App.ts';
import { getHost } from '../lib/server/host.ts';
import { createShellMcpServer } from '../lib/server/mcp-server.ts';
import { runAs } from '../lib/server/owner.ts';
import { callTool, toolsFor } from '../lib/server/policy.ts';
import { LIVE_SCOPE } from '../lib/server/target.ts';
import {
  applyWaiting,
  openShell,
  type ShellHarness,
} from '../lib/server/test-support.ts';
import { FILTER_SCAN_LIMIT } from '../lib/ui/related.ts';
import { hostOwner } from '../test/engine-principal.ts';
import * as recordsRoute from './api/shell/records/[model]/+server.ts';
import { load as loadModelPage } from './m/[model]/+page.server.ts';

let h: ShellHarness;
beforeAll(async () => {
  h = await openShell();
  await runAs(h.owner, async () => {
    await App.defineModel('Client', { name: { type: 'text' } });
    await App.defineModel('Dispatch', {
      title: { type: 'text' },
      number: { type: 'integer' },
      client: { type: 'reference', ref: 'Client' },
    });
    await App.defineModel('Visit', {
      client: { type: 'reference', ref: 'Client' },
    });
    await App.defineModel('Walk', {
      day: { type: 'date' },
      client: { type: 'reference', ref: 'Client' },
    });
  });
  await applyWaiting(h.owner);
});
afterAll(async () => {
  await h.close();
});

const ORIGIN = 'http://localhost:5173';
function event(
  who: unknown,
  model: string,
  query = '',
  method = 'GET',
  body?: unknown,
) {
  const url = new URL(`/api/shell/records/${model}${query}`, ORIGIN);
  return {
    request: new Request(url, {
      method,
      headers: {
        origin: ORIGIN,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }),
    url,
    params: { model },
    locals: who
      ? {
          user: { id: (who as { id: string }).id },
          tenantId: (who as { tenantId: string }).tenantId,
          permissions: [],
        }
      : { user: null, tenantId: null, permissions: [] },
  } as never;
}

describe('records filtered by a link field', () => {
  it('returns the matching rows, the full count and a bounded page', async () => {
    const make = async (model: string, data: object) =>
      (
        await (
          await recordsRoute.POST(event(h.owner, model, '', 'POST', data))
        ).json()
      ).id as string;
    const ada = await make('Client', { name: 'Ada' });
    const bob = await make('Client', { name: 'Bob' });
    for (const day of ['2026-02-01', '2026-04-01', '2026-03-01']) {
      await make('Walk', { day, client: ada });
    }
    await make('Walk', { day: '2026-05-01', client: bob });

    const res = await recordsRoute.GET(
      event(h.owner, 'Walk', `?field=client&equals=${ada}&limit=2`),
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.total).toBe(3);
    expect(body.records).toHaveLength(2);
    expect(body.truncated).toBe(false);
    for (const r of body.records) expect(r.client).toBe(ada);
    // The newest by the model's date, not the first imported: the page the
    // limit keeps is the latest two.
    expect(
      body.records.map((r: { day: string }) => r.day.slice(0, 10)),
    ).toEqual(['2026-04-01', '2026-03-01']);

    const none = await (
      await recordsRoute.GET(
        event(h.owner, 'Walk', '?field=client&equals=missing'),
      )
    ).json();
    expect(none).toMatchObject({ total: 0, records: [] });
  });

  it('keeps the owner check and rejects unsafe values', async () => {
    expect(
      (await recordsRoute.GET(event(null, 'Walk', '?field=client&equals=a')))
        .status,
    ).toBe(401);
    expect(
      (
        await recordsRoute.GET(
          event(h.member, 'Walk', '?field=client&equals=a'),
        )
      ).status,
    ).toBe(403);
    expect(
      (await recordsRoute.GET(event(h.owner, 'Walk', '?field=client'))).status,
    ).toBe(400);
    expect(
      (await recordsRoute.GET(event(h.owner, 'Walk', '?field=a%20b&equals=x')))
        .status,
    ).toBe(400);
  });

  it('flags a lower bound when the model has more rows than the scan reads', async () => {
    const post = async (model: string, data: object) =>
      (
        await (
          await recordsRoute.POST(event(h.owner, model, '', 'POST', data))
        ).json()
      ).id as string;
    const old = await post('Client', { name: 'Old' });
    const busy = await post('Client', { name: 'Busy' });
    await post('Visit', { client: old });
    // Exactly the scan limit of rows: nothing is hidden yet.
    for (let i = 0; i < FILTER_SCAN_LIMIT - 1; i++)
      await post('Visit', { client: busy });
    const full = await (
      await recordsRoute.GET(
        event(h.owner, 'Visit', `?field=client&equals=${old}`),
      )
    ).json();
    expect(full).toMatchObject({ total: 1, truncated: false });

    // One more row pushes the oldest out of the scan: the count is a lower bound.
    await post('Visit', { client: busy });
    const over = await (
      await recordsRoute.GET(
        event(h.owner, 'Visit', `?field=client&equals=${old}`),
      )
    ).json();
    expect(over.truncated).toBe(true);
    expect(over.total).toBe(0);
    const hot = await (
      await recordsRoute.GET(
        event(h.owner, 'Visit', `?field=client&equals=${busy}&limit=5`),
      )
    ).json();
    expect(hot).toMatchObject({ total: FILTER_SCAN_LIMIT, truncated: true });
    expect(hot.records).toHaveLength(5);
  }, 120_000);
});

it('loads a URL-backed search in the real shell, without the capped browse fetch', async () => {
  await runAs(h.owner, async () => {
    const host = await getHost();
    const owner = hostOwner(host);
    const ada = await host.create(owner, 'Client', { name: 'Ada' });
    const bodhi = await host.create(owner, 'Client', { name: 'Bodhi' });
    for (let number = 1; number <= 26; number++)
      await host.create(owner, 'Dispatch', {
        title: 'Work %_job',
        number,
        client: ada.id,
      });
    await host.create(owner, 'Dispatch', {
      title: 'Work %_job',
      number: 100,
      client: bodhi.id,
    });

    const params = new URLSearchParams({
      where: `client:${ada.id}`,
      searchField: 'title',
      q: '%_JOB',
      sort: 'number:desc',
      page: '2',
    });
    const load = (query: URLSearchParams) => {
      const url = new URL(`/m/Dispatch?${query}`, ORIGIN);
      return loadModelPage({
        request: new Request(url),
        params: { model: 'Dispatch' },
        url,
        locals: {
          user: { id: h.owner.id },
          tenantId: h.owner.tenantId,
          permissions: [],
        },
        parent: async () => ({
          description: { ...host.describe(), mode: 'live' },
          i18n: { locale: 'en' },
        }),
        depends: () => {},
        fetch: () => {
          throw new Error('search used the capped records route');
        },
      } as never);
    };
    const page = await load(params);
    expect(page).toMatchObject({
      rows: [{ title: 'Work %_job', number: 1, client: ada.id }],
      search: {
        total: 26,
        page: 2,
        sort: { field: 'number', direction: 'desc' },
      },
      filter: { field: 'client', id: ada.id },
      searchError: null,
    });
    const restParams = new URLSearchParams(params);
    restParams.set('search', '1');
    const rest = () =>
      recordsRoute.GET(event(h.owner, 'Dispatch', `?${restParams}`));
    const server = createShellMcpServer();
    const principal = { ...h.owner, kind: 'human', scopes: [] };
    const invokeSearch = (args: Record<string, unknown>) =>
      server.callTool({
        name: 'dispatch_search',
        arguments: args,
        principal,
      } as never);
    const mcpArgs = {
      query: '%_JOB',
      field: 'title',
      page: 2,
      sort: { field: 'number', direction: 'desc' },
      where: { field: 'client', id: ada.id },
    };
    expect(
      (await server.listTools({ principal } as never)).find(
        (tool) => tool.name === 'dispatch_search',
      ),
    ).toMatchObject({ annotations: { readOnlyHint: true } });
    const secondPage = await rest();
    expect(secondPage.status).toBe(200);
    const result = await secondPage.json();
    expect(result).toEqual({
      rows: (page as { rows: unknown }).rows,
      references: (page as { references: unknown }).references,
      total: 26,
      page: 2,
    });
    expect((await invokeSearch(mcpArgs)).structuredContent).toEqual(result);
    expect(
      (await callTool(h.owner, 'dispatch_search', mcpArgs)).structuredContent,
    ).toEqual(result);
    const defaults = await recordsRoute.GET(
      event(h.owner, 'Dispatch', '?search=1&q=job'),
    );
    expect(defaults.status).toBe(200);
    const firstPage = await defaults.json();
    expect(firstPage).toMatchObject({ page: 1, total: 27 });
    expect(firstPage.rows).toHaveLength(25);
    expect((await invokeSearch({ query: 'job' })).structuredContent).toEqual(
      firstPage,
    );

    for (const invalid of [
      '?search=0&q=job',
      '?search=1&search=1&q=job',
      '?search=1&q=job&q=duplicate',
      '?search=1&q=job&limit=2',
      '?search=1&q=job&locale=en--US',
      '?search=1&q=job&sort=title:bad',
      '?search=1&q=job&where=title:wrong',
      '?search=1&q=job&page=0',
    ]) {
      const refused = await recordsRoute.GET(
        event(h.owner, 'Dispatch', invalid),
      );
      expect(refused.status).toBe(400);
      expect(await refused.json()).toEqual({ error: 'Invalid record search.' });
    }
    for (const invalid of [
      { query: 'job', limit: 2 },
      { query: 'job', page: '2' },
      { query: 'job', sort: { field: 'title', direction: 'desc', extra: 1 } },
      { query: 'job', where: { field: 'title', id: 'wrong' } },
    ]) {
      expect(await invokeSearch(invalid)).toMatchObject({
        isError: true,
        structuredContent: { error: 'Invalid record search.' },
      });
    }
    const failed = vi
      .spyOn(host, 'searchRecords')
      .mockRejectedValue(new Error('fixture driver diagnostics'));
    try {
      const response = await rest();
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: 'Could not complete the record search.',
      });
      expect(await invokeSearch(mcpArgs)).toMatchObject({
        isError: true,
        structuredContent: { error: 'Could not complete the record search.' },
      });
    } finally {
      failed.mockRestore();
    }

    params.set('searchField', 'constructor');
    expect(await load(params)).toMatchObject({
      rows: [],
      search: null,
      searchError: 'invalid',
    });
    await host.execute(
      owner,
      {
        type: 'addMethod',
        model: 'Dispatch',
        name: 'search',
        method: { description: 'Existing custom search', code: 'return 1;' },
      },
      { author: 'test', approved: true },
    );
    const listed = await server.listTools({ principal } as never);
    expect(
      listed.find((tool) => tool.name === 'dispatch_search')?.description,
    ).toBe('Execute search action on Dispatch');
    expect(
      listed.find((tool) => tool.name === 'dispatch_search_records'),
    ).toMatchObject({ annotations: { readOnlyHint: true } });
    expect(
      (await callTool(h.owner, 'dispatch_search_records', mcpArgs))
        .structuredContent,
    ).toEqual(result);
    const cardTools = await toolsFor(h.owner, {
      ...LIVE_SCOPE,
      reviseCardId: 'fixture',
    });
    expect(cardTools.map((tool) => tool.name)).toContain(
      'dispatch_search_records',
    );
    expect(cardTools.map((tool) => tool.name)).not.toContain('dispatch_search');
  });
});
