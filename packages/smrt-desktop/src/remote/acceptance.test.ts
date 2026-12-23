/**
 * The acceptance tests of smrt#6446, in one process: a real relay behind a TLS
 * terminator, the real LAN listener and a pinned client that reads a ticket.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { text } from 'node:stream/consumers';
import {
  dialRelay,
  openDesktopControl,
  openDesktopStream,
} from '@happyvertical/smrt-access-relay/client';
import { isLoopbackRequest } from '@happyvertical/smrt-app-runtime/sveltekit';
import {
  generateTicketIssuerKey,
  issueTicket,
  readTicketUnverified,
  ticketEndpoints,
} from '@happyvertical/smrt-connection-ticket';
import {
  connectEndpoints,
  connectPinned,
  PinMismatchError,
} from '@happyvertical/smrt-connection-ticket/node';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  startTestRelay,
  type TestRelay,
  until,
} from '../../../access-relay/src/__tests__/fixtures.js';
import { type LanIdentity, loadLanIdentity } from '../lan/identity.js';
import { type LanServer, startLanServer } from '../lan/server.js';
import { RELAYED_CLIENT_ADDRESS } from './bridge.js';
import {
  createRemoteAccess,
  type RemoteAccess,
  type RemoteAccessStatus,
} from './index.js';
import { remoteAccessKey } from './key.js';

let identity: LanIdentity;
let other: LanIdentity;

beforeAll(async () => {
  const load = async () =>
    loadLanIdentity({
      directory: await mkdtemp(join(tmpdir(), 'smrt-remote-')),
    });
  [identity, other] = await Promise.all([load(), load()]);
});

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

interface Seen {
  url?: string;
  /** adapter-node's `getClientAddress()`, expression for expression. */
  clientAddress: string | undefined;
  headers: IncomingMessage['headers'];
  body: string;
}

function clientAddress(req: IncomingMessage): string | undefined {
  return (
    req.connection?.remoteAddress ||
    (req.connection as { socket?: { remoteAddress?: string } })?.socket
      ?.remoteAddress ||
    req.socket?.remoteAddress
  );
}

interface Desktop {
  relay: TestRelay;
  lan: LanServer;
  remote: RemoteAccess;
  seen: Seen[];
  /** What the handler answers with. */
  answer: string;
  grant(granted: boolean): void;
  /** The ticket's endpoints: an address that does not answer, then the relay. */
  endpoints: string[];
}

async function desktop(
  options: { onStatus?: (status: RemoteAccessStatus) => void } = {},
): Promise<Desktop> {
  let granted = true;
  const relay = await startTestRelay({
    entitlement: () =>
      granted ? { granted, accountId: 'account-1' } : { granted },
  });
  cleanups.push(() => relay.close());
  const seen: Seen[] = [];
  const answer = `answer-${randomBytes(12).toString('hex')}`;
  const lan = await startLanServer({
    identity,
    host: '127.0.0.1',
    port: 0,
    handler: async (request, response) => {
      seen.push({
        url: request.url,
        clientAddress: clientAddress(request),
        headers: { ...request.headers },
        body: await text(request),
      });
      response.end(answer);
    },
  });
  cleanups.push(() => (lan.server.listening ? lan.close() : undefined));
  const remote = await createRemoteAccess({
    relay: relay.url,
    ca: relay.ca,
    identity,
    lan,
    onStatus: options.onStatus,
  });
  cleanups.push(() => remote.stop());

  const key = await generateTicketIssuerKey();
  const ticket = await issueTicket(
    {
      issuer: 'desktop',
      subject: 'phone',
      audience: 'desktop',
      // Port 1 on this machine: the home address, away from home.
      endpoints: ['https://127.0.0.1:1/', remote.endpoint as string],
      pin: identity.pin,
      scopes: ['pair'],
      lifetimeSeconds: 300,
    },
    key,
  );
  return {
    relay,
    lan,
    remote,
    seen,
    answer,
    grant: (value) => {
      granted = value;
    },
    endpoints: ticketEndpoints(readTicketUnverified(ticket)),
  };
}

async function connected(target: Desktop): Promise<void> {
  target.remote.start();
  await until(
    'the desktop to connect',
    () => target.remote.status().state === 'connected',
  );
}

/** One request over an open pinned connection. */
async function request(
  socket: Duplex,
  path: string,
  { headers = '', body = '' } = {},
): Promise<{ status: number; body: string }> {
  socket.write(
    `POST ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n${headers}` +
      `Content-Length: ${body.length}\r\n\r\n${body}`,
  );
  const reply = await text(socket);
  return {
    status: Number(/^HTTP\/1\.1 (\d{3})/.exec(reply)?.[1]),
    body: reply.slice(reply.indexOf('\r\n\r\n') + 4),
  };
}

