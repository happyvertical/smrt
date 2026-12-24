// Phone access through the shell's own API (#6447). A real HTTPS listener and
// a real pinned client; the app's handler is a recorder. `phone-sessions.test.ts`
// serves the real routes, and the packed test (`packed-start.test.ts`) runs the
// same path against the built server.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { createServer, Server, Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join, relative } from 'node:path';
import type { McpAppPrincipal } from '@happyvertical/smrt-app-mcp';
import { isLoopbackRequest } from '@happyvertical/smrt-app-runtime/sveltekit';
import {
  BACKUP_VAULT_FEATURE,
  GRANT_SOURCE_SLOT,
  REMOTE_ACCESS_FEATURE,
} from '@happyvertical/smrt-cli/local-services';
import { pairedDeviceOf } from '@happyvertical/smrt-desktop/lan';
import * as features from '@happyvertical/smrt-features';
import {
  FEATURE_REMOTE_ACCESS,
  setFeatureGrantSource,
} from '@happyvertical/smrt-features';
import { withTenant } from '@happyvertical/smrt-tenancy';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  readTicketUnverified,
  ticketEndpoints,
} from '../../../../smrt-connection-ticket/src/index.ts';
import {
  connectEndpoints,
  connectPinned,
} from '../../../../smrt-connection-ticket/src/node.ts';
import {
  GET as stateGET,
  PUT as statePUT,
} from '../../routes/api/shell/phone-access/+server.ts';
import { DELETE as phoneDELETE } from '../../routes/api/shell/phone-access/phones/[id]/+server.ts';
import { POST as retryPOST } from '../../routes/api/shell/phone-access/retry/+server.ts';
import { POST as ticketPOST } from '../../routes/api/shell/phone-access/ticket/+server.ts';
import { load as menuLoad } from '../../routes/settings/+page.server.ts';
import { load as pageLoad } from '../../routes/settings/phone-access/+page.server.ts';
import { assistantTools } from './assistant/index.ts';
import { ASSISTANT_SCOPE } from './assistant/scope.ts';
import { type CloudHarness, openCloudShell } from './cloud-test-support.ts';
import { createShellMcpServer } from './mcp-server.ts';
import type { Principal } from './owner.ts';
import {
  createPhoneAccessService,
  PHONE_ACCESS_FILENAME,
  PHONE_ACCESS_PERMISSION,
  PHONE_PAGES,
  type PhoneAccessService,
  type PhoneAccessServiceOptions,
  type PhoneAccessState,
  phoneAccessMcpTools,
  relayFromEnv,
  relayGrantedTo,
  servePhones,
  setPhoneAccess,
} from './phone-access.ts';
import { openShell, type ShellHarness } from './test-support.ts';

const ORIGIN = 'http://localhost:5173';
const ROUTES = join(import.meta.dirname, '../../routes');
type Handler = (event: never) => unknown;

