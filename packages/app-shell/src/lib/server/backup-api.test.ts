// Who may use backup, and how (#6445): the routes, the MCP tools and the hosted
// app, over a recorder in place of the service (`backup.test.ts` has the real
// one). Also the copy of a running app.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { McpAppPrincipal } from '@happyvertical/smrt-app-mcp';
import { PHONE_ACCESS_STATE_PATHS } from '@happyvertical/smrt-app-runtime';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { SessionService } from '@happyvertical/smrt-users';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import {
  GET as stateGET,
  PUT as statePUT,
} from '../../routes/api/shell/backup/+server.ts';
import {
  DELETE as accountDELETE,
  POST as accountPOST,
} from '../../routes/api/shell/backup/account/+server.ts';
import {
  POST as codePOST,
  PUT as codePUT,
} from '../../routes/api/shell/backup/code/+server.ts';
import {
  DELETE as restoreDELETE,
  POST as restorePOST,
} from '../../routes/api/shell/backup/restore/+server.ts';
import { POST as findPOST } from '../../routes/api/shell/backup/restore/find/+server.ts';
import { POST as runPOST } from '../../routes/api/shell/backup/run/+server.ts';
import { load as menuLoad } from '../../routes/settings/+page.server.ts';
import { load as pageLoad } from '../../routes/settings/backup/+page.server.ts';
import { decideApproval, listApprovalViews } from './approvals.ts';
import { assistantTools } from './assistant/index.ts';
import { ASSISTANT_SCOPE } from './assistant/scope.ts';
import {
  BACKUP_PERMISSION,
  BackupRefusal,
  type BackupService,
  backupMcpTools,
  setBackups,
  startBackups,
} from './backup.ts';
import { copyRunningApp } from './backup-copy.ts';
import { type CloudHarness, openCloudShell } from './cloud-test-support.ts';
import { dataRoot, getHost, getShellDb } from './host.ts';
import { createShellMcpServer } from './mcp-server.ts';
import type { Principal } from './owner.ts';
import { openShell, runAs, type ShellHarness } from './test-support.ts';