async function viaTicket(
  target: Desktop,
  path: string,
  options?: { headers?: string; body?: string },
) {
  const { socket, endpoint } = await connectEndpoints({
    endpoints: target.endpoints,
    pin: identity.pin,
    dialRelay: (relay) => dialRelay(relay, { ca: target.relay.ca }),
  });
  return { ...(await request(socket, path, options)), endpoint };
}

async function viaLan(target: Desktop, path: string) {
  return request(
    await connectPinned({
      host: '127.0.0.1',
      port: target.lan.port,
      pin: identity.pin,
    }),
    path,
  );
}

describe('smrt#6446 acceptance', () => {
  it('a pinned client reaches an allowlisted route through the relay; another path gets a 404 before the handler runs', async () => {
    const target = await desktop();
    await connected(target);
    const reply = await viaTicket(target, '/api/mobile/session');
    expect(reply).toEqual({
      status: 200,
      body: expect.stringContaining(target.answer),
      endpoint: target.remote.endpoint,
    });
    expect(target.seen.map(({ url }) => url)).toEqual(['/api/mobile/session']);

    for (const path of [
      '/setup',
      '/',
      '/api/mobile/../setup',
      '/api/mobile/%2e%2e/owner',
    ])
      expect((await viaTicket(target, path)).status, path).toBe(404);
    expect(target.seen).toHaveLength(1);
  });

  it('a capture of every byte the relay forwarded shows no request or response content', async () => {
    const target = await desktop();
    await connected(target);
    const marker = `question-${randomBytes(12).toString('hex')}`;
    const reply = await viaTicket(target, '/api/mobile/ask', { body: marker });
    // Both markers did travel through the relay.
    expect(target.seen[0]?.body).toBe(marker);
    expect(reply.body).toContain(target.answer);
    const forwarded = target.relay.written();
    expect(forwarded.length).toBeGreaterThan(1_000);
    for (const secret of [
      marker,
      target.answer,
      '/api/mobile/ask',
      'HTTP/1.1 200',
    ])
      expect(forwarded.includes(secret), secret).toBe(false);

    // The same capture does show content that is sent without the inner TLS,
    // so its silence above means something.
    const relay = await startTestRelay({
      entitlement: () => ({ granted: true, accountId: 'account-1' }),
    });
    cleanups.push(() => relay.close());
    const key = await remoteAccessKey(identity);
    let ready = false;
    const control = openDesktopControl({
      relayUrl: relay.url,
      key,
      ca: relay.ca,
      onReady: () => {
        ready = true;
      },
      onPong: () => {},
      onClose: () => {},
      onOpen: (stream) => {
        void openDesktopStream({
          relayUrl: relay.url,
          desktopId: key.desktopId,
          stream,
          ca: relay.ca,
        }).then((duplex) =>
          duplex.once('data', () => duplex.end(target.answer)),
        );
      },
    });
    cleanups.push(() => control.terminate());
    await until('the control connection', () => ready);
    const bare = await dialRelay(
      `relay+${relay.url}v1/desktops/${key.desktopId}`,
      { ca: relay.ca },
    );
    bare.write(marker);
    expect(await text(bare)).toBe(target.answer);
    await until('the marker', () => relay.written().includes(marker));
    expect(relay.written().includes(target.answer)).toBe(true);
  });

  it('a relay that answers with its own key fails the pin, and the client refuses before it sends anything', async () => {
    const target = await desktop();
    // Everything of the desktop but its LAN key: the relay in the middle.
    const received: string[] = [];
    const impostor = await startLanServer({
      identity: other,
      host: '127.0.0.1',
      port: 0,
      handler: (incoming, response) => {
        received.push(incoming.url ?? '');
        response.end();
      },
    });
    cleanups.push(() => impostor.close());
    const stream = connect(impostor.port, '127.0.0.1');
    await expect(
      connectPinned({ stream, pin: identity.pin }),
    ).rejects.toBeInstanceOf(PinMismatchError);

    // The same through a real relay: an install with another key behind it.
    const intruder = await createRemoteAccess({
      relay: target.relay.url,
      ca: target.relay.ca,
      identity: other,
      lan: impostor,
    });
    cleanups.push(() => intruder.stop());
    intruder.start();
    await until(
      'the intruder to connect',
      () => intruder.status().state === 'connected',
    );
    const error = await connectEndpoints({
      endpoints: [intruder.endpoint as string],
      pin: identity.pin,
      dialRelay: (relay) => dialRelay(relay, { ca: target.relay.ca }),
    }).catch((reason: unknown) => reason);
    expect(error).toMatchObject({
      failures: [{ error: expect.any(PinMismatchError) }],
    });
    expect(received).toEqual([]);
  });

  it('with the entitlement withdrawn the relay refuses the desktop, and LAN access still works', async () => {
    const statuses: RemoteAccessStatus[] = [];
    const target = await desktop({ onStatus: (s) => statuses.push(s) });
    await connected(target);
    target.grant(false);
    await target.relay.relay.recheck();
    await until(
      'the refusal',
      () => target.remote.status().state === 'refused',
    );
    expect(target.remote.status()).toMatchObject({ reason: 'entitlement' });
    // Trying again is refused again.
    target.remote.retryNow();
    await until(
      'the second refusal',
      () => statuses.filter(({ state }) => state === 'refused').length === 2,
    );
    await expect(viaTicket(target, '/api/mobile/session')).rejects.toThrow();
    expect((await viaLan(target, '/api/mobile/session')).status).toBe(200);
    // Granted again, it works again without anyone at the desktop.
    target.grant(true);
    target.remote.retryNow();
    await until(
      'the desktop to return',
      () => target.remote.status().state === 'connected',
    );
    expect((await viaTicket(target, '/api/mobile/session')).status).toBe(200);
  });

  it('the desktop reconnects by itself after a dropped connection', async () => {
    const statuses: RemoteAccessStatus[] = [];
    const target = await desktop({ onStatus: (s) => statuses.push(s) });
    await connected(target);
    target.relay.setReachable(false);
    target.relay.cut();
    await until('two failed attempts', () => {
      const waits = statuses.filter(({ state }) => state === 'waiting');
      return waits.length >= 2;
    });
    // Remote access being down does not touch the LAN.
    expect((await viaLan(target, '/api/mobile/session')).status).toBe(200);
    target.relay.setReachable(true);
    await until(
      'the desktop to return',
      () => target.remote.status().state === 'connected',
      15_000,
    );
    expect((await viaTicket(target, '/api/mobile/session')).status).toBe(200);
  });
});