function event(who: Principal | null, method = 'GET', body?: unknown, id = '') {
  const url = new URL('/api/shell/phone-access', ORIGIN);
  return {
    url,
    params: { id },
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
  return {
    status: response.status,
    body: (await response.json()) as PhoneAccessState & {
      code?: string;
      ticket: string;
      endpoints: string[];
      expiresAt: string;
    },
  };
}

/** One request over a pinned connection, as a phone makes it. */
async function send(
  socket: Socket,
  method: string,
  target: string,
  options: { token?: string; body?: unknown } = {},
) {
  const body = options.body === undefined ? '' : JSON.stringify(options.body);
  socket.write(
    `${method} ${target} HTTP/1.1\r\nHost: desktop.lan\r\nConnection: close\r\n${
      options.token ? `Authorization: Bearer ${options.token}\r\n` : ''
    }${body ? `Content-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n` : ''}\r\n${body}`,
  );
  const chunks: Buffer[] = [];
  for await (const chunk of socket) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  return { status: Number(/^HTTP\/1\.1 (\d{3})/.exec(raw)?.[1]), raw };
}

// This machine's own network address, so the phone really dials the ticket's.
const [home] = Object.values(networkInterfaces())
  .flatMap((all) => all ?? [])
  .filter(
    ({ family, internal, address }) =>
      family === 'IPv4' && !internal && !address.startsWith('169.254.'),
  );

let h: ShellHarness;
let directory: string;
let seen: { url?: string; phone?: string; authorization?: string }[];
let trusted: boolean[];
let lines: string[];
const services: PhoneAccessService[] = [];

function handler(
  request: IncomingMessage,
  response: { end(text: string): void },
) {
  seen.push({
    url: request.url,
    phone: pairedDeviceOf(request)?.name,
    authorization: request.headers.authorization,
  });
  // As the app would judge it, even if the phone names a loopback host.
  trusted.push(
    isLoopbackRequest({
      url: new URL(ORIGIN),
      getClientAddress: () => request.socket.remoteAddress ?? '',
    }),
  );
  response.end('from the app');
}

/** Phone access as the shell makes it, in place of this process's own. */
function install(options: Partial<PhoneAccessServiceOptions> = {}) {
  const service = createPhoneAccessService({
    directory,
    handler: handler as never,
    port: 0 as never,
    host: '127.0.0.1',
    warn: (line) => lines.push(line),
    ...options,
  });
  services.push(service);
  setPhoneAccess(service);
  return service;
}
const settingsFile = () => join(directory, PHONE_ACCESS_FILENAME);

beforeAll(async () => {
  h = await openShell();
});
afterAll(() => h.close());
let run = 0;
beforeEach(() => {
  directory = join(h.dir, `lan-${run++}`);
  seen = [];
  trusted = [];
  lines = [];
});
afterEach(async () => {
  setFeatureGrantSource(undefined);
  setPhoneAccess(undefined);
  await Promise.all(services.splice(0).map((service) => service.close()));
  vi.restoreAllMocks();
});

describe('phone access', () => {
  it('while off, listens on nothing and connects nowhere, even with a relay that is offered', async () => {
    const listen = vi.spyOn(Server.prototype, 'listen');
    const connect = vi.spyOn(Socket.prototype, 'connect');
    const service = install({
      relay: { url: 'wss://relay.example/' },
      granted: async () => true,
    });
    await service.restore();
    const { status, body } = await ask(stateGET, h.owner);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      available: true,
      enabled: false,
      running: false,
      problem: null,
      port: null,
      lan: [],
      tailnet: [],
      phones: [],
      relay: { enabled: false, state: 'off', desktopId: null },
    });
    // Choosing the relay while phone access is off connects nowhere either.
    await ask(statePUT, h.owner, 'PUT', { relayEnabled: true });
    expect((await ask(ticketPOST, h.owner, 'POST')).body.code).toBe(
      'phone_access_off',
    );
    expect(listen).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it.skipIf(!home)(
    'turn on, scan, open the app on the home network, then revoke',
    async () => {
      install({
        host: home?.address,
        interfaces: () => ({ home: [home] }) as never,
      });
      const on = await ask(statePUT, h.owner, 'PUT', { enabled: true });
      expect(on.body).toMatchObject({ enabled: true, running: true });
      const made = await ask(ticketPOST, h.owner, 'POST');
      expect(made.status).toBe(200);

      // The phone knows only what it scanned.
      const claims = readTicketUnverified(made.body.ticket);
      const dial = async () =>
        (
          await connectEndpoints({
            endpoints: ticketEndpoints(claims),
            pin: claims.pin,
          })
        ).socket as Socket;
      const paired = await send(await dial(), 'POST', '/api/mobile/pair', {
        body: { ticket: made.body.ticket, deviceName: 'Pixel' },
      });
      expect(paired.status).toBe(200);
      const token = /"accessToken":"([^"]+)"/.exec(paired.raw)?.[1];
      const opened = await send(await dial(), 'GET', '/api/mobile/hello', {
        token,
      });
      expect(opened.raw).toContain('from the app');
      // The app sees which phone it is and never its credential.
      expect(seen).toEqual([
        { url: '/api/mobile/hello', phone: 'Pixel', authorization: undefined },
      ]);

      expect(trusted).toEqual([false]);

      const [phone] = (await ask(stateGET, h.owner)).body.phones;
      expect(phone).toMatchObject({ name: 'Pixel' });
      expect(phone.lastSeenAt).toBeTruthy();
      const revoked = await ask(
        phoneDELETE,
        h.owner,
        'DELETE',
        undefined,
        phone.id,
      );
      expect(revoked.body.phones).toEqual([]);
      expect(
        (await send(await dial(), 'GET', '/api/mobile/hello', { token }))
          .status,
      ).toBe(401);
      expect(seen).toHaveLength(1);
      const again = await ask(
        phoneDELETE,
        h.owner,
        'DELETE',
        undefined,
        phone.id,
      );
      expect([again.status, again.body.code]).toEqual([404, 'phone_not_found']);
      // Neither secret is in the shell's own file or its log lines.
      const kept = readFileSync(settingsFile(), 'utf8') + lines.join();
      expect(kept).not.toContain(made.body.ticket);
      expect(kept).not.toContain(token);
    },
  );

  it('saves a tailnet name with no relay, and the ticket carries it', async () => {
    const service = install({
      host: undefined,
      interfaces: () => ({
        utun: [{ address: '100.64.0.7', internal: false }] as never,
      }),
    });
    await ask(statePUT, h.owner, 'PUT', { enabled: true });
    const bad = await ask(statePUT, h.owner, 'PUT', {
      tailnetHost: 'https://my-mac/',
    });
    expect([bad.status, bad.body.code]).toEqual([400, 'tailnet_host_invalid']);
    const { body } = await ask(statePUT, h.owner, 'PUT', {
      tailnetHost: ' My-Mac.example.ts.net ',
    });
    expect(body).toMatchObject({
      tailnetHost: 'my-mac.example.ts.net',
      relay: null,
    });
    const expected = [
      `https://my-mac.example.ts.net:${body.port}/`,
      `https://100.64.0.7:${body.port}/`,
    ];
    expect(body.tailnet).toEqual(expected);
    const { ticket } = (await ask(ticketPOST, h.owner, 'POST')).body;
    expect(ticketEndpoints(readTicketUnverified(ticket))).toEqual(expected);

    // The next start of the app restores it all, on the same port.
    await service.close();
    const next = install({ host: undefined, interfaces: () => ({}) });
    await next.restore();
    expect((await ask(stateGET, h.owner)).body).toMatchObject({
      running: true,
      port: body.port,
      tailnetHost: 'my-mac.example.ts.net',
    });
    expect(statSync(settingsFile()).mode & 0o777).toBe(0o600);
    const cleared = await ask(statePUT, h.owner, 'PUT', { tailnetHost: null });
    expect(cleared.body.tailnetHost).toBeNull();
    const off = await ask(statePUT, h.owner, 'PUT', { enabled: false });
    expect(off.body).toMatchObject({ running: false, port: null });
  });

  it('offers the relay only when it is configured and the account includes it', async () => {
    const grant = (...featureKeys: string[]) =>
      setFeatureGrantSource({ getGrants: async () => ({ featureKeys }) });
    const relay = { url: 'wss://127.0.0.1:1/' };
    const refused = async () => {
      expect((await ask(stateGET, h.owner)).body.relay).toBeNull();
      const { status, body } = await ask(statePUT, h.owner, 'PUT', {
        relayEnabled: true,
      });
      expect([status, body.code]).toEqual([409, 'relay_not_offered']);
    };
    grant(FEATURE_REMOTE_ACCESS);
    install({ granted: relayGrantedTo }); // granted, not configured
    await refused();
    install({ granted: relayGrantedTo, relay }); // configured, no source
    setFeatureGrantSource(undefined);
    await refused();
    grant('sync.devices'); // configured, another plan
    await refused();

    grant(FEATURE_REMOTE_ACCESS);
    const { body } = await ask(statePUT, h.owner, 'PUT', {
      enabled: true,
      relayEnabled: true,
    });
    // It cannot be reached here: a state, and phones at home are still served.
    expect(body).toMatchObject({ running: true, relay: { enabled: true } });
    expect(body.relay?.desktopId).toBeTruthy();
    await vi.waitFor(async () =>
      expect((await ask(stateGET, h.owner)).body.relay?.state).toBe('waiting'),
    );
    expect((await ask(retryPOST, h.owner, 'POST')).status).toBe(200);
    // While the lookup fails, the last answer stands.
    setFeatureGrantSource({
      getGrants: async () => {
        throw new Error('offline');
      },
    });
    expect((await ask(stateGET, h.owner)).body.relay?.enabled).toBe(true);
    grant();
    expect((await ask(stateGET, h.owner)).body).toMatchObject({
      running: true,
      relay: null,
    });
  });

  it('registers this computer before the first ticket, only while the relay is on', async () => {
    const grant = (...featureKeys: string[]) =>
      setFeatureGrantSource({ getGrants: async () => ({ featureKeys }) });
    const register = vi.fn(async (_key: { desktopId: string }) => {});
    grant(FEATURE_REMOTE_ACCESS);
    const service = install({
      granted: relayGrantedTo,
      relay: { url: 'wss://127.0.0.1:1/' },
      register,
      host: undefined,
      interfaces: () => ({
        en: [{ address: '192.168.1.20', internal: false }] as never,
      }),
    });
    // Phones at home need no service.
    await ask(statePUT, h.owner, 'PUT', { enabled: true });
    expect((await ask(ticketPOST, h.owner, 'POST')).status).toBe(200);
    expect(register).not.toHaveBeenCalled();

    const refusal = (code: string) =>
      Object.assign(new Error('refused'), { code });
    for (const [thrown, code, status] of [
      ['desktop_unavailable', 'desktop_elsewhere', 409],
      ['too_many_desktops', 'too_many_desktops', 409],
      ['not_included', 'relay_not_offered', 409],
      ['service_unreachable', 'not_registered', 503],
    ] as const) {
      register.mockRejectedValue(refusal(thrown));
      const on = await ask(statePUT, h.owner, 'PUT', { relayEnabled: true });
      expect(on.body.relay?.enabled).toBe(true);
      const refused = await ask(ticketPOST, h.owner, 'POST');
      expect([refused.status, refused.body.code]).toEqual([status, code]);
      expect(refused.body.ticket).toBeUndefined();
    }
    // Turning the relay off pairs at home again.
    await ask(statePUT, h.owner, 'PUT', { relayEnabled: false });
    expect((await ask(ticketPOST, h.owner, 'POST')).status).toBe(200);

    let done = () => {};
    register.mockReset().mockResolvedValue(undefined);
    await ask(statePUT, h.owner, 'PUT', { relayEnabled: true });
    register.mockImplementation(
      () => new Promise<void>((resolve) => (done = resolve)),
    );
    const before = register.mock.calls.length;
    let made: Awaited<ReturnType<typeof ask>> | undefined;
    const asked = ask(ticketPOST, h.owner, 'POST').then((got) => {
      made = got;
    });
    await vi.waitFor(() =>
      expect(register.mock.calls.length).toBeGreaterThan(before),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(made).toBeUndefined();
    done();
    await asked;
    expect(made?.status).toBe(200);
    register.mockReset().mockResolvedValue(undefined);
    const { desktopId } = (await ask(stateGET, h.owner)).body.relay ?? {};
    await service.accountChanged(h.owner.tenantId);
    await vi.waitFor(() =>
      expect(register.mock.calls[0]?.[0].desktopId).toBe(desktopId),
    );
    // Another account's plan has no relay: it is left, and nothing is sent.
    register.mockClear();
    grant();
    await service.accountChanged(h.owner.tenantId);
    expect((await ask(stateGET, h.owner)).body.relay).toBeNull();
    expect((await ask(ticketPOST, h.owner, 'POST')).status).toBe(200);
    expect(register).not.toHaveBeenCalled();
  });

  it('reads the relay from the environment', async () => {
    const warn = vi.fn();
    expect(await relayFromEnv({}, warn)).toBeUndefined();
    const url = 'wss://relay.example/';
    const env = { SMRT_APP_SHELL_RELAY_URL: url };
    expect(await relayFromEnv(env, warn)).toEqual({ url });
    const caFile = join(h.dir, 'ca.pem');
    writeFileSync(caFile, 'PEM');
    expect(
      await relayFromEnv({ ...env, SMRT_APP_SHELL_RELAY_CA_FILE: caFile }),
    ).toEqual({ url, ca: 'PEM' });
    await relayFromEnv(
      { ...env, SMRT_APP_SHELL_RELAY_CA_FILE: join(h.dir, 'none') },
      warn,
    );
    expect(warn).toHaveBeenCalledOnce();
  });

  it('a damaged file is a problem to show, never an error, and choosing again repairs the settings', async () => {
    await install().state('t');
    writeFileSync(settingsFile(), '{"v":1,', { mode: 0o600 });
    const service = install();
    await expect(service.restore()).resolves.toBeUndefined();
    expect((await ask(stateGET, h.owner)).body).toMatchObject({
      enabled: false,
      running: false,
      problem: 'settings_damaged',
    });
    const repaired = await ask(statePUT, h.owner, 'PUT', { enabled: true });
    expect(repaired.body).toMatchObject({ running: true, problem: null });
    await service.close();

    for (const [file, problem] of [
      ['lan-devices.json', 'phones_damaged'],
      ['lan-identity.json', 'identity_damaged'],
    ] as const) {
      const at = join(directory, file);
      const before = readdirSync(directory).includes(file)
        ? readFileSync(at, 'utf8')
        : null;
      writeFileSync(at, 'not json', { mode: 0o600 });
      const next = install();
      await expect(next.restore()).resolves.toBeUndefined();
      const { body } = await ask(stateGET, h.owner);
      expect(body).toMatchObject({ enabled: true, running: false, problem });
      // Left in place for the owner; mended, Retry starts it.
      expect(readFileSync(at, 'utf8')).toBe('not json');
      writeFileSync(at, before ?? '{"v":1,"devices":[]}', { mode: 0o600 });
      const retried = await ask(retryPOST, h.owner, 'POST');
      expect(retried.body).toMatchObject({ running: true, problem: null });
      await next.close();
    }
  });

  it('takes another port only while no phone knows this one', async () => {
    const taken = createServer();
    await new Promise<void>((done) => taken.listen(0, '127.0.0.1', done));
    const { port } = taken.address() as { port: number };
    try {
      const service = install({ port });
      const { body } = await ask(statePUT, h.owner, 'PUT', { enabled: true });
      expect(body.running).toBe(true);
      expect(body.port).not.toBe(port);
      await service.close();
      // A paired phone returns to the saved port: wait for it instead.
      writeFileSync(
        join(directory, 'lan-devices.json'),
        JSON.stringify({
          v: 1,
          devices: [
            {
              id: crypto.randomUUID(),
              name: 'Pixel',
              pairedAt: new Date().toISOString(),
              lastSeenAt: null,
              credentialHash: 'a'.repeat(64),
            },
          ],
        }),
        { mode: 0o600 },
      );
      const saved = JSON.parse(readFileSync(settingsFile(), 'utf8'));
      writeFileSync(settingsFile(), JSON.stringify({ ...saved, port }));
      const next = install();
      await next.restore();
      const blocked = await ask(stateGET, h.owner);
      expect(blocked.body).toMatchObject({
        running: false,
        problem: 'port_in_use',
        phones: [{ name: 'Pixel' }],
      });
      await new Promise((done) => taken.close(done));
      const { body: free } = await ask(retryPOST, h.owner, 'POST');
      expect(free).toMatchObject({ running: true, port });
    } finally {
      taken.close();
    }
  });

  it('is the owner’s alone, and refuses other bodies and servers without a handler', async () => {
    install({ handler: undefined });
    for (const [route, method] of [
      [stateGET, 'GET'],
      [statePUT, 'PUT'],
      [ticketPOST, 'POST'],
      [retryPOST, 'POST'],
      [phoneDELETE, 'DELETE'],
    ] as const) {
      const body = method === 'PUT' ? { enabled: true } : undefined;
      for (const [who, status] of [
        [null, 401],
        [h.member, 403],
        [h.stranger, 403],
      ] as const)
        expect((await ask(route, who, method, body, 'x')).status).toBe(status);
    }
    for (const body of [{}, { enabled: 'yes' }, { port: 1 }, { enabled: null }])
      expect((await ask(statePUT, h.owner, 'PUT', body)).status).toBe(400);
    const dev = await ask(statePUT, h.owner, 'PUT', { enabled: true });
    expect([dev.status, dev.body.code]).toEqual([503, 'unavailable']);
    expect((await ask(stateGET, h.owner)).body).toMatchObject({
      available: false,
      enabled: false,
    });
  });
});

