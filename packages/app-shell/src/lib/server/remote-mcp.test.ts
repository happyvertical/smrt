import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import {
  createCimdAuthorizationServer,
  SessionService,
  SmrtOAuthAuthorizationService,
  SmrtOAuthAuthorizationStorage,
} from '@happyvertical/smrt-users';
import type { RequestEvent } from '@sveltejs/kit';
import { expect, it, vi } from 'vitest';
import type { Principal } from './owner.ts';
import { configureRemoteMcp, remoteMcpRoutes } from './remote-mcp.ts';
import {
  REMOTE_MCP_METADATA_PATH,
  REMOTE_MCP_SCOPE,
  type RemoteMcpEligibility,
} from './remote-mcp-contract.ts';
import { openShell, runAs, type ShellHarness } from './test-support.ts';

// The real OAuth issuer, grant rows, owner role and tool server are below.
// Only app-runtime's HTTP/RLS binding is replaced for the in-process fixture.
vi.mock('./smrt.ts', () => ({
  runtime: {
    runAsPrincipal: (
      principal: Principal,
      run: (bound: Principal) => Promise<unknown>,
    ) => runAs(principal, () => run(principal)),
  },
}));

const origin = 'https://workspace.example.test';
const resource = `${origin}/mcp/remote`;
const siblingResource = `${origin}/mcp`;
const issuer = `${origin}/oauth`;
const clientId = 'https://client.example.com/connect/oauth.json';
const redirectUri = 'https://client.example.com/oauth/callback';
const sessionClient = 'test-session-client';
const extraScope = 'other.scope';
const TOOL_INPUTS = {
  get_workspace: [],
  run_report: ['reportId'],
  start_workbook_import: ['file'],
  get_import_review: ['importId'],
  revise_import: ['importId', 'revision', 'note'],
};

function requestEvent(request: Request, locals: Partial<App.Locals> = {}) {
  return { request, url: new URL(request.url), locals } as RequestEvent;
}

function post(
  options: {
    token?: string;
    locals?: Partial<App.Locals>;
    url?: string;
    legacy?: boolean;
    method?: 'tools/list' | 'tools/call';
    name?: string;
    args?: Record<string, unknown>;
  } = {},
) {
  const method = options.method ?? 'tools/list';
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    cookie: 'sid=ambient-browser-session',
    ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    ...(options.legacy
      ? { 'mcp-protocol-version': '2025-06-18' }
      : { 'mcp-protocol-version': '2026-07-28', 'mcp-method': method }),
    ...(options.name ? { 'mcp-name': options.name } : {}),
  };
  return remoteMcpRoutes.post(
    requestEvent(
      new Request(options.url ?? resource, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method,
          params: {
            ...(options.name
              ? { name: options.name, arguments: options.args ?? {} }
              : {}),
            ...(options.legacy
              ? {}
              : {
                  _meta: {
                    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
                    'io.modelcontextprotocol/clientInfo': {
                      name: 'fixture',
                      version: '1',
                    },
                    'io.modelcontextprotocol/clientCapabilities': {},
                  },
                }),
          },
        }),
      }),
      options.locals,
    ),
  );
}

