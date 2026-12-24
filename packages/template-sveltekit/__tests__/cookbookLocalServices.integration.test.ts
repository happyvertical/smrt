// Backup, restore and phone access of a real cookbook host: the shared services
// of smrt-cli over the host's own data, routes and start.
import { generateKeyPairSync } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { get } from 'node:https';
import { type AddressInfo, createServer, Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  admitVaultWrite,
  interruptedRestoreOf,
  RESTORE_REQUEST_FILENAME,
  requireVaultRestore,
  resolveApplicationStateRoot,
  resolveLocalRuntimePaths,
} from '@happyvertical/smrt-app-runtime';
import { signDeviceEntitlementSnapshot } from '@happyvertical/smrt-app-runtime/device-entitlements';
import {
  backupMcpTools,
  phoneAccessMcpTools,
} from '@happyvertical/smrt-cli/local-services';
import { disableTenancy } from '@happyvertical/smrt-tenancy';
import type {
  BackupState,
  FoundBackups,
  PhoneAccessState,
} from '@happyvertical/smrt-types';
import { SessionService } from '@happyvertical/smrt-users';
import type { RequestEvent } from '@sveltejs/kit';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import {
  cookbookCandidates,
  cookbookPhonePages,
} from '../host/local-services.js';
import { PHONE_HANDLER_SLOT } from '../host/phone-handler-slot.js';
import {
  type App,
  application,
  compileFixture,
  type Fixture,
  origin,
  selectTemplate,
  templateId,
} from './support/nativeCookbookApp.js';

let generatedNativeProfile: unknown;
vi.mock('virtual:smrt-cookbook-native-profile', () => ({
  nativeStockProfile: generatedNativeProfile,
}));

let root: string;
let fixture: Fixture;
const running = new Set<App>();
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-local-services-')));
  fixture = await compileFixture(join(root, 'source'), (profile) => {
    generatedNativeProfile = profile;
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const app of running) await app.close();
  running.clear();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  disableTenancy();
  await rm(root, { recursive: true, force: true });
});