describe('what a phone reaches', () => {
  /** Every address the shell serves, with a value for each parameter. */
  function addresses(dir = ROUTES, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) addresses(path, out);
      else if (/^\+(server\.ts|page\.svelte|page\.server\.ts)$/.test(name))
        out.push(
          `/${relative(ROUTES, dir)
            .split('/')
            .filter((part) => !part.startsWith('('))
            .map((part) => part.replace(/\[.*\]/, 'x'))
            .join('/')}`,
        );
    }
    return [...new Set(out)];
  }

  it('the listed pages of the shell; every other route answers a paired phone 404 before any handler runs', async () => {
    install();
    const { body } = await ask(statePUT, h.owner, 'PUT', { enabled: true });
    const service = services.at(-1) as PhoneAccessService;
    // Only the ticket's own address differs from the page's; pair for real.
    expect(body.port).toBeTruthy();
    await service.close();
    install({
      pages: PHONE_PAGES,
      host: undefined,
      interfaces: () => ({
        en: [{ address: '192.168.1.20', internal: false }] as never,
      }),
    });
    const on = (await ask(statePUT, h.owner, 'PUT', { enabled: true })).body;
    const { ticket } = (await ask(ticketPOST, h.owner, 'POST')).body;
    const { pin } = readTicketUnverified(ticket);
    const dial = () =>
      connectPinned({ host: '127.0.0.1', port: on.port as number, pin });
    const paired = await send(await dial(), 'POST', '/api/mobile/pair', {
      body: { ticket, deviceName: 'Pixel' },
    });
    const token = /"accessToken":"([^"]+)"/.exec(paired.raw)?.[1];

    const all = addresses();
    // The walk is real, and holds the owner-only and loopback-trusting ones.
    expect(all.length).toBeGreaterThan(60);
    expect(all).toEqual(
      expect.arrayContaining([
        '/',
        '/setup',
        '/mcp',
        '/api/_runtime/owner-link',
        '/api/shell/access',
        '/api/shell/phone-access',
        '/api/shell/phone-access/ticket',
        '/api/shell/backup/code',
        '/api/shell/approvals/x',
        '/api/shell/records/x',
        '/api/app/x',
        '/settings/phone-access',
      ]),
    );
    // Whatever is put under /api/mobile/ is reachable by a paired phone, so
    // adding a route there is a decision: review it, then pin it here.
    const served = all.filter((path) => path.startsWith('/api/mobile'));
    expect(served).toEqual(['/api/mobile/session']);
    // A list entry with a slash at its end opens everything below it.
    const listed = (path: string) =>
      PHONE_PAGES.some((page) =>
        page.length > 1 && page.endsWith('/')
          ? path.startsWith(page)
          : path === page,
      );
    // Each entry is there, and the phone opens `/` first.
    expect(PHONE_PAGES).toContain('/');
    for (const page of PHONE_PAGES.filter(
      (page) => !/^\/(_app\/|favicon)/.test(page),
    ))
      expect(
        all.some((path) =>
          page.length > 1 && page.endsWith('/')
            ? path.startsWith(page)
            : path === page,
        ),
        page,
      ).toBe(true);
    // Below a listed address a new route is reachable too: review, then pin.
    const pages = all.filter(listed).sort();
    expect(pages).toEqual([
      '/',
      '/api/assistant/status',
      '/api/assistant/threads',
      '/api/assistant/threads/x',
      '/api/assistant/turn',
      '/api/events',
      '/api/shell/approvals',
      '/api/shell/approvals/x',
      '/api/shell/attention',
      '/api/shell/changes',
      '/api/shell/changes/apply',
      '/api/shell/changes/cards/x',
      '/api/shell/changes/cards/x/comment',
      '/api/shell/changes/cards/x/remove',
      '/api/shell/changes/cards/x/remove-dependents',
      '/api/shell/changes/cards/x/restore',
      '/api/shell/changes/discard',
      '/api/shell/changes/preview',
      '/api/shell/changes/questions/x/answer',
      '/api/shell/changes/restore',
      '/api/shell/changes/undo',
      '/api/shell/describe',
      '/api/shell/help/context',
      '/api/shell/history',
      '/api/shell/invoice-drafts/x/x',
      '/api/shell/limit-notices',
      '/api/shell/records/x',
      '/api/shell/records/x/x',
      '/api/shell/reports/x',
      '/api/shell/reports/x/csv',
      '/api/shell/sales',
      '/api/shell/sales/x/post',
      '/api/shell/undo',
      '/api/shell/undo-to',
      '/approvals',
      '/attention',
      '/changes',
      '/help',
      '/help/x',
      '/history',
      '/m/x',
      '/m/x/new',
      '/m/x/x',
      '/m/x/x/issue',
      '/m/x/x/legacy-number',
      '/m/x/x/print',
      '/reports',
      '/reports/x',
    ]);
    for (const path of pages)
      expect(
        (await send(await dial(), 'GET', path, { token })).raw,
        path,
      ).toContain('from the app');
    expect(seen).toHaveLength(pages.length);
    seen = [];
    for (const path of [
      ...all.filter((path) => !served.includes(path) && !listed(path)),
      '/_app/x',
      '/api/mobile/../shell/phone-access',
      '/api/mobile/%2e%2e/mcp',
    ])
      for (const method of ['GET', 'POST']) {
        const reply = await send(await dial(), method, path, { token });
        expect(reply.status, `${method} ${path}`).toBe(404);
      }
    expect(seen).toEqual([]);
    // The same phone does reach the one served prefix.
    await send(await dial(), 'GET', '/api/mobile/x', { token });
    expect(seen).toHaveLength(1);
  });
});