async function oauthFixture(h: ShellHarness) {
  const options = { db: h.db };
  const sessions = await SessionService.create(options);
  const ownerSession = await sessions.createSession(
    h.owner.id,
    h.owner.tenantId,
    { authMethod: 'magic-link' },
  );
  const staffSession = await sessions.createSession(
    h.member.id,
    h.member.tenantId,
    { authMethod: 'magic-link' },
  );
  const scopes = [REMOTE_MCP_SCOPE, extraScope];
  let epoch = 'generation-1';
  const authorization = await SmrtOAuthAuthorizationService.create({
    ...options,
    scopePermissions: { [REMOTE_MCP_SCOPE]: [], [extraScope]: [] },
    refuseUnheldScopes: true,
    durableConsent: {
      allowedGrants: [{ clientId, resource, scopes: [REMOTE_MCP_SCOPE] }],
      lifetimeSeconds: 600,
      resolveAuthorityVersion: (binding) =>
        binding.tenantId === h.owner.tenantId ? epoch : null,
    },
  });
  const storage = await SmrtOAuthAuthorizationStorage.create(options);
  await storage.registerClient({
    id: sessionClient,
    redirectUris: [redirectUri],
    allowedScopes: scopes,
    tokenEndpointAuthMethod: 'none',
    createdAt: new Date(),
  });
  const key = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const fetcher = vi.fn(async () => ({
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_id: clientId,
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  }));
  const server = createCimdAuthorizationServer({
    issuer,
    storage,
    identity: authorization.identity,
    signingKey: {
      ...key,
      publicJwk: await crypto.subtle.exportKey('jwk', key.publicKey),
      algorithm: 'ES256',
      keyId: 'remote-mcp-fixture',
    },
    scopes,
    resources: [resource, siblingResource],
    clientIdMetadataDocuments: {
      allowClientOrigin: (origin, id) =>
        origin === new URL(clientId).origin && id === clientId,
      fetcher,
    },
  });
  async function issue({
    sessionId = ownerSession.sessionId,
    resource: audience = resource,
    scope = REMOTE_MCP_SCOPE,
    client = clientId,
  } = {}) {
    const verifier = 'a'.repeat(43);
    const request = await server.parseAuthorizationRequest(
      new URLSearchParams({
        client_id: client,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope,
        code_challenge: createHash('sha256')
          .update(verifier)
          .digest('base64url'),
        code_challenge_method: 'S256',
        resource: audience,
      }),
    );
    const approval =
      client === clientId
        ? await authorization.approveDurable(server, request, sessionId, {
            ...(await authorization.previewDurableConsent(request, sessionId)),
            approvalId: randomUUID(),
          })
        : await authorization.approve(server, request, sessionId);
    const tokens = await server.token(
      new URLSearchParams({
        grant_type: 'authorization_code',
        code: new URL(approval.redirectUri).searchParams.get('code') ?? '',
        client_id: client,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        resource: audience,
      }),
    );
    return tokens.access_token;
  }
  return {
    server,
    authorization,
    issue,
    ownerSession,
    staffSession,
    fetcher,
    bumpEpoch: () => {
      epoch = 'generation-2';
    },
  };
}