async function open(name: string, appId = `services-${name}`) {
  const at = join(root, name);
  await mkdir(at, { recursive: true });
  vi.stubEnv('SMRT_DATA_DIR', join(at, 'data'));
  const app = await application(at, fixture, { appId });
  running.add(app);
  return app;
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

type Host = ReturnType<App['host']>;
type Handler = (event: RequestEvent) => Promise<Response>;
const call = (
  app: App,
  pick: (host: Host) => Handler,
  body?: unknown,
  signedIn = true,
) => app.request('/api/shell/backup', body, signedIn, pick(app.host()));
async function answer<T>(response: Promise<Response>): Promise<T> {
  const got = await response;
  expect(got.ok, await got.clone().text()).toBe(true);
  return (await got.json()) as T;
}
const backupState = (app: App) =>
  answer<BackupState>(call(app, (host) => host.backup.state.GET));

/** Choose a folder, keep the code, and wait for the first backup. */
async function backUpTo(app: App, folder: string) {
  await answer(
    call(app, (host) => host.backup.state.PUT, { target: 'folder', folder }),
  );
  const { code } = await answer<{ code: string }>(
    call(app, (host) => host.backup.code.POST, {}),
  );
  await answer(call(app, (host) => host.backup.code.PUT, { code }));
  await vi.waitFor(
    async () => {
      const state = await backupState(app);
      expect(state.problem).toBeNull();
      expect(state.last).not.toBeNull();
      expect(state.running).toBe(false);
    },
    { timeout: 60_000, interval: 200 },
  );
  return code;
}

it('is off on a fresh install: nothing listens, connects or is scheduled', async () => {
  const listen = vi.spyOn(Server.prototype, 'listen');
  const connect = vi.spyOn(globalThis, 'fetch');
  const app = await open('fresh');
  expect(await backupState(app)).toMatchObject({
    target: null,
    vaultOffered: false,
    code: null,
    nextRunAt: null,
    last: null,
    problem: null,
    vault: null,
    restore: { prepared: null, result: null, vault: null },
  });
  expect(
    await answer(call(app, (host) => host.phones.state.GET)),
  ).toMatchObject({ enabled: false, running: false, phones: [] });
  expect(listen).not.toHaveBeenCalled();
  expect(connect).not.toHaveBeenCalled();
});

it('answers only the owner’s own session on this app', async () => {
  const app = await open('owner');
  const reads: ((host: Host) => Handler)[] = [
    (host) => host.backup.state.GET,
    (host) => host.phones.state.GET,
  ];
  for (const pick of reads) {
    expect((await call(app, pick, undefined, false)).status).toBe(401);
    const as = (headers: Record<string, string>) =>
      app.request('/api/shell/backup', undefined, true, (event) => {
        const request = new Request(event.url, {
          headers: { origin, ...headers },
        });
        return pick(app.host())({ ...event, request } as RequestEvent);
      });
    expect((await as({})).status).toBe(200);
    expect((await as({ authorization: 'Bearer x' })).status).toBe(403);
    expect((await as({ origin: 'https://other.example' })).status).toBe(403);
    expect((await as({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
  }
  // The mobile contract is a paired phone's; nobody else learns it is there.
  expect((await call(app, (host) => host.phones.session.GET)).status).toBe(404);
});

it('restores a backup onto a fresh install of the same app', async () => {
  const folder = join(root, 'backups');
  await mkdir(folder);
  const first = await open('first', 'services-restore');
  await selectTemplate(first, templateId);
  const cookbook = (await first.saved()).cookbook;
  const code = await backUpTo(first, folder);
  // Nothing of the copy is left beside the data.
  expect(
    (await readdir(join(root, 'first'))).filter((name) =>
      name.includes('.restore-'),
    ),
  ).toEqual([]);
  await first.close();
  running.delete(first);

  const second = await open('second', 'services-restore');
  const { sets } = await answer<FoundBackups>(
    call(second, (host) => host.backup.find.POST, { folder }),
  );
  expect(sets).toHaveLength(1);
  const [set] = sets;
  expect(set).toMatchObject({ needsCode: true });
  const choice = {
    source: 'folder',
    folder,
    set: set.id,
    snapshot: set.snapshots[0].id,
    code,
  };
  // Another computer's backup is taken over only when the owner says so.
  const refused = await call(
    second,
    (host) => host.backup.restore.POST,
    choice,
  );
  expect(refused.ok).toBe(false);
  expect((await refused.json()).code).toBe('other_computer');

  await answer(
    call(second, (host) => host.backup.restore.POST, {
      ...choice,
      originRetired: true,
    }),
  );
  expect((await backupState(second)).restore.prepared).not.toBeNull();

  // The host keeps the request where a desktop shell looks for it, and names
  // the data folder the same way: else a cut-off restore stays shut out.
  const location = {
    appId: 'services-restore',
    dataDirectory: join(root, 'second', 'data'),
    sourceRoot: process.cwd(),
  };
  const stateRoot = resolveApplicationStateRoot(location);
  const dataRoot = resolveLocalRuntimePaths(location).root;
  const path = join(stateRoot, RESTORE_REQUEST_FILENAME);
  const prepared = await readFile(path, 'utf8');
  expect(interruptedRestoreOf(stateRoot, dataRoot)).toBeNull();
  await writeFile(
    path,
    JSON.stringify({
      ...JSON.parse(prepared),
      attempts: 1,
      installed: { previous: null },
    }),
  );
  expect(interruptedRestoreOf(stateRoot, dataRoot)).toBe('replaced');
  await writeFile(path, prepared);
  await second.reopen();

  const db = await second.runtime().database();
  const rows = async (sql: string) => (await db.query(sql)).rows;
  const [saved] = await rows(
    "SELECT state FROM _smrt_cookbook_host WHERE user_id = ''",
  );
  expect(JSON.parse(String(saved.state)).cookbook).toEqual(cookbook);
  expect((await rows('SELECT id FROM users')).map(({ id }) => id)).toContain(
    first.owner.userId,
  );
  // What it replaced is kept beside it.
  expect(
    (await readdir(join(root, 'second'))).filter((name) =>
      /^\.data\.previous-\w+$/.test(name),
    ),
  ).toHaveLength(1);
});

/** The owner's own session, or an MCP client's token, at `/mcp`. */
async function mcp(
  app: App,
  method: string,
  params: Record<string, unknown> = {},
  token?: string,
) {
  const response = await app.request('/mcp', undefined, !token, (event) => {
    const request = new Request(event.url, {
      method: 'POST',
      headers: {
        origin,
        host: event.url.host,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': method,
        ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    });
    return app.host().mcp({ ...event, request } as RequestEvent);
  });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const line = text.split('\n').find((entry) => entry.startsWith('data: '));
  return JSON.parse(line ? line.slice('data: '.length) : text).result;
}

it('offers the same tools as the app shell, and only asks for a restore', async () => {
  const folder = join(root, 'tool-backups');
  await mkdir(folder);
  const app = await open('tools');
  const names = async (token?: string) =>
    (await mcp(app, 'tools/list', {}, token)).tools
      .map(({ name }: { name: string }) => name)
      .filter((name: string) => /backup|restore|phone/.test(name))
      .sort();
  expect(await names()).toEqual(
    [...backupMcpTools, ...phoneAccessMcpTools].map(({ name }) => name).sort(),
  );
  await backUpTo(app, folder);
  const tool = async (name: string, args: Record<string, unknown> = {}) =>
    (await mcp(app, 'tools/call', { name, arguments: args })).structuredContent;
  const { sets } = await tool('app_findbackups', { folder });
  const asked = await tool('app_restorebackup', {
    source: 'folder',
    folder,
    set: sets[0].id,
    snapshot: sets[0].snapshots[0].id,
  });
  expect(asked).toMatchObject({ status: 'approval_required' });
  expect((await backupState(app)).restore.prepared).toBeNull();

  const { approvals } = await app.dataOf<{
    approvals: { id: string; presentation: unknown }[];
  }>('/api/assistant/approvals');
  expect(approvals.find(({ id }) => id === asked.approvalId)).toMatchObject({
    presentation: {
      summary: 'Replace everything with a backup',
      details: expect.arrayContaining([{ label: 'From', value: folder }]),
    },
  });
  const decided = await app.dataOf<{ approval: { status: string } }>(
    `/api/assistant/approvals/${asked.approvalId}/decide`,
    { approve: true },
  );
  expect(decided.approval.status).toBe('succeeded');
  expect((await tool('app_getbackup')).restore.prepared).not.toBeNull();
  expect((await tool('app_cancelrestore')).restore.prepared).toBeNull();
});

it('connects to the product’s hosted service only when the owner enters a code', async () => {
  // Without the product's setting there is no such thing.
  const plain = await open('no-service');
  expect((await backupState(plain)).account).toBeNull();
  await plain.close();
  running.delete(plain);

  const { publicKey } = generateKeyPairSync('ed25519');
  const service = 'https://service.example';
  vi.stubEnv(
    'SMRT_APP_SHELL_SERVICE_ACCOUNT',
    JSON.stringify({
      origin: service,
      entitlementKeys: {
        'key-1': publicKey.export({ format: 'pem', type: 'spki' }).toString(),
      },
    }),
  );
  const asked = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () =>
      Response.json({ error: 'enrolment_refused' }, { status: 403 }),
    );
  try {
    const app = await open('service');
    expect((await backupState(app)).account).toEqual({
      state: 'not_connected',
      pending: false,
    });
    expect(asked).not.toHaveBeenCalled();
    const refused = await call(app, (host) => host.backup.account.POST, {
      code: 'CODE-1',
    });
    expect([refused.status, (await refused.json()).code]).toEqual([
      400,
      'connect_code',
    ]);
    expect(asked.mock.calls.map(([url]) => String(url))).toEqual([
      `${service}/account/v1/enrol`,
    ]);
  } finally {
    asked.mockRestore();
  }
});

it('registers this computer with the service before the first pairing ticket', async () => {
  const issuer = generateKeyPairSync('ed25519');
  const service = 'https://service.example';
  vi.stubEnv(
    'SMRT_APP_SHELL_SERVICE_ACCOUNT',
    JSON.stringify({
      origin: service,
      entitlementKeys: {
        'key-1': issuer.publicKey
          .export({ format: 'pem', type: 'spki' })
          .toString(),
      },
    }),
  );
  // Nothing answers there, and it is on this computer.
  vi.stubEnv('SMRT_APP_SHELL_RELAY_URL', 'wss://127.0.0.1:1/');
  vi.stubEnv('SMRT_APP_SHELL_PHONE_PORT', String(await freePort()));
  let holds = false;
  const sent: string[] = [];
  const asked = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input, init) => {
      const { pathname } = new URL(String(input));
      const headers = new Headers(init?.headers);
      sent.push(`${init?.method ?? 'GET'} ${pathname}`);
      if (pathname === '/account/v1/enrol')
        return Response.json(
          {
            accountId: 'acct-a',
            deviceId: JSON.parse(
              Buffer.from(init?.body as Uint8Array).toString('utf8'),
            ).deviceId,
            vaultUrl: service,
            entitlementKeyId: 'key-1',
          },
          { status: 201 },
        );
      if (pathname === '/account/v1/entitlements')
        return Response.json(
          signDeviceEntitlementSnapshot(
            {
              accountId: 'acct-a',
              deviceId: headers.get('x-vault-device') as string,
              featureKeys: ['remote.access'],
              issuedAt: Date.now(),
              expiresAt: Date.now() + 86_400_000,
              keyId: 'key-1',
            },
            issuer.privateKey,
          ),
        );
      if (pathname.startsWith('/account/v1/desktops/'))
        return holds
          ? Response.json({ error: 'desktop_unavailable' }, { status: 409 })
          : Response.json({}, { status: 200 });
      return Response.json({ error: 'no_records' }, { status: 404 });
    });
  const slot = (globalThis as Record<symbol, any>)[
    Symbol.for(PHONE_HANDLER_SLOT)
  ];
  const app = await open('register');
  slot.handler = (_request: unknown, response: { end(text: string): void }) =>
    response.end('app');
  slot.serve(slot.handler);
  const phones = (body: unknown) =>
    answer<PhoneAccessState>(call(app, (host) => host.phones.state.PUT, body));
  const ticket = () => call(app, (host) => host.phones.ticket.POST, {});
  const registrations = () =>
    sent.filter((line) => line.startsWith('PUT /account/v1/desktops/'));
  try {
    // Nobody is connected: phones at home, and not one request.
    expect(await phones({ enabled: true })).toMatchObject({
      running: true,
      relay: null,
    });
    expect((await ticket()).status).toBe(200);
    expect(sent).toEqual([]);

    await answer(
      call(app, (host) => host.backup.account.POST, { code: 'CODE-1' }),
    );
    expect(registrations()).toEqual([]);
    holds = true;
    const { relay } = await phones({ relayEnabled: true });
    const refused = await ticket();
    expect([refused.status, (await refused.json()).code]).toEqual([
      409,
      'desktop_elsewhere',
    ]);
    holds = false;
    sent.length = 0;
    expect((await ticket()).status).toBe(200);
    expect(registrations()).toEqual([
      `PUT /account/v1/desktops/${relay?.desktopId}`,
    ]);

    await answer(call(app, (host) => host.backup.account.DELETE));
    await vi.waitFor(async () =>
      expect(
        (
          await answer<PhoneAccessState>(
            call(app, (host) => host.phones.state.GET),
          )
        ).relay,
      ).toBeNull(),
    );
    sent.length = 0;
    expect((await ticket()).status).toBe(200);
    expect(sent).toEqual([]);
  } finally {
    delete slot.handler;
    asked.mockRestore();
  }
});

it('lists only addresses that the app has, the home page first of all', async () => {
  const routes = fileURLToPath(
    new URL('../cookbook-template/src/routes', import.meta.url),
  );
  const served = (await readdir(routes, { recursive: true }))
    .filter((name) =>
      /(^|\/)\+(server\.ts|page\.svelte|page\.server\.ts)$/.test(name),
    )
    .map((name) => `/${name.replace(/(^|\/)\+[\w.]+$/, '')}`)
    // An optional parameter is two addresses.
    .flatMap((path) => [
      path.replaceAll(/\/\[\[[^/]+\]\]/g, '') || '/',
      path.replaceAll('[[', '[').replaceAll(']]', ']'),
    ])
    .map((path) =>
      path.replaceAll(/\[\.\.\.[^/]+\]/g, 'x/x').replaceAll(/\[[^/]+\]/g, 'x'),
    );
  const pages = cookbookPhonePages(['x', 'setup', 'review', 'approval']);
  expect(pages).toContain('/');
  for (const page of pages.filter((page) => !/^\/(_app\/|favicon)/.test(page)))
    expect(
      served.some((path) =>
        page !== '/' && page.endsWith('/')
          ? path.startsWith(page)
          : path === page,
      ),
      page,
    ).toBe(true);
  // Never a page or route of these, whatever a recipe is called.
  const open = served.filter((path) =>
    pages.some((page) =>
      page !== '/' && page.endsWith('/')
        ? path.startsWith(page)
        : path === page,
    ),
  );
  expect(open.length).toBeGreaterThan(15);
  expect(
    open.filter((path) =>
      /setup|settings|onboarding|workbook|intake|mcp|shell|connect|qa/.test(
        path,
      ),
    ),
  ).toEqual([]);
});

it('refuses another kind of app’s data', () => {
  const other = new DatabaseSync(':memory:');
  other.exec('CREATE TABLE _app_meta (key TEXT)');
  expect(() => cookbookCandidates.verify('/nowhere', other)).toThrowError(
    expect.objectContaining({ problem: 'other_kind' }),
  );
  other.exec('CREATE TABLE _smrt_cookbook_host (state TEXT)');
  expect(() => cookbookCandidates.verify('/nowhere', other)).not.toThrow();
  other.close();
});

it('refuses changes, not reads or backup itself, until the vault is restored', async () => {
  const app = await open('behind');
  const stateRoot = app.runtime().applicationStateRoot();
  requireVaultRestore(stateRoot, 'account-1');
  await expect(admitVaultWrite({ stateRoot })).rejects.toMatchObject({
    code: 'must_restore_first',
  });
  const change = await app.request('/api/onboarding', { action: 'welcome' });
  expect(change.status).toBe(409);
  expect((await change.json()).code).toBe('must_restore_first');
  expect((await app.request('/api/onboarding')).status).toBe(200);
  expect(
    (await call(app, (host) => host.backup.state.PUT, { schedule: 'weekly' }))
      .status,
  ).toBe(200);
});

/** One request to the phone listener, as a phone that is not paired. */
const knock = (port: number, path: string) =>
  new Promise<number>((resolve, reject) => {
    get(
      { host: '127.0.0.1', port, path, rejectUnauthorized: false },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      },
    ).on('error', reject);
  });

it('serves phones once the owner turns it on, again after a start, and not after a stop', async () => {
  const port = await freePort();
  vi.stubEnv('SMRT_APP_SHELL_PHONE_PORT', String(port));
  const slot = (globalThis as Record<symbol, any>)[
    Symbol.for(PHONE_HANDLER_SLOT)
  ];
  const app = await open('phones');
  // What `build/handler.js` does.
  slot.handler = (_request: unknown, response: { end(text: string): void }) =>
    response.end('app');
  slot.serve(slot.handler);
  try {
    await expect(knock(port, '/')).rejects.toThrow();
    expect(
      await answer(
        call(app, (host) => host.phones.state.PUT, { enabled: true }),
      ),
    ).toMatchObject({ enabled: true, running: true, problem: null, port });
    for (const path of [
      '/api/mobile/session',
      '/api/shell/backup',
      '/api/_runtime/owner-link',
      '/mcp',
      '/settings',
    ])
      expect([401, 404], path).toContain(await knock(port, path));
    await app.reopen();
    await vi.waitFor(() => knock(port, '/'));
    await app.close();
    running.delete(app);
    await expect(knock(port, '/')).rejects.toThrow();
  } finally {
    delete slot.handler;
  }
});

it('refuses a phone’s session used as a cookie', async () => {
  const app = await open('cookie');
  const db = await app.runtime().database();
  const id = await (await SessionService.create({ db })).createSession(
    app.owner.userId,
    app.owner.tenantId,
    {
      ttl: 60,
      authMethod: 'mobile',
    },
  );
  const url = new URL('/settings', origin);
  const answered = await app.host().handle({
    event: {
      url,
      request: new Request(url),
      params: {},
      locals: {},
      cookies: { get: () => id, getAll: () => [], set: () => {} },
      getClientAddress: () => '127.0.0.1',
      route: { id: null },
    } as unknown as RequestEvent,
    resolve: async () => new Response('page'),
  });
  expect(answered.status).toBe(401);
});
