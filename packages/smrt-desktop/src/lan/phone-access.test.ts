import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { connect } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  readTicketUnverified,
  ticketEndpoints,
} from '@happyvertical/smrt-connection-ticket';
import {
  connectPinned,
  PinMismatchError,
} from '@happyvertical/smrt-connection-ticket/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAN_DEVICES_FILENAME, type PairedDevice } from './devices.js';
import { isTailnetAddress } from './endpoints.js';
import {
  LAN_PAIRING_PATH,
  type LanPairingResponse,
  pairedDeviceOf,
  RELAYED_CLIENT_ADDRESS,
} from './gate.js';
import {
  createPhoneAccess,
  type PhoneAccess,
  type PhoneAccessOptions,
} from './phone-access.js';
import type { LanRequestHandler } from './server.js';

interface Seen {
  url?: string;
  remoteAddress?: string;
  headers: IncomingMessage['headers'];
  device?: PairedDevice;
}

let directory: string;
let seen: Seen[];
const opened: PhoneAccess[] = [];

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'smrt-phone-access-'));
  seen = [];
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(opened.splice(0).map((access) => access.stop()));
});

const recording: LanRequestHandler = (request, response) => {
  seen.push({
    url: request.url,
    remoteAddress: request.socket.remoteAddress,
    headers: { ...request.headers },
    device: pairedDeviceOf(request),
  });
  response.end('handled');
};

async function open(
  options: Partial<PhoneAccessOptions> = {},
): Promise<PhoneAccess> {
  const access = await createPhoneAccess({
    directory,
    handler: recording,
    port: 0,
    host: '127.0.0.1',
    ...options,
  });
  opened.push(access);
  return access;
}

interface Reply {
  status: number;
  json: any;
  text: string;
  raw: string;
}

/** One HTTP/1.1 request over a connection pinned to the desktop's key. */
async function send(
  access: PhoneAccess,
  method: string,
  target: string,
  options: {
    headers?: Record<string, string>;
    body?: string;
    host?: string;
    pin?: string;
  } = {},
): Promise<Reply> {
  const status = access.status();
  if (!status) throw new Error('phone access is off');
  const socket = await connectPinned({
    host: options.host ?? '127.0.0.1',
    port: status.port,
    pin: options.pin ?? status.pin,
  });
  const body = options.body ?? '';
  const lines = Object.entries({
    Host: 'desktop.lan',
    Connection: 'close',
    ...(body ? { 'Content-Length': String(Buffer.byteLength(body)) } : {}),
    ...options.headers,
  }).map(([name, value]) => `${name}: ${value}\r\n`);
  socket.write(`${method} ${target} HTTP/1.1\r\n${lines.join('')}\r\n${body}`);
  const chunks: Buffer[] = [];
  for await (const chunk of socket) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  const text = raw.slice(raw.indexOf('\r\n\r\n') + 4);
  let json: unknown;
  try {
    json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    // Not JSON.
  }
  return {
    status: Number(/^HTTP\/1\.1 (\d{3})/.exec(raw)?.[1]),
    json,
    text,
    raw,
  };
}

const redeem = (access: PhoneAccess, ticket: string, deviceName = 'Pixel') =>
  send(access, 'POST', LAN_PAIRING_PATH, {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket, deviceName }),
  });

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const endpoints = ['https://192.168.1.20:47110/'];

async function pairPhone(
  access: PhoneAccess,
  name?: string,
): Promise<LanPairingResponse> {
  const { ticket } = await access.createPairingTicket({ endpoints });
  const reply = await redeem(access, ticket, name);
  expect(reply.status).toBe(200);
  return reply.json;
}

