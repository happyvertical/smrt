// What a key may do on the real /mcp route: real local runtime, real keys.
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LocalApplicationRuntime } from '@happyvertical/smrt-app-runtime';
import {
  createSmrtSvelteKitRuntime,
  type SmrtSvelteKitRuntime,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import { resolveApplicationRuntime } from '@happyvertical/smrt-config';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { appPermissionSlugs } from '../../engine/index.ts';
import {
  ASSISTANT_CUSTOMIZE_PERMISSION,
  ASSISTANT_USE_PERMISSION,
} from './agent-cli/settings.ts';
import { appearanceMcpTools } from './appearance.ts';
import { BACKUP_PERMISSION, GET_BACKUP_TOOL, isBackupTool } from './backup.ts';
import { configureShell, getHost, resetShell } from './host.ts';
import { ASK_HELP_TOOL, LOCAL_HELP_TARGETS_TOOL } from './local-help.ts';
import { createShellMcpServer } from './mcp-server.ts';
import type { Principal } from './owner.ts';
import {
  GET_PHONE_ACCESS_TOOL,
  isPhoneAccessTool,
  PHONE_ACCESS_PERMISSION,
} from './phone-access.ts';
import { callTool } from './policy.ts';
import { prepareShellSchema } from './schema.ts';
import { applyWaiting, runAs } from './test-support.ts';
import './registry.ts';

const binding = vi.hoisted(() => ({
  runtime: undefined as SmrtSvelteKitRuntime | undefined,
}));
vi.mock('./smrt.ts', () => ({
  get runtime() {
    return binding.runtime;
  },
}));

const ORIGIN = 'http://127.0.0.1:4173';
const PROTOCOL = '2026-07-28';
const HELP = [ASK_HELP_TOOL.name, LOCAL_HELP_TARGETS_TOOL.name];
/** One of each kind the general key permission covers. */
const GENERAL = {
  app_describe: {},
  approval_pending: {},
  app_definemodel: { name: 'Extra', fields: { title: { type: 'text' } } },
  inference_prompt_transcripts: {},
  chore_list: {},
  ask_help: { question: 'How do I start?' },
  local_help_targets: {},
};

let root: string;
let local: LocalApplicationRuntime;
let owner: Principal;
beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'mcp-key-scopes-')));
  const sourceRoot = join(root, 'source');
  mkdirSync(sourceRoot);
  writeFileSync(
    join(sourceRoot, 'package.json'),
    JSON.stringify({ name: '@test/mcp-key-scopes' }),
  );
  const runtime = createSmrtSvelteKitRuntime({
    sourceRoot,
    dataDirectory: join(root, 'data'),
    runtime: resolveApplicationRuntime({ profile: 'local' }),
    env: { NODE_ENV: 'development' },
    prepareDatabase: async (db) => {
      await prepareShellSchema(db);
    },
  });
  binding.runtime = runtime;
  await runtime.init();
  local = await runtime.localRuntime();
  const claim = await local.claimOwner({
    token: (await local.rotateBootstrapInvitation()).token,
    name: 'Owner',
    email: 'owner@example.test',
  });
  owner = { id: claim.userId, tenantId: claim.tenantId };
  configureShell({
    db: async () => local.db,
    dataRoot: async () => local.paths.root,
    secretMasterKey: () => runtime.secretMasterKey(),
    installationOwner: async (person) =>
      (await local.mcpTokens?.isOwnerSession?.(person, {
        ignoreRequestLimits: true,
      })) === true,
  });
  await runAs(owner, () =>
    callTool(owner, 'app_definemodel', {
      name: 'Chore',
      fields: { title: { type: 'text' } },
    }),
  );
  await applyWaiting(owner);
}, 60_000);
afterAll(async () => {
  await resetShell();
  await local?.db.close?.();
  binding.runtime = undefined;
  rmSync(root, { recursive: true, force: true });
});

async function key(...scopes: string[]): Promise<string> {
  const issued = await local.mcpTokens?.issue({
    userId: owner.id,
    tenantId: owner.tenantId,
    holder: `test:${scopes.join('+')}`,
    scopes,
  });
  if (!issued) throw new Error('no key was issued');
  return issued.token;
}