it('discovers the five narrow tools with live, tenant-bound CIMD consent', async () => {
  const metadata = () =>
    remoteMcpRoutes.metadata(
      requestEvent(new Request(`${origin}${REMOTE_MCP_METADATA_PATH}`)),
    );
  expect((await metadata()).status).toBe(404);
  expect((await post()).status).toBe(404);
  const h = await openShell({ profile: () => 'cloud' });
  try {
    const f = await oauthFixture(h);
    const grant = vi.fn<RemoteMcpEligibility>().mockResolvedValue(true);
    const configured = {
      resource,
      server: f.server,
      authorization: f.authorization,
      consent: 'durable' as const,
      isEligible: grant,
      workbookDownloadOrigins: ['https://files.example.test'],
    };
    await expect(
      configureRemoteMcp({ ...configured, isEligible: undefined as never }),
    ).rejects.toThrow('eligibility');
    await configureRemoteMcp(configured);
    expect(f.server.discovery()).toMatchObject({
      client_id_metadata_document_supported: true,
    });
    expect(await (await metadata()).json()).toEqual({
      resource,
      scopes_supported: [REMOTE_MCP_SCOPE],
      authorization_servers: [issuer],
      bearer_methods_supported: ['header'],
    });
    const anonymous = await post({
      locals: {
        user: { id: h.owner.id } as App.Locals['user'],
        tenantId: h.owner.tenantId,
      },
    });
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${origin}${REMOTE_MCP_METADATA_PATH}", scope="${REMOTE_MCP_SCOPE}"`,
    );
    expect((await post({ token: 'owner-minted-local-key' })).status).toBe(401);
    expect(
      (await post({ token: await f.issue({ client: sessionClient }) })).status,
    ).toBe(401);
    expect(
      (
        await post({
          token: await f.issue({
            client: sessionClient,
            resource: siblingResource,
          }),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await post({
          token: await f.issue({ client: sessionClient, scope: extraScope }),
        })
      ).status,
    ).toBe(401);
    const token = await f.issue();
    const staffToken = await f.issue({ sessionId: f.staffSession.sessionId });
    expect(f.fetcher).toHaveBeenCalledWith(
      new URL(clientId),
      expect.anything(),
    );
    expect((await post({ token: staffToken })).status).toBe(403);
    expect(
      (
        await post({
          token,
          locals: {
            selectedTenantId: 'foreign',
            selectedTenantSlug: 'foreign',
          },
        })
      ).status,
    ).toBe(403);
    expect(
      (await post({ token, url: `${resource}?tenantId=foreign` })).status,
    ).toBe(404);
    expect(
      (await post({ token, url: `https://other.example.test/mcp/remote` }))
        .status,
    ).toBe(404);
    expect(grant).not.toHaveBeenCalled();
    const bytes = new TextEncoder().encode(' '.repeat(13 * 1024));
    const streamed = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes);
        controller.enqueue(bytes);
        controller.close();
      },
    });
    const streamOptions = { method: 'POST', body: streamed, duplex: 'half' };
    expect(
      (
        await remoteMcpRoutes.post(
          requestEvent(new Request(resource, streamOptions)),
        )
      ).status,
    ).toBe(413);

    for (const legacy of [false, true]) {
      const response = await post({ token, legacy });
      expect(response.status).toBe(200);
      const text = await response.text();
      const data = response.headers
        .get('content-type')
        ?.startsWith('text/event-stream')
        ? text
            .split('\n')
            .find((line) => line.startsWith('data:'))
            ?.slice(5)
        : text;
      if (!data) throw new Error('Expected the tools/list JSON-RPC payload.');
      const body = JSON.parse(data);
      const { result } = body;
      expect(result.tools.map((tool: { name: string }) => tool.name)).toEqual(
        Object.keys(TOOL_INPUTS).sort(),
      );
      for (const tool of result.tools) {
        const keys = TOOL_INPUTS[tool.name as keyof typeof TOOL_INPUTS];
        expect(Object.keys(tool.inputSchema.properties ?? {})).toEqual(keys);
        expect(tool.inputSchema.additionalProperties).toBe(false);
        expect(tool.inputSchema.required ?? []).toEqual(keys);
      }
      const workbook = result.tools.find(
        (tool: { name: string }) => tool.name === 'start_workbook_import',
      );
      expect(workbook._meta['openai/fileParams']).toEqual(['file']);
      const file = workbook.inputSchema.properties.file;
      expect(file.type).toBe('object');
      expect(file.additionalProperties).toBe(false);
      expect([...file.required].sort()).toEqual(['download_url', 'file_id']);
      expect(Object.keys(file.properties).sort()).toEqual([
        'download_url',
        'file_id',
        'file_name',
        'mime_type',
      ]);
      for (const field of Object.values<{ type: string }>(file.properties)) {
        expect(field.type).toBe('string');
      }
      const artifact = process.env.SMRT_REMOTE_MCP_TOOLS_LIST_OUT;
      if (artifact && !legacy) {
        await writeFile(artifact, `${JSON.stringify(body, null, 2)}\n`, {
          mode: 0o600,
        });
      }
    }
    expect(grant.mock.calls.map(([input]) => input)).toEqual(
      [...Object.keys(TOOL_INPUTS), ...Object.keys(TOOL_INPUTS)].map(
        (toolName) => ({
          tenantId: h.owner.tenantId,
          userId: h.owner.id,
          toolName,
        }),
      ),
    );
    grant.mockResolvedValue(false);
    expect((await (await post({ token })).json()).result.tools).toEqual([]);
    const denied = await post({
      token,
      method: 'tools/call',
      name: 'get_workspace',
    });
    expect(await denied.text()).toContain('unavailable');
    grant.mockRejectedValue(
      new Error('eligibility store temporarily unavailable'),
    );
    expect((await (await post({ token })).json()).result.tools).toEqual([]);

    const [ownerGrant] = (
      await f.authorization.listGrants(f.ownerSession.sessionId)
    ).filter((entry) => entry.clientId === clientId);
    expect(
      await f.authorization.revokeGrant(
        f.ownerSession.sessionId,
        ownerGrant.id,
      ),
    ).toBe(true);
    expect((await post({ token })).status).toBe(401);
    const renewed = await f.issue();
    f.bumpEpoch();
    expect((await post({ token: renewed })).status).toBe(401);
  } finally {
    await h.close();
  }
});