type Handler = (event: never) => unknown;
function event(who: Principal | null, method = 'GET', body?: unknown) {
  const url = new URL('http://localhost:5173/api/shell/backup');
  return {
    url,
    params: {},
    request: new Request(url, {
      method,
      headers: { origin: url.origin, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    locals: who
      ? { user: { id: who.id }, tenantId: who.tenantId, permissions: [] }
      : { user: null, tenantId: null },
    cookies: { get: () => undefined },
  } as never;
}
async function ask(handler: Handler, ...args: Parameters<typeof event>) {
  const response = (await handler(event(...args))) as Response;
  return { status: response.status, body: await response.json() };
}

const ROUTES = [
  [stateGET, 'GET', undefined],
  [statePUT, 'PUT', { schedule: 'weekly' }],
  [runPOST, 'POST', {}],
  [codePOST, 'POST', {}],
  [codePUT, 'PUT', { code: 'C' }],
  [accountPOST, 'POST', { code: 'ONE-TIME' }],
  [accountDELETE, 'DELETE', undefined],
  [findPOST, 'POST', { folder: '/x' }],
  [restorePOST, 'POST', { source: 'vault' }],
  [restoreDELETE, 'DELETE', undefined],
] as const;

let calls: unknown[][];
const record =
  (name: string) =>
  async (...args: unknown[]) => {
    calls.push([name, ...args]);
    if (name === 'run') throw new BackupRefusal('code_not_kept');
    return name === 'createCode' ? { code: 'SECRET' } : { did: name };
  };
const recorder = () =>
  Object.fromEntries(
    [
      'state',
      'update',
      'run',
      'createCode',
      'confirmCode',
      'connect',
      'disconnect',
      'look',
      'prepareRestore',
      'cancelRestore',
      'close',
    ].map((name) => [name, record(name)]),
  ) as unknown as BackupService;

const human = (who: Principal, more = {}): McpAppPrincipal => ({
  id: who.id,
  tenantId: who.tenantId,
  kind: 'human',
  ...more,
});
const names = backupMcpTools.map((tool) => tool.name);

describe('on the desktop', () => {
  let h: ShellHarness;
  beforeAll(async () => {
    h = await openShell();
  });
  afterAll(() => h.close());
  beforeEach(() => {
    calls = [];
    setBackups(recorder());
  });
  afterEach(() => setBackups(undefined));

  it('every route is the owner’s alone and passes the owner’s choice on', async () => {
    for (const [route, method, body] of ROUTES)
      for (const [who, status] of [
        [null, 401],
        [h.member, 403],
        [h.stranger, 403],
      ] as const)
        expect((await ask(route, who, method, body)).status).toBe(status);
    expect(calls).toEqual([]);
    for (const [route, method, body] of ROUTES)
      await ask(route, h.owner, method, body);
    const { tenantId } = h.owner;
    expect(calls).toEqual([
      ['state', tenantId],
      ['update', tenantId, { schedule: 'weekly' }],
      ['run', tenantId],
      ['createCode', tenantId],
      ['confirmCode', tenantId, 'C'],
      ['connect', tenantId, 'ONE-TIME'],
      ['disconnect', tenantId],
      ['look', '/x'],
      ['prepareRestore', tenantId, { source: 'vault' }],
      ['cancelRestore', tenantId],
    ]);
    // A refusal keeps the code the page words; a bad body is a 400.
    expect(await ask(runPOST, h.owner, 'POST', {})).toEqual({
      status: 409,
      body: { error: expect.any(String), code: 'code_not_kept' },
    });
    for (const [route, method, body] of [
      [statePUT, 'PUT', { target: 'drive' }],
      [findPOST, 'POST', {}],
      [accountPOST, 'POST', { code: 1 }],
      [restorePOST, 'POST', { source: 'folder' }],
    ] as const)
      expect((await ask(route, h.owner, method, body)).status).toBe(400);
  });

  it('the tools do what the routes do, but never touch a recovery code', async () => {
    const server = createShellMcpServer();
    const tool = async (name: string, args = {}) =>
      (await server.callTool({
        principal: human(h.owner),
        name,
        arguments: args,
      })) as { isError?: boolean; structuredContent: Record<string, unknown> };
    await tool('app_getbackup');
    await tool('app_setbackup', { schedule: 'off' });
    expect(await tool('app_runbackup')).toMatchObject({
      isError: true,
      structuredContent: { code: 'code_not_kept' },
    });
    await tool('app_findbackups', { folder: '/x' });
    await tool('app_cancelrestore');
    expect(calls.map(([name]) => name)).toEqual([
      'state',
      'update',
      'run',
      'look',
      'cancelRestore',
    ]);
    calls = [];
    expect(
      (await tool('app_restorebackup', { source: 'vault', code: 'C' })).isError,
    ).toBe(true);
    expect(calls).toEqual([]);
    for (const { inputSchema } of backupMcpTools)
      expect(Object.keys(inputSchema.properties)).not.toContain('code');
  });

  it('a restore a tool asks for waits for the owner, once, and is never one with a code', async () => {
    const server = createShellMcpServer();
    const choice = { source: 'folder', folder: '/x', originRetired: true };
    const request = async (args: object) =>
      (await server.callTool({
        principal: human(h.owner),
        name: 'app_restorebackup',
        arguments: args as never,
      })) as { isError?: boolean; structuredContent: { approvalId: string } };
    const first = await request(choice);
    expect(first).toMatchObject({
      structuredContent: { status: 'pending_approval' },
    });
    const { approvalId } = first.structuredContent;
    expect((await request(choice)).structuredContent.approvalId).toBe(
      approvalId,
    );
    expect(calls).toEqual([]);
    const refused = await request({ ...choice, code: 'SECRET-CODE' });
    expect(refused.isError).toBe(true);
    const waiting = await listApprovalViews({ status: 'pending' });
    expect(waiting).toMatchObject([
      { id: approvalId, action: { kind: 'restore-backup', choice } },
    ]);
    expect(JSON.stringify(waiting)).not.toContain('SECRET-CODE');

    await runAs(h.owner, () => decideApproval(approvalId, false, h.owner));
    expect(calls).toEqual([]);
    const again = (await request(choice)).structuredContent.approvalId;
    expect(again).not.toBe(approvalId);
    setBackups({
      ...recorder(),
      prepareRestore: async (...args: unknown[]) => {
        calls.push(['prepareRestore', ...args]);
        return { restore: { prepared: { restarts: true } } };
      },
    } as unknown as BackupService);
    expect(
      await runAs(h.owner, () => decideApproval(again, true, h.owner)),
    ).toMatchObject({
      status: 'approved',
      result: { prepared: { restarts: true } },
    });
    expect(calls).toEqual([['prepareRestore', h.owner.tenantId, choice]]);

    // A refused restore says so on the approval, and changes nothing.
    setBackups({
      ...recorder(),
      prepareRestore: async () => {
        throw new BackupRefusal('code_needed');
      },
    } as unknown as BackupService);
    const third = (await request(choice)).structuredContent.approvalId;
    expect(
      await runAs(h.owner, () => decideApproval(third, true, h.owner)),
    ).toMatchObject({ status: 'failed', error: expect.any(String) });
  });

  it('the tools are kept from the assistant, others and clients without the permission', async () => {
    const identity = { issuer: 'local-token', subject: h.owner.id };
    const server = createShellMcpServer();
    const denied: [typeof server, McpAppPrincipal | null][] = [
      [server, null],
      [server, human(h.member)],
      [server, human(h.owner, { kind: 'agent' })],
      [
        server,
        human(h.owner, { identity, scopes: ['phone-access.customize'] }),
      ],
      [createShellMcpServer(() => ASSISTANT_SCOPE), human(h.owner)],
    ];
    for (const [mcp, principal] of denied) {
      const listed = (await mcp.listTools({ principal })).map((t) => t.name);
      for (const name of names) {
        expect(listed).not.toContain(name);
        await expect(
          mcp.callTool({ principal, name, arguments: {} }),
        ).rejects.toMatchObject({ status: principal ? 403 : 401 });
      }
    }
    const own = (await assistantTools(h.owner)).map((tool) => tool.name);
    for (const name of names) expect(own).not.toContain(name);
    const allowed = human(h.owner, { identity, scopes: [BACKUP_PERMISSION] });
    expect(
      (await server.listTools({ principal: allowed })).map((t) => t.name),
    ).toEqual(expect.arrayContaining(names));
    expect(calls).toEqual([]);
  });

  it('copies the open databases whole while the app writes, without their journals', async () => {
    const host = await getHost();
    const parent = mkdtempSync(join(tmpdir(), 'shell-copy-'));
    const copy = join(parent, 'copy');
    const lan = join(await dataRoot(), 'lan');
    try {
      mkdirSync(lan, { recursive: true, mode: 0o700 });
      for (const path of PHONE_ACCESS_STATE_PATHS)
        writeFileSync(join(await dataRoot(), path), '{}', { mode: 0o600 });
      const sessions = await SessionService.create({ db: await getShellDb() });
      const here = await sessions.createSession(h.owner.id, h.owner.tenantId);
      await copyRunningApp(await dataRoot(), copy);
      // Who is signed in here is not in the copy, and stays signed in here.
      const copied = new DatabaseSync(join(copy, 'application.sqlite'));
      expect(
        copied.prepare('SELECT count(*) AS n FROM sessions').get()?.n,
      ).toBe(0);
      copied.close();
      expect(
        readFileSync(join(copy, 'application.sqlite')).includes(here.sessionId),
      ).toBe(false);
      expect(
        await sessions.loadSessionContextByToken(here.token),
      ).not.toBeNull();
      // This computer's phones and its private key are not its data.
      for (const path of PHONE_ACCESS_STATE_PATHS)
        expect(existsSync(join(copy, path))).toBe(false);
      for (const [file, table] of [
        ['application.sqlite', 'tenants'],
        ['user-app/app.db', undefined],
      ] as const) {
        const db = new DatabaseSync(join(copy, file));
        expect(db.prepare('PRAGMA integrity_check').all()).toEqual([
          { integrity_check: 'ok' },
        ]);
        if (table)
          expect(
            db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n,
          ).toBeGreaterThan(0);
        db.close();
        expect(existsSync(join(copy, `${file}-wal`))).toBe(false);
      }
      // The app goes on: the change queue was only held for the copy.
      expect(await getHost()).toBe(host);
    } finally {
      rmSync(lan, { recursive: true, force: true });
      rmSync(parent, { recursive: true, force: true });
    }
  });
});

describe('the hosted app', () => {
  let cloud: CloudHarness;
  beforeEach(async () => {
    calls = [];
    cloud = await openCloudShell();
    setBackups(recorder());
  });
  afterEach(async () => {
    setBackups(undefined);
    await cloud.close();
  });

  it('has no backup: no page, no menu entry, no route, no tool, no schedule', async () => {
    await startBackups({} as never);
    expect(await (menuLoad as Handler)(event(null))).toMatchObject({
      backup: false,
    });
    for (const who of [null, cloud.a])
      await expect((pageLoad as Handler)(event(who))).rejects.toMatchObject({
        status: 404,
      });
    for (const [route, method, body] of ROUTES)
      expect((await ask(route, cloud.a, method, body)).status).toBe(404);
    const server = createShellMcpServer();
    const principal = human(cloud.a);
    await withTenant({ tenantId: cloud.a.tenantId }, async () => {
      const listed = (await server.listTools({ principal })).map((t) => t.name);
      expect(listed).toContain('app_describe');
      for (const name of names) {
        expect(listed).not.toContain(name);
        const outcome = await server
          .callTool({ principal, name, arguments: {} })
          .catch((error: unknown) => error);
        expect(JSON.stringify(outcome) + String(outcome), name).toMatch(
          /not available|not found|no tool|unknown tool/i,
        );
      }
    });
    expect(calls).toEqual([]);
  });
});
