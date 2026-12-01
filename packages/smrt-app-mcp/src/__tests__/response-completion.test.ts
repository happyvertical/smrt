import { describe, expect, it } from 'vitest';
import { createDefaultMcpAppServer } from '../defaults.js';
import type {
  McpRouteResourceAuth,
  MountMcpRouteOptions,
} from '../sveltekit.js';
import { mountMcpAppRoute, mountMcpRoute } from '../sveltekit.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const principal = {
  id: 'verified-user',
  tenantId: 'verified-tenant',
  kind: 'human',
  scopes: [],
};
function event(modern = false, headers: Record<string, string> = {}) {
  const url = new URL('https://app.test/mcp');
  return {
    url,
    locals: {
      user: { id: principal.id },
      tenantId: principal.tenantId,
      permissions: [],
      principalKind: 'human',
    },
    request: new Request(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        origin: url.origin,
        ...(modern
          ? {
              'mcp-protocol-version': '2026-07-28',
              'mcp-method': 'tools/call',
              'mcp-name': 'preference_set',
            }
          : {}),
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'preference_set',
          arguments: {},
          ...(modern
            ? {
                _meta: {
                  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
                  'io.modelcontextprotocol/clientInfo': {
                    name: 'completion-test',
                    version: '1',
                  },
                  'io.modelcontextprotocol/clientCapabilities': {},
                },
              }
            : {}),
        },
      }),
    }),
  };
}
function fixture(kind: 'app' | 'route', options: MountMcpRouteOptions = {}) {
  const started = deferred();
  const gate = deferred();
  const state = { cookie: '', calls: 0 };
  const serverOptions = {
    models: [],
    requiredScopes: [],
    smrtOptions: () => ({}),
    workflowTools: [
      {
        name: 'preference_set',
        description: 'Set a request-owned preference',
        inputSchema: { type: 'object' },
        outputSchema: { type: 'object' },
        effect: 'write' as const,
        idempotent: true,
        openWorld: false,
        execute: async () => {
          started.resolve();
          await gate.promise;
          state.cookie = 'es';
          state.calls += 1;
          return {
            content: [{ type: 'text' as const, text: '{"locale":"es"}' }],
            structuredContent: { locale: 'es' },
          };
        },
      },
    ],
  };
  const shared = {
    legacy: 'stateless' as const,
    checkOrigin: true,
    ...options,
  };
  const handler =
    kind === 'app'
      ? mountMcpAppRoute({ ...serverOptions, ...shared })
      : mountMcpRoute(createDefaultMcpAppServer(serverOptions), {
          resolvePrincipal: () => principal,
          ...shared,
        });
  return { handler, state, gate, started };
}
for (const kind of ['app', 'route'] as const)
  describe(`response completion ${kind}`, () => {
    for (const modern of [false, true]) {
      it(`finishes delayed request effects before returning when opted in (${modern ? 'modern' : 'legacy'})`, async () => {
        const { handler, state, gate, started } = fixture(kind, {
          awaitResponseCompletion: true,
        });
        let returned = false;
        const response = handler(event(modern)).then((result) => {
          returned = true;
          return result;
        });
        await started.promise;
        expect(returned).toBe(false);
        expect(state.cookie).toBe('');
        gate.resolve();
        const result = await response;
        expect(state.cookie).toBe('es');
        expect(state.calls).toBe(1);
        expect(result.status).toBe(200);
        expect(result.headers.get('mcp-session-id')).toBeNull();
        expect(await result.text()).toContain('locale');
      });
    }
    it('preserves default session streaming', async () => {
      const { handler, state, gate } = fixture(kind);
      const response = await handler(event());
      expect(state.cookie).toBe('');
      gate.resolve();
      await response.text();
      expect(state.cookie).toBe('es');
      expect(state.calls).toBe(1);
    });
    it('keeps bound bearer completion inside its principal context without opting in', async () => {
      let binding = false;
      const auth: McpRouteResourceAuth = {
        metadataUrl: 'https://app.test/metadata',
        metadataResponse: () => new Response(null),
        authenticate: async () => ({ ok: true, principal }),
      };
      const { handler, state, gate, started } = fixture(kind, {
        auth,
        bindPrincipal: async (_principal, run) => {
          binding = true;
          const result = await run();
          expect(state.cookie).toBe('es');
          binding = false;
          return result;
        },
      });
      const response = handler(event(false, { authorization: 'Bearer valid' }));
      await started.promise;
      expect(binding).toBe(true);
      gate.resolve();
      expect((await response).status).toBe(200);
      expect(binding).toBe(false);
      expect(state.calls).toBe(1);
    });
    it('keeps origin and protocol validation ahead of any tool effects', async () => {
      const { handler, state, gate } = fixture(kind, {
        awaitResponseCompletion: true,
      });
      gate.resolve();
      expect(
        (await handler(event(false, { origin: 'https://evil.test' }))).status,
      ).toBe(403);
      const malformed = await handler(
        event(true, { 'mcp-name': 'different_tool' }),
      );
      expect(malformed.status).toBeGreaterThanOrEqual(400);
      expect(state.calls).toBe(0);
    });
    it.each([
      204, 205, 304,
    ])('preserves status, headers, and a null body for %s', async (status) => {
      const auth: McpRouteResourceAuth = {
        metadataUrl: 'https://app.test/metadata',
        metadataResponse: () => new Response(null),
        authenticate: async () => ({
          ok: false,
          response: new Response(null, {
            status,
            headers: { 'x-test': 'kept' },
          }),
        }),
      };
      const { handler } = fixture(kind, {
        auth,
        awaitResponseCompletion: true,
      });
      const response = await handler(
        event(false, { authorization: 'Bearer refused' }),
      );
      expect(response.status).toBe(status);
      expect(response.headers.get('x-test')).toBe('kept');
      expect(response.body).toBeNull();
    });
  });