/** One request to the mounted route, as a key or as the signed-in browser. */
async function send(
  who: { token: string } | { permissions: string[] },
  method: string,
  params: Record<string, unknown> = {},
) {
  const { POST } = await import('../../routes/mcp/+server.ts');
  const url = new URL('/mcp', ORIGIN);
  const response = await POST({
    url,
    request: new Request(url, {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': PROTOCOL,
        'mcp-method': method,
        ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}),
        ...('token' in who ? { authorization: `Bearer ${who.token}` } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': PROTOCOL,
            'io.modelcontextprotocol/clientInfo': { name: 't', version: '0' },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    }),
    locals:
      'permissions' in who
        ? {
            user: { id: owner.id },
            tenantId: owner.tenantId,
            permissions: who.permissions,
            principalKind: 'human',
          }
        : {},
  } as never);
  const text = await response.text();
  const json = text.match(/^data: (.*)$/m)?.[1] ?? text;
  return { status: response.status, body: json ? JSON.parse(json) : null };
}
async function names(who: Parameters<typeof send>[0]): Promise<string[]> {
  const { status, body } = await send(who, 'tools/list');
  expect(status, JSON.stringify(body)).toBe(200);
  return body.result.tools.map((t: { name: string }) => t.name).sort();
}
/** 'ok', or the refusal: this transport answers 200 with a JSON-RPC error. */
async function call(
  who: Parameters<typeof send>[0],
  name: string,
  args: Record<string, unknown> = {},
): Promise<string> {
  const { body } = await send(who, 'tools/call', { name, arguments: args });
  if (body.error) return `${body.error.code} ${body.error.message}`;
  return body.result.isError ? JSON.stringify(body.result) : 'ok';
}
const REFUSED = '-32600 this connection may not use this tool';

describe('a key on /mcp', () => {
  it('without the assistant permission sees and calls no general tool', async () => {
    const who = { token: await key('accounts.read') };
    expect(await names(who)).toEqual([]);
    for (const [name, args] of Object.entries(GENERAL))
      expect([name, await call(who, name, args)]).toEqual([name, REFUSED]);
  });

  it.each([
    ['backup', BACKUP_PERMISSION, isBackupTool, GET_BACKUP_TOOL],
    [
      'phone',
      PHONE_ACCESS_PERMISSION,
      isPhoneAccessTool,
      GET_PHONE_ACCESS_TOOL,
    ],
  ])('made for %s gets those tools and nothing else', async (_, permission, own, read) => {
    const who = { token: await key(permission) };
    const listed = await names(who);
    expect(listed).toContain(read);
    expect(listed.filter((name) => !own(name))).toEqual([]);
    expect(await call(who, read)).not.toMatch(/may not use this tool/);
    for (const [name, args] of Object.entries(GENERAL))
      expect([name, await call(who, name, args)]).toEqual([name, REFUSED]);
  });

  it('with the assistant permission keeps the general tools, not the four groups', async () => {
    const who = { token: await key(ASSISTANT_USE_PERMISSION) };
    const listed = await names(who);
    expect(listed).toEqual(
      expect.arrayContaining(
        Object.keys(GENERAL).filter((name) => !HELP.includes(name)),
      ),
    );
    const look = appearanceMcpTools[0].name;
    expect(listed.filter((n) => isBackupTool(n) || n === look)).toEqual([]);
    expect(await call(who, look)).toBe(REFUSED);
    for (const name of ['app_describe', 'approval_pending', 'chore_list'])
      expect([name, await call(who, name)]).toEqual([name, 'ok']);
    // Reaches Help itself: this test app has no manual to answer from.
    expect(await call(who, 'local_help_targets')).toMatch(/^-32602 /);
  });

  it('cannot carry a record tool’s own permission, so those need the assistant one', async () => {
    const slugs = appPermissionSlugs((await runAs(owner, getHost)).describe());
    expect(slugs.length).toBeGreaterThan(0);
    for (const slug of slugs)
      await expect(key(slug), slug).rejects.toMatchObject({
        code: 'invalid_scope',
      });
  });

  it('adds up its permissions', async () => {
    const who = {
      token: await key(
        ASSISTANT_USE_PERMISSION,
        ASSISTANT_CUSTOMIZE_PERMISSION,
      ),
    };
    expect(await names(who)).toEqual(
      expect.arrayContaining(['app_describe', appearanceMcpTools[0].name]),
    );
  });

  it('leaves the signed-in browser as it was, whatever its permissions', async () => {
    const who = { permissions: ['accounts.read'] };
    expect(await names(who)).toEqual(
      expect.arrayContaining([
        ...Object.keys(GENERAL).filter((name) => !HELP.includes(name)),
        appearanceMcpTools[0].name,
      ]),
    );
    for (const name of ['app_describe', 'approval_pending', 'chore_list'])
      expect([name, await call(who, name)]).toEqual([name, 'ok']);
  });

  it('is never taken for the browser when its identity was lost on the way', async () => {
    const server = createShellMcpServer();
    const principal = {
      ...owner,
      kind: 'human',
      scopes: [ASSISTANT_USE_PERMISSION],
      tenantBinding: 'direct' as const,
    };
    expect(await server.listTools({ principal } as never)).toEqual([]);
    await expect(
      server.callTool({ name: 'app_describe', principal } as never),
    ).rejects.toMatchObject({ status: 401 });
  });
});
