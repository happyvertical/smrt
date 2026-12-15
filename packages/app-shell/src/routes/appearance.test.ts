// The owner's look: owner only, validated, saved, and the saved choice wins
// over the product's default theme on the next read.
import type { McpAppPrincipal } from '@happyvertical/smrt-app-mcp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ASSISTANT_CUSTOMIZE_PERMISSION } from '../lib/server/agent-cli/settings.ts';
import { mountAppearanceRoutes } from '../lib/server/appearance.ts';
import { assistantTools } from '../lib/server/assistant/index.ts';
import { ASSISTANT_SCOPE } from '../lib/server/assistant/scope.ts';
import { createShellMcpServer } from '../lib/server/mcp-server.ts';
import { openShell, type ShellHarness } from '../lib/server/test-support.ts';

const routes = mountAppearanceRoutes({ SMRT_APP_SHELL_THEME: 'material' });
let h: ShellHarness;
beforeAll(async () => {
  h = await openShell();
});
afterAll(async () => {
  await h.close();
});

const ORIGIN = 'http://localhost:5173';
type Who = { id: string; tenantId: string } | null;
const mcpHuman = ({ id, tenantId }: NonNullable<Who>) => ({
  id,
  tenantId,
  kind: 'human',
});

async function call(
  who: Who,
  method: 'GET' | 'PUT',
  body?: unknown,
  origin = ORIGIN,
) {
  const url = new URL('/api/shell/appearance', ORIGIN);
  const event = {
    request: new Request(url, {
      method,
      headers: {
        origin,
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
  const res = await (method === 'GET' ? routes.state : routes.save)(event);
  return {
    status: res.status,
    body: (await res.json()) as Record<string, any>,
  };
}

describe('appearance', () => {
  it('owner only', async () => {
    expect((await call(null, 'GET')).status).toBe(401);
    expect((await call(h.member, 'GET')).status).toBe(403);
    expect((await call(null, 'PUT', { theme: 'glass' })).status).toBe(401);
    expect((await call(h.member, 'PUT', { theme: 'glass' })).status).toBe(403);
  });

  it('starts on the product default theme and the computer’s scheme', async () => {
    expect((await call(h.owner, 'GET')).body).toEqual({
      preset: 'material',
      colorScheme: 'system',
      density: 'comfortable',
      palette: null,
      saved: false,
    });
  });

  it('refuses anything that is not a preset or scheme name', async () => {
    expect((await call(h.owner, 'PUT', { theme: 'neon' })).status).toBe(400);
    expect((await call(h.owner, 'PUT', { colorScheme: 'sepia' })).status).toBe(
      400,
    );
    expect((await call(h.owner, 'PUT', { palette: 'a b;' })).status).toBe(400);
    expect((await call(h.owner, 'PUT', {})).status).toBe(400);
    expect((await call(h.owner, 'GET')).body.saved).toBe(false);
  });

  it('a saved look wins over the product default, one part at a time', async () => {
    expect((await call(h.owner, 'PUT', { theme: 'glass' })).body).toEqual({
      preset: 'glass',
      colorScheme: 'system',
      density: 'comfortable',
      palette: null,
      saved: true,
    });
    expect((await call(h.owner, 'PUT', { colorScheme: 'dark' })).body).toEqual({
      preset: 'glass',
      colorScheme: 'dark',
      density: 'comfortable',
      palette: null,
      saved: true,
    });
    expect((await call(h.owner, 'GET')).body.preset).toBe('glass');
  });

  it('saves a palette pick alongside the look', async () => {
    const res = await call(h.owner, 'PUT', { palette: 'teal' });
    expect(res.body).toMatchObject({
      preset: 'glass',
      colorScheme: 'dark',
      density: 'comfortable',
      palette: 'teal',
      saved: true,
    });
    expect((await call(h.owner, 'GET')).body.palette).toBe('teal');
  });

  it('a null palette clears the pick (back to the product default colour)', async () => {
    await call(h.owner, 'PUT', { palette: 'teal' });
    const res = await call(h.owner, 'PUT', { palette: null });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ palette: null, saved: true });
    expect((await call(h.owner, 'GET')).body.palette).toBeNull();
  });

  it('shares a partial, validated density update with MCP', async () => {
    const owner = mcpHuman(h.owner);
    const server = createShellMcpServer();
    const read = () =>
      server.callTool({
        principal: owner,
        name: 'app_getappearance',
        arguments: {},
      });
    const write = (args: Record<string, unknown>) =>
      server.callTool({
        principal: owner,
        name: 'app_setappearance',
        arguments: args,
      });

    const saved = await call(h.owner, 'PUT', {
      theme: 'native',
      colorScheme: 'dark',
      palette: 'rose',
      density: 'compact',
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      density: 'compact',
      densitySaved: true,
    });
    expect((await read()).structuredContent).toEqual(saved.body);

    for (const density of [null, true, '', 'touch', 'enormous']) {
      expect(
        (await call(h.owner, 'PUT', { theme: 'glass', density })).status,
      ).toBe(400);
      expect((await write({ palette: null, density })).isError).toBe(true);
    }
    expect((await call(h.owner, 'GET')).body).toEqual(saved.body);
    const updated = await write({ density: 'comfortable' });
    expect(updated.structuredContent).toEqual({
      ...saved.body,
      density: 'comfortable',
    });
    expect((await call(h.owner, 'GET')).body).toEqual(
      updated.structuredContent,
    );
    expect((await write({ density: 'comfortable' })).structuredContent).toEqual(
      updated.structuredContent,
    );
  });

  it('denies appearance tools outside an authorized owner MCP call', async () => {
    const owner = mcpHuman(h.owner);
    const approvedBearer = {
      ...owner,
      identity: { issuer: 'local-token', subject: owner.id },
      scopes: [ASSISTANT_CUSTOMIZE_PERMISSION],
    };
    const server = createShellMcpServer();
    const denied: [typeof server, McpAppPrincipal | null, 401 | 403][] = [
      [server, null, 401],
      [server, mcpHuman(h.member), 403],
      [
        server,
        { ...owner, tenantId: '00000000-0000-4000-8000-000000000125' },
        403,
      ],
      [server, { ...owner, kind: 'agent' }, 403],
      [server, { ...approvedBearer, scopes: ['assistant.use'] }, 403],
      [createShellMcpServer(() => ASSISTANT_SCOPE), owner, 403],
      [createShellMcpServer(undefined, { tools: 'none' }), owner, 403],
    ];
    const toolNames = ['app_getappearance', 'app_setappearance'];
    for (const [mcp, principal, status] of denied) {
      const exposed = (await mcp.listTools({ principal })).map(
        (tool) => tool.name,
      );
      for (const name of toolNames) {
        expect(exposed).not.toContain(name);
        await expect(
          mcp.callTool({ principal, name, arguments: { density: 'compact' } }),
        ).rejects.toMatchObject({ status });
      }
    }
    const assistantNames = (await assistantTools(h.owner)).map(
      (tool) => tool.name,
    );
    for (const name of toolNames) expect(assistantNames).not.toContain(name);
    expect(
      (await server.listTools({ principal: approvedBearer })).map(
        (tool) => tool.name,
      ),
    ).toEqual(expect.arrayContaining(toolNames));
    const before = (await call(h.owner, 'GET')).body;
    expect((await call(h.member, 'PUT', { density: 'compact' })).status).toBe(
      403,
    );
    expect(
      (await call(h.owner, 'PUT', { density: 'compact' }, 'https://other.test'))
        .status,
    ).toBe(403);
    expect((await call(h.owner, 'GET')).body).toEqual(before);
  });
});
