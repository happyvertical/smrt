import { afterAll, beforeAll, expect, it } from 'vitest';
import { App } from '../lib/objects/App.ts';
import { getHost } from '../lib/server/host.ts';
import { createShellMcpServer } from '../lib/server/mcp-server.ts';
import { runAs } from '../lib/server/owner.ts';
import {
  applyWaiting,
  openShell,
  type ShellHarness,
} from '../lib/server/test-support.ts';
import { hostOwner } from '../test/engine-principal.ts';
import * as recordsRoute from './api/shell/records/[model]/+server.ts';
import { load as loadModelPage } from './m/[model]/+page.server.ts';

const model = 'ChoiceSearch';
const choices = ['   ', 'x'.repeat(401), 'Other', '\n', '\r'];
const origin = 'http://localhost:5173';
let h: ShellHarness;

beforeAll(async () => {
  h = await openShell();
  await runAs(h.owner, async () => {
    await App.defineModel(model, {
      name: { type: 'text' },
      category: { type: 'choice', choices },
    });
  });
  await applyWaiting(h.owner);
  await runAs(h.owner, async () => {
    const host = await getHost();
    for (const category of choices) {
      await host.create(hostOwner(host), model, { name: 'Item', category });
    }
  });
});

afterAll(async () => h?.close());

function event(path: string, params: URLSearchParams) {
  const url = new URL(`${path}?${params}`, origin);
  return {
    request: new Request(url),
    params: { model },
    url,
    locals: {
      user: { id: h.owner.id },
      tenantId: h.owner.tenantId,
      permissions: [],
    },
  };
}

it('searches declared choices exactly and retains the limit on free text across UI, REST and MCP', async () => {
  await runAs(h.owner, async () => {
    const host = await getHost();
    const owner = hostOwner(host);
    const server = createShellMcpServer();
    const principal = { ...h.owner, kind: 'human', scopes: [] };
    const invoke = (field: string, query: string) =>
      server.callTool({
        name: 'choicesearch_search',
        arguments: { field, query },
        principal,
      } as never);
    const load = (field: string, query: string) =>
      loadModelPage({
        ...event(
          `/m/${model}`,
          new URLSearchParams({ searchField: field, q: query }),
        ),
        parent: async () => ({
          description: { ...host.describe(), mode: 'live' },
          i18n: { locale: 'en' },
        }),
        depends: () => {},
        fetch: async (path: string) => {
          const url = new URL(path, origin);
          return recordsRoute.GET(
            event(url.pathname, url.searchParams) as never,
          );
        },
      } as never);
    const rest = (field: string, query: string) =>
      recordsRoute.GET(
        event(
          `/api/shell/records/${model}`,
          new URLSearchParams({ search: '1', searchField: field, q: query }),
        ) as never,
      );
    for (const category of choices) {
      const page = await load('category', category);
      expect(page).toMatchObject({
        rows: [{ category }],
        search: { total: 1, page: 1 },
        searchForm: { field: 'category', query: category },
        searchError: null,
      });
      const response = await rest('category', category);
      expect(response.status).toBe(200);
      const result = await response.json();
      expect(result).toMatchObject({ total: 1, page: 1, rows: [{ category }] });
      expect((await invoke('category', category)).structuredContent).toEqual(
        result,
      );
      expect(
        await host.searchRecords(owner, model, {
          field: 'category',
          query: category,
          page: 1,
        }),
      ).toEqual(result);
    }
    for (const [field, query] of [
      ['name', 'x'.repeat(401)],
      ['category', ' '.repeat(4)],
      ['category', 'x'.repeat(402)],
    ]) {
      expect(await load(field, query)).toMatchObject({
        rows: [],
        searchError: 'invalid',
      });
      expect((await rest(field, query)).status).toBe(400);
      expect(await invoke(field, query)).toMatchObject({ isError: true });
      await expect(
        host.searchRecords(owner, model, { field, query, page: 1 }),
      ).rejects.toThrow();
    }
    for (const [field, query] of [
      ['category', ''],
      ['name', '   '],
    ]) {
      expect((await rest(field, query)).status).toBe(400);
      expect(await invoke(field, query)).toMatchObject({ isError: true });
    }
  });
});