describe('phone access tools', () => {
  const human = (who: Principal, more = {}): McpAppPrincipal => ({
    id: who.id,
    tenantId: who.tenantId,
    kind: 'human',
    ...more,
  });
  const names = phoneAccessMcpTools.map((tool) => tool.name);

  it('do what the routes do, but make no pairing ticket', async () => {
    install();
    const server = createShellMcpServer();
    const tool = async (name: string, args = {}) =>
      (await server.callTool({
        principal: human(h.owner),
        name,
        arguments: args,
      })) as { isError?: boolean; structuredContent: Record<string, unknown> };
    const set = await tool('app_setphoneaccess', {
      enabled: true,
      tailnetHost: 'my-mac',
    });
    expect(set.structuredContent).toMatchObject({ running: true });
    expect((await tool('app_getphoneaccess')).structuredContent).toEqual(
      (await ask(stateGET, h.owner)).body,
    );
    expect(
      (await tool('app_retryphoneaccess')).structuredContent,
    ).toMatchObject({ running: true });
    expect(
      await tool('app_setphoneaccess', { tailnetHost: 'a b' }),
    ).toMatchObject({
      isError: true,
      structuredContent: { code: 'tailnet_host_invalid' },
    });
    for (const args of [{ id: 'nope' }, {}])
      expect((await tool('app_revokephone', args)).isError).toBe(true);
    const listed = (await server.listTools({ principal: human(h.owner) })).map(
      ({ name }) => name,
    );
    expect(listed).toEqual(expect.arrayContaining(names));
    expect(listed.filter((name) => /ticket|pairing/.test(name))).toEqual([]);
  });

  it('are kept from the assistant, others and clients without the permission', async () => {
    install();
    const identity = { issuer: 'local-token', subject: h.owner.id };
    const server = createShellMcpServer();
    const denied: [typeof server, McpAppPrincipal | null][] = [
      [server, null],
      [server, human(h.member)],
      [server, human(h.owner, { kind: 'agent' })],
      [server, human(h.owner, { identity, scopes: ['assistant.customize'] })],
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
    const allowed = human(h.owner, {
      identity,
      scopes: [PHONE_ACCESS_PERMISSION],
    });
    expect(
      (await server.listTools({ principal: allowed })).map((t) => t.name),
    ).toEqual(expect.arrayContaining(names));
  });
});

describe('the hosted app', () => {
  let cloud: CloudHarness;
  beforeEach(async () => {
    cloud = await openCloudShell();
  });
  afterEach(() => cloud.close());

  it('has no phone access: no page, no menu entry, no route, no listener', async () => {
    const listen = vi.spyOn(Server.prototype, 'listen');
    await servePhones(handler as never);
    expect(listen).not.toHaveBeenCalled();
    expect(await (menuLoad as Handler)(event(null))).toMatchObject({
      phoneAccess: false,
    });
    for (const who of [null, cloud.a])
      await expect((pageLoad as Handler)(event(who))).rejects.toMatchObject({
        status: 404,
      });
    for (const [route, method, body] of [
      [stateGET, 'GET'],
      [statePUT, 'PUT', { enabled: true }],
      [ticketPOST, 'POST'],
      [retryPOST, 'POST'],
      [phoneDELETE, 'DELETE'],
    ] as const)
      expect((await ask(route, cloud.a, method, body, 'x')).status).toBe(404);
    const server = createShellMcpServer();
    const principal: McpAppPrincipal = {
      id: cloud.a.id,
      tenantId: cloud.a.tenantId,
      kind: 'human',
    };
    await withTenant({ tenantId: cloud.a.tenantId }, async () => {
      const tools = await server.listTools({ principal });
      const listed = tools.map((tool) => tool.name);
      expect(listed).toContain('app_describe');
      for (const { name } of phoneAccessMcpTools) {
        expect(listed).not.toContain(name);
        const outcome = await server
          .callTool({ principal, name, arguments: { enabled: true, id: 'x' } })
          .catch((error: unknown) => error);
        expect(JSON.stringify(outcome) + String(outcome), name).toMatch(
          /not available|not found|no tool|unknown tool/i,
        );
      }
    });
    expect(listen).not.toHaveBeenCalled();
  });
});

// The CLI cannot depend on smrt-features, so it states these itself.
it('reads the grants where smrt-features keeps them', () => {
  expect([
    GRANT_SOURCE_SLOT,
    BACKUP_VAULT_FEATURE,
    REMOTE_ACCESS_FEATURE,
  ]).toEqual([
    features.FEATURE_GRANT_SOURCE_SLOT_KEY,
    features.FEATURE_BACKUP_VAULT,
    features.FEATURE_REMOTE_ACCESS,
  ]);
});