describe('a relayed request', () => {
  it('never looks like loopback, whatever the phone claims', async () => {
    vi.stubEnv('ADDRESS_HEADER', 'True-Client-IP');
    const target = await desktop();
    await connected(target);
    await viaTicket(target, '/api/mobile/session', {
      headers:
        'X-Forwarded-For: 127.0.0.1\r\nForwarded: for=127.0.0.1\r\nX-Real-IP: ::1\r\nTrue-Client-IP: 127.0.0.1\r\n',
    });
    const [seen] = target.seen;
    expect(seen?.clientAddress).toBe(RELAYED_CLIENT_ADDRESS);
    for (const name of [
      'x-forwarded-for',
      'forwarded',
      'x-real-ip',
      'true-client-ip',
    ])
      expect(seen?.headers[name], name).toBeUndefined();
    // Even with the loopback ORIGIN the wrapper sets.
    expect(
      isLoopbackRequest({
        url: new URL('http://127.0.0.1:3000/api/mobile/session'),
        getClientAddress: () => seen?.clientAddress as string,
      }),
    ).toBe(false);
  });

  it('is dropped with every other one when remote access is stopped', async () => {
    const target = await desktop();
    await connected(target);
    const { socket } = await connectEndpoints({
      endpoints: target.endpoints,
      pin: identity.pin,
      dialRelay: (relay) => dialRelay(relay, { ca: target.relay.ca }),
    });
    socket.on('error', () => {});
    socket.resume();
    target.remote.stop();
    await until('the phone to be dropped', () => socket.destroyed);
    await until(
      'the relay to forget the desktop',
      () => target.relay.relay.stats().desktops === 0,
    );
    expect((await viaLan(target, '/api/mobile/session')).status).toBe(200);
  });

  it('does not outlive the LAN listener', async () => {
    const target = await desktop();
    await connected(target);
    const { socket } = await connectEndpoints({
      endpoints: target.endpoints,
      pin: identity.pin,
      dialRelay: (relay) => dialRelay(relay, { ca: target.relay.ca }),
    });
    socket.on('error', () => {});
    socket.resume();
    await target.lan.close();
    await until('the phone to be dropped', () => socket.destroyed);
    // A desktop that no longer listens declines at once.
    await expect(
      dialRelay(target.remote.endpoint as string, { ca: target.relay.ca }),
    ).rejects.toMatchObject({ code: 'relay_unavailable' });
  });
});
