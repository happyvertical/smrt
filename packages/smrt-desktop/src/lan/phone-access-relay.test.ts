/**
 * The gate through a real relay, and phone access as one switch for its three
 * ways in (smrt#6446, smrt#6447).
 */
import { mkdtemp } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { connect, Socket } from 'node:net';
import { type NetworkInterfaceInfo, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { text } from 'node:stream/consumers';
import { dialRelay } from '@happyvertical/smrt-access-relay/client';
import { isLoopbackRequest } from '@happyvertical/smrt-app-runtime/sveltekit';
import {
  readTicketUnverified,
  ticketEndpoints,
} from '@happyvertical/smrt-connection-ticket';
import {
  connectEndpoints,
  connectPinned,
} from '@happyvertical/smrt-connection-ticket/node';
import { afterEach, describe, expect, it } from 'vitest';
import {
  startTestRelay,
  type TestRelay,
  until,
} from '../../../access-relay/src/__tests__/fixtures.js';
import { LAN_PAIRING_PATH, RELAYED_CLIENT_ADDRESS } from './gate.js';
import {
  createPhoneAccess,
  type PhoneAccess,
  type PhoneAccessOptions,
  type PhoneAccessStatus,
} from './phone-access.js';

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

interface World {
  relay: TestRelay;
  access: PhoneAccess;
  /** Requests that reached the app's handler. */
  seen: IncomingMessage[];
  statuses: Array<PhoneAccessStatus | null>;
  grant(granted: boolean): void;
}

async function world(
  options: Partial<PhoneAccessOptions> = {},
): Promise<World> {
  let granted = true;
  const relay = await startTestRelay({
    entitlement: () =>
      granted ? { granted, accountId: 'account-1' } : { granted },
  });
  cleanups.push(() => relay.close());
  const seen: IncomingMessage[] = [];
  const statuses: World['statuses'] = [];
  const access = await createPhoneAccess({
    directory: await mkdtemp(join(tmpdir(), 'smrt-phone-relay-')),
    handler: (request, response) => {
      seen.push(request);
      // An open stream, like server-sent events, or a short answer.
      if (request.url === '/api/mobile/events') response.write('event');
      else response.end('handled');
    },
    port: 0,
    host: '127.0.0.1',
    relay: { url: relay.url, ca: relay.ca },
    relayGranted: true,
    remoteEnabled: true,
    onStatus: (status) => statuses.push(status),
    ...options,
  });
  cleanups.push(() => access.stop());
  return {
    relay,
    access,
    seen,
    statuses,
    grant: (value) => {
      granted = value;
    },
  };
}

const relayState = ({ access }: World) => access.status()?.relay.state;
const connected = (target: World) =>
  until('the relay', () => relayState(target) === 'connected');

type Way = 'relay' | 'lan';

async function open(target: World, way: Way): Promise<Duplex> {
  const status = target.access.status() as PhoneAccessStatus;
  if (way === 'lan')
    return connectPinned({
      host: '127.0.0.1',
      port: status.port,
      pin: status.pin,
    });
  const { ticket } = await target.access.createPairingTicket();
  const endpoints = ticketEndpoints(readTicketUnverified(ticket));
  return connectPinned({
    stream: await dialRelay(endpoints.at(-1) as string, {
      ca: target.relay.ca,
    }),
    pin: status.pin,
  });
}

function write(socket: Duplex, path: string, token?: string, body = ''): void {
  socket.write(
    `${body ? 'POST' : 'GET'} ${path} HTTP/1.1\r\nHost: desktop\r\n` +
      `Connection: close\r\nContent-Length: ${body.length}\r\n` +
      `${token ? `Authorization: Bearer ${token}\r\n` : ''}\r\n${body}`,
  );
}

async function send(
  target: World,
  way: Way,
  path: string,
  token?: string,
  body?: string,
): Promise<{ status: number; body: string }> {
  const socket = await open(target, way);
  write(socket, path, token, body);
  const reply = await text(socket);
  return {
    status: Number(/^HTTP\/1\.1 (\d{3})/.exec(reply)?.[1]),
    body: reply.slice(reply.indexOf('\r\n\r\n') + 4),
  };
}

async function pair(target: World, way: Way) {
  // The listener is on loopback here, which no ticket names by itself.
  const { ticket } = await target.access.createPairingTicket(
    way === 'lan' ? { endpoints: ['https://192.0.2.20/'] } : {},
  );
  const reply = await send(
    target,
    way,
    LAN_PAIRING_PATH,
    undefined,
    JSON.stringify({ ticket, deviceName: 'Phone' }),
  );
  const json = /\{.*\}/s.exec(reply.body)?.[0] ?? '{}';
  return { ticket, status: reply.status, ...JSON.parse(json) };
}

/** Our sockets that are open now: to the relay, or of the LAN listener. */
function openSockets(target: World, lanPort: number): number {
  const relayPort = Number(new URL(target.relay.url).port);
  return (process as unknown as { _getActiveHandles(): unknown[] })
    ._getActiveHandles()
    .filter(
      (handle) =>
        handle instanceof Socket &&
        !handle.destroyed &&
        (handle.remotePort === relayPort || handle.localPort === lanPort),
    ).length;
}

describe('through the relay', () => {
  it('an unpaired client gets a 401 before the handler runs', async () => {
    const target = await world();
    await target.access.start();
    await connected(target);
    for (const token of [undefined, `smrt_phone_${'A'.repeat(43)}`]) {
      const reply = await send(target, 'relay', '/api/mobile/session', token);
      expect(reply.status).toBe(401);
    }
    expect(target.seen).toHaveLength(0);
  });

  it('a phone pairs once with its ticket, then reaches an allowlisted route and no other', async () => {
    const target = await world();
    await target.access.start();
    await connected(target);
    const paired = await pair(target, 'relay');
    expect(paired.status).toBe(200);
    expect(target.access.listDevices()).toHaveLength(1);
    const replay = await send(
      target,
      'relay',
      LAN_PAIRING_PATH,
      undefined,
      JSON.stringify({ ticket: paired.ticket }),
    );
    expect(replay.status).toBe(401);
    expect(replay.body).toContain('pairing_ticket_used');
    expect(target.access.listDevices()).toHaveLength(1);
    expect(target.seen).toHaveLength(0);

    const { accessToken } = paired;
    for (const path of ['/setup', '/', '/api/mobile/../setup'])
      expect(
        (await send(target, 'relay', path, accessToken)).status,
        path,
      ).toBe(404);
    expect(target.seen).toHaveLength(0);

    // The credential from the relay is the one for the home network too.
    for (const way of ['relay', 'lan'] as const)
      expect(
        (await send(target, way, '/api/mobile/session', accessToken)).status,
      ).toBe(200);
    expect(target.seen).toHaveLength(2);
    for (const request of target.seen) {
      expect(request.socket.remoteAddress).toBe(RELAYED_CLIENT_ADDRESS);
      expect(
        isLoopbackRequest({
          url: new URL('http://127.0.0.1:3000/api/mobile/session'),
          getClientAddress: () => request.socket.remoteAddress as string,
        }),
      ).toBe(false);
    }
  });

  it('a revoked phone is refused on every endpoint and its open streams end', async () => {
    const target = await world();
    await target.access.start();
    await connected(target);
    const lost = await pair(target, 'lan');
    const kept = await pair(target, 'lan');
    const streams = await Promise.all(
      [
        ['relay', lost],
        ['lan', lost],
        ['relay', kept],
      ].map(async ([way, phone]) => {
        const socket = await open(target, way as Way);
        socket.on('error', () => {});
        socket.resume();
        write(socket, '/api/mobile/events', phone.accessToken);
        return socket;
      }),
    );
    await until('the streams', () => target.seen.length === 3);
    expect(streams.map((stream) => stream.destroyed)).toEqual([
      false,
      false,
      false,
    ]);

    expect(await target.access.revokeDevice(lost.device.id)).toBe(true);
    await until(
      'the streams of the lost phone to end',
      () => !!streams[0]?.destroyed && !!streams[1]?.destroyed,
    );
    expect(streams[2]?.destroyed).toBe(false);
    for (const way of ['relay', 'lan'] as const) {
      const path = '/api/mobile/session';
      expect((await send(target, way, path, lost.accessToken)).status).toBe(
        401,
      );
      expect((await send(target, way, path, kept.accessToken)).status).toBe(
        200,
      );
    }
    expect(target.seen).toHaveLength(5);
  });
});

describe('the switch', () => {
  it('connects out only with a relay that is configured, granted and enabled', async () => {
    for (const options of [
      { relay: undefined },
      { relayGranted: false },
      { remoteEnabled: false },
      { relayGranted: undefined, remoteEnabled: undefined },
    ]) {
      const target = await world(options);
      const status = await target.access.start();
      expect(status.relay).toEqual({ state: 'off' });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(target.relay.relay.stats().desktops).toBe(0);
      expect(openSockets(target, status.port)).toBe(0);
      expect((await send(target, 'lan', '/api/mobile/x')).status).toBe(401);
    }
    const none = await world({ relay: undefined });
    expect(none.access.relayOffered()).toBe(false);
    expect(await none.access.relayDesktopId()).toBeNull();
  });

  it('joins and leaves the relay without touching the local network', async () => {
    const target = await world({ remoteEnabled: false });
    const { access } = target;
    const { port } = await access.start();
    const phone = await pair(target, 'lan');
    const stream = await open(target, 'lan');
    stream.on('error', () => {});
    stream.resume();
    write(stream, '/api/mobile/events', phone.accessToken);
    await until('the stream', () => target.seen.length === 1);

    await access.configure({ remoteEnabled: true });
    await connected(target);
    expect(
      (await send(target, 'relay', '/api/mobile/x', phone.accessToken)).status,
    ).toBe(200);
    await access.configure({ relayGranted: false });
    expect(access.relayOffered()).toBe(false);
    expect(relayState(target)).toBe('off');
    await until(
      'the relay to forget the desktop',
      () => target.relay.relay.stats().desktops === 0,
    );
    expect(access.status()?.port).toBe(port);
    expect(stream.destroyed).toBe(false);
    expect(access.settings()).toEqual({
      remoteEnabled: true,
      relayGranted: false,
      tailnetHost: null,
    });
    expect(target.statuses.map((status) => status?.relay.state)).toEqual(
      expect.arrayContaining(['off', 'connecting', 'connected']),
    );
  });

  it('leaves nothing open when it is turned off, and works again after', async () => {
    const target = await world();
    const { access, relay } = target;
    const { port } = await access.start();
    await connected(target);
    const phone = await pair(target, 'relay');
    const stream = await open(target, 'relay');
    stream.on('error', () => {});
    stream.resume();
    write(stream, '/api/mobile/events', phone.accessToken);
    await until('the stream', () => target.seen.length === 1);
    expect(openSockets(target, port)).toBeGreaterThan(0);

    await access.stop();
    expect(access.status()).toBeNull();
    expect(target.statuses.at(-1)).toBeNull();
    await until('the phone to be dropped', () => stream.destroyed);
    await until('every socket to close', () => openSockets(target, port) === 0);
    await expect(
      new Promise((resolve, reject) => {
        connect(port, '127.0.0.1')
          .once('connect', resolve)
          .once('error', reject);
      }),
    ).rejects.toMatchObject({ code: 'ECONNREFUSED' });
    // Longer than the first wait before a retry.
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(relay.relay.stats().desktops).toBe(0);
    expect(openSockets(target, port)).toBe(0);

    await access.start();
    await connected(target);
    expect(
      (await send(target, 'relay', '/api/mobile/x', phone.accessToken)).status,
    ).toBe(200);
  });

  it('serves the local network while the relay refuses or cannot be reached', async () => {
    const target = await world();
    target.grant(false);
    await target.access.start();
    await until('the refusal', () => relayState(target) === 'refused');
    expect(target.access.status()?.relay).toMatchObject({
      reason: 'entitlement',
    });
    const phone = await pair(target, 'lan');
    expect(phone.status).toBe(200);
    target.grant(true);
    await target.access.retryRelay();
    await connected(target);

    target.relay.setReachable(false);
    target.relay.cut();
    await until('the loss', () => relayState(target) === 'waiting');
    expect(
      (await send(target, 'lan', '/api/mobile/x', phone.accessToken)).status,
    ).toBe(200);

    // No trailing slash: a mistake in the product's configuration.
    const broken = await world({ relay: { url: 'wss://relay.example' } });
    expect((await broken.access.start()).relay).toEqual({ state: 'failed' });
    expect((await pair(broken, 'lan')).status).toBe(200);
  });
});

describe('a ticket for all three ways in', () => {
  const address = (value: string) =>
    ({ address: value, family: 'IPv4', internal: false }) as
      | NetworkInterfaceInfo
      | undefined as NetworkInterfaceInfo;

  it('carries local network, tailnet and relay in that order, and leads a phone away from home to the desktop', async () => {
    // Test addresses that answer nobody.
    const target = await world({
      host: undefined,
      tailnetHost: 'My-Mac.example.ts.net.',
      interfaces: () => ({
        utun4: [address('100.101.102.103')],
        en0: [address('192.0.2.20')],
      }),
    });
    const { access } = target;
    const id = await access.relayDesktopId();
    const { port, pin, lan, tailnet } = await access.start();
    expect(lan).toEqual([`https://192.0.2.20:${port}/`]);
    expect(tailnet).toEqual([
      `https://my-mac.example.ts.net:${port}/`,
      `https://100.101.102.103:${port}/`,
    ]);
    const issued = await access.createPairingTicket();
    const relay = `relay+${target.relay.url}v1/desktops/${id}`;
    const claims = readTicketUnverified(issued.ticket);
    expect(ticketEndpoints(claims)).toEqual([...lan, ...tailnet, relay]);
    expect(issued.endpoints).toEqual(ticketEndpoints(claims));
    expect(claims.pin).toBe(pin);

    await connected(target);
    const { socket, endpoint } = await connectEndpoints({
      endpoints: [lan[0] as string, issued.endpoints.at(-1) as string],
      pin: claims.pin,
      timeoutMs: 500,
      dialRelay: (to) => dialRelay(to, { ca: target.relay.ca }),
    });
    expect(endpoint).toBe(relay);
    write(
      socket,
      LAN_PAIRING_PATH,
      undefined,
      JSON.stringify({ ticket: issued.ticket }),
    );
    expect(await text(socket)).toContain('"accessToken"');
  });

  it('works for a tailnet with no relay, and refuses what is not a name', async () => {
    const target = await world({
      relay: undefined,
      remoteEnabled: false,
      host: undefined,
      interfaces: () => ({}),
    });
    const { access } = target;
    const { port } = await access.start();
    await expect(access.createPairingTicket()).rejects.toMatchObject({
      code: 'no_endpoint',
    });
    await access.configure({ tailnetHost: 'my-mac' });
    expect((await access.createPairingTicket()).endpoints).toEqual([
      `https://my-mac:${port}/`,
    ]);
    await expect(
      access.configure({ tailnetHost: 'https://my-mac/', remoteEnabled: true }),
    ).rejects.toMatchObject({ code: 'tailnet_host_invalid' });
    expect(access.settings()).toMatchObject({
      tailnetHost: 'my-mac',
      remoteEnabled: false,
    });
    await access.configure({ tailnetHost: ' ' });
    expect(access.status()?.tailnet).toEqual([]);
  });
});