describe('bundled phones', () => {
  it('keeps device authentication separate from app sessions and legacy routes across restart', async () => {
    const bearerFor = vi.fn(() => 'owner-token');
    const pairPath = '/api/mobile/connection';
    const operation = '/api/mobile/operation';
    const options = {
      bearerFor,
      bundledRoutes: [pairPath, operation],
      pages: ['/legacy'],
    };
    const access = await open(options);
    await access.start();
    const legacy = await pairPhone(access);
    const { ticket } = await access.createPairingTicket({ endpoints });
    const paired = await send(access, 'POST', LAN_PAIRING_PATH, {
      body: JSON.stringify({ ticket, mode: 'bundled' }),
    });
    expect(paired.status).toBe(200);
    const device = {
      'X-Smrt-Mobile-Device': `Bearer ${paired.json.accessToken}`,
    };

    expect(
      (
        await send(access, 'GET', operation, {
          headers: bearer(legacy.accessToken),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await send(access, 'GET', operation, {
          headers: { 'X-Smrt-Mobile-Device': `Bearer ${legacy.accessToken}` },
        })
      ).status,
    ).toBe(401);
    expect(
      (await send(access, 'GET', '/legacy', { headers: device })).status,
    ).toBe(404);
    expect(
      (
        await send(access, 'GET', '/legacy', {
          headers: bearer(paired.json.accessToken),
        })
      ).status,
    ).toBe(401);
    expect(
      (await send(access, 'POST', '/api/mobile/other', { headers: device }))
        .status,
    ).toBe(404);
    expect(
      (
        await send(access, 'POST', '/api/mobile/%6fperation', {
          headers: device,
        })
      ).status,
    ).toBe(404);
    expect(
      (await send(access, 'POST', `${operation}/`, { headers: device })).status,
    ).toBe(404);
    expect(seen).toHaveLength(0);
    expect(bearerFor).not.toHaveBeenCalled();

    expect(
      (
        await send(access, 'GET', pairPath, {
          headers: { ...device, Cookie: 'smrt=forged' },
        })
      ).status,
    ).toBe(200);
    expect(seen[0]?.headers).not.toHaveProperty('authorization');
    expect(seen[0]?.headers).not.toHaveProperty('cookie');
    expect(seen[0]?.headers).not.toHaveProperty('x-smrt-mobile-device');
    expect(seen[0]?.device).toBeUndefined();

    await access.stop();
    const restarted = await open(options);
    await restarted.start();
    expect(
      (
        await send(restarted, 'POST', `${operation}?id=one`, {
          headers: { ...device, ...bearer('app-session') },
        })
      ).status,
    ).toBe(200);
    expect(seen[1]?.headers.authorization).toBe('Bearer app-session');
    expect(seen[1]?.url).toBe(`${operation}?id=one`);
    expect(bearerFor).not.toHaveBeenCalled();

    await restarted.revokeDevice(paired.json.device.id);
    const revoked = await send(restarted, 'POST', operation, {
      headers: device,
    });
    expect(revoked.status).toBe(401);
    expect(revoked.raw).toContain('x-smrt-phone-pairing: none');
    expect(seen).toHaveLength(2);
  });
});

describe('phone access', () => {
  it('keeps who showed the code with the phone, also after a restart, and tells the phone nothing', async () => {
    const pairedBy = { userId: 'user-1', tenantId: 'tenant-1' };
    const access = await open();
    await access.start();
    const issued = await access.createPairingTicket({ endpoints, pairedBy });
    expect(JSON.stringify(readTicketUnverified(issued.ticket))).not.toMatch(
      /user-1|tenant-1/,
    );
    const reply = await redeem(access, issued.ticket, 'Pixel');
    expect(JSON.stringify(reply.json)).not.toMatch(/user-1|tenant-1/);
    await send(access, 'GET', '/api/mobile/session', {
      headers: bearer(reply.json.accessToken),
    });
    expect(seen[0]?.device?.pairedBy).toEqual(pairedBy);
    await access.stop();
    expect((await open()).listDevices()[0]?.pairedBy).toEqual(pairedBy);
  });

  it('pairs a phone from a ticket and serves it from then on, also after a restart', async () => {
    const access = await open();
    const status = await access.start();
    const issued = await access.createPairingTicket({ endpoints });
    // The phone learns the pin from the ticket, and connects with it.
    const claims = readTicketUnverified(issued.ticket);
    expect(claims.pin).toBe(status.pin);
    expect(ticketEndpoints(claims)).toEqual(endpoints);

    const reply = await redeem(access, issued.ticket, 'Ana’s phone');
    expect(reply.status).toBe(200);
    const paired: LanPairingResponse = reply.json;
    expect(paired.tokenType).toBe('Bearer');
    expect(paired).not.toHaveProperty('expiresAt');
    expect(seen).toHaveLength(0);
    expect(access.listDevices()).toEqual([
      {
        ...paired.device,
        name: 'Ana’s phone',
        lastSeenAt: null,
        pairedBy: null,
      },
    ]);

    const headers = bearer(paired.accessToken);
    const served = await send(access, 'GET', '/api/mobile/session', {
      headers,
    });
    expect(served.status).toBe(200);
    expect(seen[0]?.device?.id).toBe(paired.device.id);
    expect(access.listDevices()[0]?.lastSeenAt).not.toBeNull();

    await access.stop();
    const restarted = await open();
    expect((await restarted.start()).pin).toBe(status.pin);
    expect(
      (await send(restarted, 'GET', '/api/mobile/session', { headers })).status,
    ).toBe(200);
  });

  it('answers 401 to an unpaired client before the handler runs', async () => {
    const access = await open();
    await access.start();
    for (const [headers, code] of [
      [{}, 'missing_bearer_token'],
      [{ Cookie: 'sid=owner-session' }, 'missing_bearer_token'],
      [{ Authorization: 'Basic abc' }, 'missing_bearer_token'],
      [bearer(crypto.randomUUID()), 'invalid_bearer_token'],
      [bearer(`smrt_phone_${'A'.repeat(43)}`), 'invalid_bearer_token'],
    ] as const) {
      for (const target of ['/api/mobile/session', '/api/mobile/p%61ir']) {
        const reply = await send(access, 'GET', target, {
          headers: { ...headers },
        });
        expect(reply.status).toBe(401);
        expect(reply.json.code).toBe(code);
      }
    }
    expect(seen).toHaveLength(0);
  });

  it('answers 404 outside the allowlist before the handler runs, for a paired phone too', async () => {
    const access = await open();
    await access.start();
    const { accessToken } = await pairPhone(access);
    for (const target of [
      '/',
      '/setup',
      '/api/_runtime/mcp-credentials',
      '/api/mobile/../setup',
      '/api/mobile/%2e%2e/setup',
    ]) {
      for (const headers of [{}, bearer(accessToken)]) {
        expect((await send(access, 'GET', target, { headers })).status).toBe(
          404,
        );
      }
    }
    expect(seen).toHaveLength(0);
  });

  it('refuses a revoked phone on its next request and leaves the others', async () => {
    const access = await open();
    await access.start();
    const lost = await pairPhone(access, 'Lost');
    const kept = await pairPhone(access, 'Kept');
    expect(await access.revokeDevice(lost.device.id)).toBe(true);
    const refused = await send(access, 'GET', '/api/mobile/session', {
      headers: bearer(lost.accessToken),
    });
    expect(refused.status).toBe(401);
    expect(refused.json.code).toBe('invalid_bearer_token');
    expect(seen).toHaveLength(0);
    expect(
      (
        await send(access, 'GET', '/api/mobile/session', {
          headers: bearer(kept.accessToken),
        })
      ).status,
    ).toBe(200);
    expect(access.listDevices().map((device) => device.name)).toEqual(['Kept']);
  });

  it('ends the open requests of a phone when it is revoked', async () => {
    let streaming = () => {};
    const started = new Promise<void>((resolve) => {
      streaming = resolve;
    });
    const access = await open({
      handler: (_request, response) => {
        response.write('event');
        streaming();
      },
    });
    await access.start();
    const { accessToken, device } = await pairPhone(access);
    const stream = send(access, 'GET', '/api/mobile/events', {
      headers: bearer(accessToken),
    }).catch(() => undefined);
    await started;
    await access.revokeDevice(device.id);
    // Would never settle while the stream stayed open.
    await stream;
  });

  it('refuses a replayed, an expired and a foreign ticket, and pairs nothing', async () => {
    let now = Date.now();
    const access = await open({ now: () => now });
    await access.start();
    const used = await access.createPairingTicket({ endpoints });
    expect((await redeem(access, used.ticket)).status).toBe(200);
    const replay = await redeem(access, used.ticket);
    expect([replay.status, replay.json.code]).toEqual([
      401,
      'pairing_ticket_used',
    ]);

    const late = await access.createPairingTicket({ endpoints });
    now += 306_000;
    const expired = await redeem(access, late.ticket);
    expect([expired.status, expired.json.code]).toEqual([
      401,
      'pairing_ticket_expired',
    ]);

    const elsewhere = await open({
      directory: await mkdtemp(join(tmpdir(), 'smrt-phone-other-')),
      now: () => now,
    });
    await elsewhere.start();
    const foreign = await elsewhere.createPairingTicket({ endpoints });
    const refused = await redeem(access, foreign.ticket);
    expect([refused.status, refused.json.code]).toEqual([
      401,
      'pairing_ticket_invalid',
    ]);
    // A ticket is not a credential, and a credential is not a ticket.
    const asBearer = await send(access, 'GET', '/api/mobile/session', {
      headers: bearer(foreign.ticket),
    });
    expect(asBearer.status).toBe(401);
    expect(access.listDevices()).toHaveLength(1);
    expect(seen).toHaveLength(0);
  });

  it('answers bad pairing requests itself', async () => {
    const access = await open();
    await access.start();
    expect((await send(access, 'GET', LAN_PAIRING_PATH)).status).toBe(405);
    for (const body of ['', '{', 'null', '{"ticket":1}']) {
      expect(
        (await send(access, 'POST', LAN_PAIRING_PATH, { body })).status,
      ).toBe(400);
    }
    expect((await redeem(access, 'x'.repeat(20_000))).status).toBe(413);
    expect((await redeem(access, 'not.a.ticket')).status).toBe(401);
    expect(seen).toHaveLength(0);
  });

  it('is refused by a phone that pins another key, before the ticket is sent', async () => {
    const access = await open();
    await access.start();
    await expect(
      send(access, 'POST', LAN_PAIRING_PATH, { pin: 'A'.repeat(43) }),
    ).rejects.toBeInstanceOf(PinMismatchError);
  });

  it('never shows the handler a loopback peer, the phone credential or a cookie', async () => {
    const access = await open();
    await access.start();
    const { accessToken } = await pairPhone(access);
    // This connection comes from 127.0.0.1, as a relay client's would.
    await send(access, 'GET', '/api/mobile/session', {
      headers: {
        ...bearer(accessToken),
        Cookie: 'sid=owner-session',
        'X-Forwarded-For': '127.0.0.1',
      },
    });
    expect(seen[0]?.remoteAddress).toBe(RELAYED_CLIENT_ADDRESS);
    expect(seen[0]?.headers.authorization).toBeUndefined();
    expect(seen[0]?.headers.cookie).toBeUndefined();
    expect(seen[0]?.headers['x-forwarded-for']).toBeUndefined();
  });

  it("shows the app its own origin, so SvelteKit accepts a phone's uploads", async () => {
    vi.stubEnv('ORIGIN', 'http://127.0.0.1:3000/');
    // SvelteKit's `is_csrf_forbidden` for a request without a JSON body.
    const origins: unknown[] = [];
    const access = await open({
      handler: (request, response) => {
        origins.push(request.headers.origin);
        response.statusCode =
          request.headers.origin === 'http://127.0.0.1:3000' ? 200 : 403;
        response.end();
      },
    });
    await access.start();
    const { accessToken } = await pairPhone(access);
    const upload = (headers: Record<string, string>) =>
      send(access, 'POST', '/api/mobile/captures', {
        headers: { 'Content-Type': 'multipart/form-data', ...headers },
        body: 'photo',
      });
    expect((await upload(bearer(accessToken))).status).toBe(200);
    expect(
      (await upload({ ...bearer(accessToken), Origin: 'https://evil.test' }))
        .status,
    ).toBe(200);
    // Only the credential buys that: the claim alone reaches nothing.
    expect((await upload({ Origin: 'http://127.0.0.1:3000' })).status).toBe(
      401,
    );
    expect(origins).toHaveLength(2);

    vi.stubEnv('ORIGIN', undefined);
    const named = await open({
      directory: await mkdtemp(join(tmpdir(), 'smrt-phone-other-')),
      appOrigin: 'https://app.test',
    });
    await named.start();
    await send(named, 'GET', '/api/mobile/session', {
      headers: bearer((await pairPhone(named)).accessToken),
    });
    expect(seen[0]?.headers.origin).toBe('https://app.test');
  });

  const external = Object.values(networkInterfaces())
    .flat()
    .filter((info) => info && !info.internal && info.family === 'IPv4')
    .map((info) => info?.address as string);
  const lanAddress = external.find((address) => !isTailnetAddress(address));
  const tailnetAddress = external.find(isTailnetAddress);

  it.runIf(tailnetAddress)(
    'serves a phone on a real tailnet interface when no address is given',
    async () => {
      const access = await open({ host: undefined });
      const status = await access.start();
      expect(status.tailnet).toContain(
        `https://${tailnetAddress}:${status.port}/`,
      );
      const { accessToken } = await pairPhone(access);
      const reply = await send(access, 'GET', '/api/mobile/session', {
        host: tailnetAddress,
        headers: bearer(accessToken),
      });
      expect(reply.status).toBe(200);
      expect(seen[0]?.remoteAddress).toContain(tailnetAddress);
    },
  );

  it.runIf(lanAddress)(
    'shows the handler the LAN address of a client on a real interface, and names it in tickets',
    async () => {
      const access = await open({ host: lanAddress });
      const { port } = await access.start();
      const { ticket, endpoints: own } = await access.createPairingTicket();
      expect(own).toEqual([`https://${lanAddress}:${port}/`]);
      const paired = await send(access, 'POST', LAN_PAIRING_PATH, {
        host: lanAddress,
        body: JSON.stringify({ ticket }),
      });
      expect(paired.json.device.name).toBe('Phone');
      await send(access, 'GET', '/api/mobile/session', {
        host: lanAddress,
        headers: bearer(paired.json.accessToken),
      });
      expect(seen[0]?.remoteAddress).toBe(lanAddress);
    },
  );

  it('hands the app its own session for the phone, or answers 503 while there is none', async () => {
    let session: string | null = null;
    const asked: PairedDevice[] = [];
    const access = await open({
      bearerFor: async (device) => {
        asked.push(device);
        return session;
      },
    });
    await access.start();
    const { accessToken, device } = await pairPhone(access);
    const get = () =>
      send(access, 'GET', '/api/mobile/session', {
        headers: bearer(accessToken),
      });
    const waiting = await get();
    expect([waiting.status, waiting.json.code]).toEqual([503, 'app_not_ready']);
    expect(seen).toHaveLength(0);

    session = 'app-session';
    expect((await get()).status).toBe(200);
    expect(seen[0]?.headers.authorization).toBe('Bearer app-session');
    expect(asked[0]?.id).toBe(device.id);
  });

  it('refuses a phone revoked while the app looked up its session', async () => {
    let access: PhoneAccess;
    const bearerFor = async (device: PairedDevice) => {
      await access.revokeDevice(device.id);
      return 'app-session';
    };
    access = await open({ bearerFor });
    await access.start();
    const { accessToken } = await pairPhone(access);
    const reply = await send(access, 'GET', '/api/mobile/session', {
      headers: bearer(accessToken),
    });
    expect(reply.status).toBe(401);
    expect(seen).toHaveLength(0);
  });

  it('listens only between start and stop, and cancels open tickets on stop', async () => {
    const access = await open();
    expect(access.status()).toBeNull();
    expect(access.listener()).toBeNull();
    expect(await readdir(directory)).toEqual([]);
    await expect(access.createPairingTicket()).rejects.toMatchObject({
      code: 'phone_access_off',
    });

    const [first, second] = await Promise.all([access.start(), access.start()]);
    expect(second).toEqual(first);
    const listener = access.listener();
    expect(listener?.identity.pin).toBe(first.pin);
    expect(listener?.lan.server.listening).toBe(true);
    const { device } = await pairPhone(access);
    const unused = await access.createPairingTicket({ endpoints });
    await access.stop();
    await access.stop();
    expect(access.status()).toBeNull();
    expect(access.listener()).toBeNull();
    expect(listener?.lan.server.listening).toBe(false);
    await expect(
      new Promise((resolve, reject) => {
        connect(first.port, '127.0.0.1')
          .once('connect', resolve)
          .once('error', reject);
      }),
    ).rejects.toMatchObject({ code: 'ECONNREFUSED' });

    // The owner can still see and revoke phones while access is off.
    expect(access.listDevices().map(({ id }) => id)).toEqual([device.id]);
    expect(await access.revokeDevice(device.id)).toBe(true);
    await access.start();
    expect((await redeem(access, unused.ticket)).json.code).toBe(
      'pairing_ticket_invalid',
    );
  });

  it('says so when there is no address to put in a ticket', async () => {
    const access = await open();
    await access.start();
    // Bound to loopback only, so no interface address reaches it.
    await expect(access.createPairingTicket()).rejects.toMatchObject({
      code: 'no_endpoint',
    });
  });

  it('refuses to open with a damaged list of phones', async () => {
    await writeFile(join(directory, LAN_DEVICES_FILENAME), '{', {
      mode: 0o600,
    });
    await expect(open()).rejects.toMatchObject({
      code: 'lan_devices_unusable',
    });
  });
});
