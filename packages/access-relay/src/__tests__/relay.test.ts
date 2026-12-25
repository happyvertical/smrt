import { randomBytes } from 'node:crypto';
import { type AddressInfo, connect, createServer, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { relayEndpoint } from '@happyvertical/smrt-connection-ticket';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  type AccessRelayKey,
  accessRelayKey,
  type DesktopControl,
  dialRelay,
  openDesktopControl,
  openDesktopStream,
  RELAY_CLOSE,
  RelayUnavailableError,
} from '../client.js';
import { ByteBudget, resolveLimits } from '../limits.js';
import { startAccessRelay } from '../node-server.js';
import { relayPathUrl, signControlChallenge } from '../protocol.js';
import {
  type AccessRelayEvent,
  createAccessRelay,
  type EntitlementDecision,
} from '../relay.js';
import { startTestRelay, type TestRelay, until } from './fixtures.js';

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const granted: EntitlementDecision = { granted: true, accountId: 'account-1' };

async function start(
  options: Partial<Parameters<typeof startTestRelay>[0]> = {},
): Promise<TestRelay> {
  const relay = await startTestRelay({
    entitlement: () => granted,
    ...options,
  });
  cleanups.push(() => relay.close());
  return relay;
}

const newKey = () => accessRelayKey(new Uint8Array(randomBytes(32)));

interface TestDesktop {
  key: AccessRelayKey;
  endpoint: string;
  control: DesktopControl;
  opened: string[];
  closed: number[];
  ready: () => boolean;
}

/** A desktop that echoes every stream unless told to do otherwise. */
async function desktop(
  relay: TestRelay,
  onOpen?: (stream: string, self: TestDesktop) => void,
  key?: AccessRelayKey,
): Promise<TestDesktop> {
  const ownKey = key ?? (await newKey());
  let ready = false;
  const self: TestDesktop = {
    key: ownKey,
    endpoint: relayEndpoint({
      relayUrl: relay.url,
      desktopId: ownKey.desktopId,
    }),
    opened: [],
    closed: [],
    ready: () => ready,
    control: openDesktopControl({
      relayUrl: relay.url,
      key: ownKey,
      ca: relay.ca,
      onReady: () => {
        ready = true;
      },
      onPong: () => {},
      onClose: (code) => {
        self.closed.push(code);
      },
      onOpen: (stream) => {
        self.opened.push(stream);
        if (onOpen) return onOpen(stream, self);
        void openDesktopStream({
          relayUrl: relay.url,
          desktopId: ownKey.desktopId,
          stream,
          ca: relay.ca,
        }).then((duplex) => {
          duplex.on('error', () => {});
          duplex.pipe(duplex);
        });
      },
    }),
  };
  cleanups.push(() => self.control.terminate());
  await until('the relay to answer', () => ready || self.closed.length > 0);
  return self;
}

async function phone(relay: TestRelay, endpoint: string): Promise<Duplex> {
  const stream = await dialRelay(endpoint, { ca: relay.ca });
  stream.on('error', () => {});
  cleanups.push(() => stream.destroy());
  return stream;
}

function read(stream: Duplex, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    stream.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= length) resolve(Buffer.concat(chunks));
    });
    stream.once('close', () => reject(new Error('closed')));
  });
}

/** The status and body of a refusal, as any phone sees it. */
function refusal(
  relay: TestRelay,
  url: string,
  headers: Record<string, string> = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { ca: relay.ca, headers });
    socket.on('error', () => {});
    socket.once('open', () => {
      socket.terminate();
      reject(new Error('it was accepted'));
    });
    socket.once('unexpected-response', (_request, response) => {
      let body = '';
      response.on('data', (chunk) => {
        body += chunk;
      });
      response.once('end', () => resolve(`${response.statusCode} ${body}`));
    });
  });
}

describe('forwarding', () => {
  it('forwards bytes both ways, in order, under backpressure', async () => {
    const events: AccessRelayEvent[] = [];
    const relay = await start({ onEvent: (event) => events.push(event) });
    const { endpoint } = await desktop(relay);
    const stream = await phone(relay, endpoint);
    const sent = randomBytes(3_000_000);
    const received = read(stream, sent.length);
    stream.write(sent);
    expect((await received).equals(sent)).toBe(true);
    stream.end();
    await until('the stream to close', () => relay.relay.stats().streams === 0);
    expect(
      events.find((event) => event.type === 'stream_closed'),
    ).toMatchObject({
      bytesFromPhone: sent.length,
      bytesFromDesktop: sent.length,
    });
  });

  it('ends the other side when one side ends', async () => {
    const relay = await start();
    const accepted: Duplex[] = [];
    const { endpoint } = await desktop(relay, (stream, self) => {
      void openDesktopStream({
        relayUrl: relay.url,
        desktopId: self.key.desktopId,
        stream,
        ca: relay.ca,
      }).then((duplex) => {
        duplex.on('error', () => {});
        duplex.resume();
        accepted.push(duplex);
      });
    });
    const first = await phone(relay, endpoint);
    await until('the desktop stream', () => accepted.length === 1);
    first.destroy();
    await until(
      'the desktop side to end',
      () => accepted[0]?.destroyed === true,
    );

    const second = await phone(relay, endpoint);
    second.resume();
    await until('the desktop stream', () => accepted.length === 2);
    accepted[1]?.end('last words');
    await until('the phone side to end', () => second.destroyed);
  });

  it('closes a stream that has been idle', async () => {
    const relay = await start({ accountLimits: { streamIdleMs: 100 } });
    const { endpoint } = await desktop(relay);
    const stream = await phone(relay, endpoint);
    stream.resume();
    await until('the idle stream to close', () => stream.destroyed);
    expect(relay.relay.stats().streams).toBe(0);
  });

  it('slows an account to its rate', async () => {
    const relay = await start({ accountLimits: { bytesPerSecond: 200_000 } });
    const { endpoint } = await desktop(relay);
    const stream = await phone(relay, endpoint);
    const sent = randomBytes(300_000);
    const received = read(stream, sent.length);
    const started = Date.now();
    stream.write(sent);
    // 300 kB each way is 600 kB: the first 200 kB are free, the rest wait.
    await received;
    expect(Date.now() - started).toBeGreaterThan(200);
  });
});

describe('an aborted dial', () => {
  /** Accepts connections and never says a word. */
  async function silentRelay() {
    const sockets: Socket[] = [];
    let open = 0;
    const server = createServer((socket) => {
      sockets.push(socket);
      open += 1;
      socket.on('error', () => {});
      socket.once('close', () => {
        open -= 1;
      });
      socket.resume();
    });
    await new Promise<void>((resolve) =>
      server.listen(0, 'localhost', resolve),
    );
    cleanups.push(() => {
      for (const socket of sockets) socket.destroy();
      server.close();
    });
    const { port } = server.address() as AddressInfo;
    return {
      url: `wss://localhost:${port}/`,
      seen: () => sockets.length,
      open: () => open,
    };
  }

  it('ends at once on both sides, and the connection with it', async () => {
    const silent = await silentRelay();
    const { desktopId } = await newKey();
    const dials = {
      phone: (signal: AbortSignal) =>
        dialRelay(relayEndpoint({ relayUrl: silent.url, desktopId }), {
          signal,
        }),
      desktop: (signal: AbortSignal) =>
        openDesktopStream({
          relayUrl: silent.url,
          desktopId,
          stream: 'token',
          signal,
        }),
    };
    let connections = 0;
    for (const [side, dial] of Object.entries(dials)) {
      const controller = new AbortController();
      const outcome = dial(controller.signal).then(
        () => 'opened',
        (error: unknown) => error,
      );
      connections += 1;
      await until(
        `the ${side} to connect`,
        () => silent.seen() === connections,
      );
      const reason = new Error('stopped');
      controller.abort(reason);
      expect(await outcome).toBe(reason);
      await until(`the ${side} to hang up`, () => silent.open() === 0, 2_000);
    }
  });

  it('never connects when it was aborted before', async () => {
    const silent = await silentRelay();
    const { desktopId } = await newKey();
    const reason = new Error('stopped');
    await expect(
      dialRelay(relayEndpoint({ relayUrl: silent.url, desktopId }), {
        signal: AbortSignal.abort(reason),
      }),
    ).rejects.toBe(reason);
    expect(silent.seen()).toBe(0);
  });

  it('leaves a stream that is already open alone', async () => {
    const relay = await start();
    const { endpoint } = await desktop(relay);
    const controller = new AbortController();
    const stream = await dialRelay(endpoint, {
      ca: relay.ca,
      signal: controller.signal,
    });
    cleanups.push(() => stream.destroy());
    controller.abort();
    stream.write('still here');
    expect(String(await read(stream, 10))).toBe('still here');
  });
});

describe('who a desktop is', () => {
  it('refuses a key that is not the one the id is the hash of', async () => {
    const relay = await start();
    const genuine = await newKey();
    const impostor = await newKey();
    const { closed } = await desktop(relay, undefined, {
      ...impostor,
      desktopId: genuine.desktopId,
    });
    expect(closed).toEqual([RELAY_CLOSE.unauthorized]);
    expect(relay.relay.stats().desktops).toBe(0);
  });

  it('refuses a signature made for another relay or another connection', async () => {
    const relay = await start();
    const key = await newKey();
    for (const change of [
      { relayUrl: 'wss://other.example/' },
      { nonce: randomBytes(32).toString('base64url') },
    ]) {
      const socket = new WebSocket(
        relayPathUrl(relay.url, key.desktopId, 'control'),
        { ca: relay.ca },
      );
      const code = await new Promise((resolve) => {
        socket.once('close', resolve);
        socket.once('message', (data) => {
          const { nonce } = JSON.parse(String(data));
          const challenge = {
            relayUrl: relay.url,
            desktopId: key.desktopId,
            nonce,
            ...change,
          };
          socket.send(
            JSON.stringify({
              type: 'authenticate',
              publicKey: key.publicKey,
              signature: signControlChallenge(challenge, key.privateKey),
            }),
          );
        });
      });
      expect(code).toBe(RELAY_CLOSE.unauthorized);
    }
  });

  it('never asks the host about a desktop that did not prove its key', async () => {
    const asked: string[] = [];
    const relay = await start({
      entitlement: (id) => {
        asked.push(id);
        return granted;
      },
    });
    const genuine = await newKey();
    await desktop(relay, undefined, {
      ...(await newKey()),
      desktopId: genuine.desktopId,
    });
    expect(asked).toEqual([]);
  });

  it('drops a desktop that does not authenticate in time', async () => {
    const relay = await start({ limits: { handshakeTimeoutMs: 50 } });
    const { desktopId } = await newKey();
    const socket = new WebSocket(
      relayPathUrl(relay.url, desktopId, 'control'),
      {
        ca: relay.ca,
      },
    );
    expect(await new Promise((resolve) => socket.once('close', resolve))).toBe(
      RELAY_CLOSE.timeout,
    );
  });

  it('gives the place to the newest connection of the same desktop', async () => {
    const relay = await start();
    const first = await desktop(relay);
    const second = await desktop(relay, undefined, first.key);
    await until('the old connection to close', () => first.closed.length > 0);
    expect(first.closed).toEqual([RELAY_CLOSE.replaced]);
    expect(second.ready()).toBe(true);
    expect(relay.relay.stats().desktops).toBe(1);
    await phone(relay, second.endpoint);
    expect(second.opened).toHaveLength(1);
  });
});

describe('entitlement', () => {
  it('refuses a desktop the host does not grant', async () => {
    const relay = await start({ entitlement: () => ({ granted: false }) });
    expect((await desktop(relay)).closed).toEqual([RELAY_CLOSE.notEntitled]);
  });

  it('disconnects the desktop and its streams when it is withdrawn, and refuses it after', async () => {
    let decision: EntitlementDecision = granted;
    const relay = await start({
      entitlement: () => decision,
      limits: { entitlementRecheckMs: 50 },
    });
    const first = await desktop(relay);
    const stream = await phone(relay, first.endpoint);
    stream.resume();
    decision = { granted: false };
    await until(
      'the desktop to be disconnected',
      () => first.closed.length > 0,
    );
    expect(first.closed).toEqual([RELAY_CLOSE.notEntitled]);
    await until('the stream to close', () => stream.destroyed);
    expect((await desktop(relay, undefined, first.key)).closed).toEqual([
      RELAY_CLOSE.notEntitled,
    ]);
    decision = granted;
    expect((await desktop(relay, undefined, first.key)).ready()).toBe(true);
  });

  it('can be applied at once by the host, for one account', async () => {
    const denied = new Set<string>();
    const accountOf = new Map<string, string>();
    const relay = await start({
      entitlement: (id) =>
        denied.has(id)
          ? { granted: false }
          : { granted: true, accountId: accountOf.get(id) ?? 'other' },
    });
    const a = await desktop(relay);
    const key = await newKey();
    accountOf.set(key.desktopId, 'account-b');
    const b = await desktop(relay, undefined, key);
    denied.add(a.key.desktopId);
    denied.add(b.key.desktopId);
    await relay.relay.recheck({ accountId: 'account-b' });
    await until('b to be disconnected', () => b.closed.length > 0);
    expect(a.closed).toEqual([]);
  });

  it('does not mistake a failing host for a refusal', async () => {
    let failing = true;
    const relay = await start({
      entitlement: async () => {
        if (failing) throw new Error('database down');
        return granted;
      },
      limits: { entitlementGraceMs: 200 },
    });
    expect((await desktop(relay)).closed).toEqual([RELAY_CLOSE.unavailable]);
    failing = false;
    const connected = await desktop(relay);
    failing = true;
    await relay.relay.recheck();
    expect(connected.closed).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await relay.relay.recheck();
    await until('the grace to end', () => connected.closed.length > 0);
    expect(connected.closed).toEqual([RELAY_CLOSE.unavailable]);
  });
});

describe('what an unauthenticated phone can cost', () => {
  it('gets the same answer for an unknown, an offline, a refused and a full desktop', async () => {
    const relay = await start({ accountLimits: { maxStreams: 1 } });
    const online = await desktop(relay);
    await phone(relay, online.endpoint);
    const unknown = await newKey();
    const offline = await desktop(relay);
    offline.control.terminate();
    await until('it to go offline', () => relay.relay.stats().desktops === 1);
    const declining = await start();
    const busy = await desktop(declining, (stream, self) =>
      self.control.decline(stream),
    );
    const answers = await Promise.all([
      refusal(relay, relayPathUrl(relay.url, unknown.desktopId, 'phone')),
      refusal(relay, relayPathUrl(relay.url, offline.key.desktopId, 'phone')),
      refusal(relay, relayPathUrl(relay.url, online.key.desktopId, 'phone')),
      refusal(relay, `${relay.url}v1/desktops/nonsense/phone`),
      refusal(
        declining,
        relayPathUrl(declining.url, busy.key.desktopId, 'phone'),
      ),
    ]);
    expect(new Set(answers)).toEqual(new Set(['404 {"error":"unavailable"}']));
    await expect(
      dialRelay(online.endpoint, { ca: relay.ca }),
    ).rejects.toBeInstanceOf(RelayUnavailableError);
  });

  it('is told nothing and holds nothing when the desktop does not pick up', async () => {
    const relay = await start({ limits: { dialTimeoutMs: 100 } });
    const silent = await desktop(relay, () => {});
    expect(
      await refusal(
        relay,
        relayPathUrl(relay.url, silent.key.desktopId, 'phone'),
      ),
    ).toBe('404 {"error":"unavailable"}');
    expect(relay.relay.stats().streams).toBe(0);
  });

  it('cannot make the desktop dial more often than its rate', async () => {
    const relay = await start({ accountLimits: { maxOpensPerMinute: 3 } });
    const target = await desktop(relay, (stream, self) =>
      self.control.decline(stream),
    );
    const url = relayPathUrl(relay.url, target.key.desktopId, 'phone');
    for (let i = 0; i < 10; i++) await refusal(relay, url);
    expect(target.opened).toHaveLength(3);
  });

  it('cannot pick up a stream itself, and a desktop can do so only once', async () => {
    const relay = await start();
    const other = await newKey();
    const target = await desktop(relay);
    await phone(relay, target.endpoint);
    const used = target.opened[0] as string;
    const url = relayPathUrl(relay.url, target.key.desktopId, 'stream');
    for (const [address, token] of [
      [url, used],
      [url, randomBytes(32).toString('base64url')],
      [relayPathUrl(relay.url, other.desktopId, 'stream'), used],
    ] as const)
      expect(
        await refusal(relay, address, { authorization: `Bearer ${token}` }),
      ).toBe('404 {"error":"unavailable"}');
    expect(await refusal(relay, url)).toBe('404 {"error":"unavailable"}');
  });

  it('is refused above the relay-wide socket limit', async () => {
    const relay = await start({ limits: { maxSockets: 1 } });
    const target = await desktop(relay);
    expect(
      await refusal(
        relay,
        relayPathUrl(relay.url, target.key.desktopId, 'phone'),
      ),
    ).toMatch(/^503 /);
  });

  it('cannot hold open more connections than the relay allows, even idle ones', async () => {
    const running = await startAccessRelay({
      url: 'wss://relay.example/',
      port: 0,
      host: '127.0.0.1',
      entitlement: () => granted,
      limits: { maxSockets: 1 },
    });
    cleanups.push(() => running.close());
    let taken = 0;
    const take = () => taken++;
    running.server.on('connection', take).on('drop', take);
    const idle: ReturnType<typeof connect>[] = [];
    cleanups.push(() => {
      for (const socket of idle) socket.destroy();
    });
    // In batches the listener's accept queue holds (128 on macOS): one burst
    // of them all overflows it, and the kernel resets more than the limit does.
    while (idle.length < 260) {
      for (let left = Math.min(64, 260 - idle.length); left > 0; left--)
        idle.push(connect(running.port, '127.0.0.1').on('error', () => {}));
      await until('the listener to take them', () => taken === idle.length);
    }
    await until(
      'the ones above the limit to be dropped',
      () => idle.filter((socket) => socket.closed).length === 3,
    );
  });

  it('is disconnected for a text message', async () => {
    const relay = await start();
    const target = await desktop(relay);
    const socket = new WebSocket(
      relayPathUrl(relay.url, target.key.desktopId, 'phone'),
      { ca: relay.ca },
    );
    socket.once('open', () => socket.send('text'));
    expect(await new Promise((resolve) => socket.once('close', resolve))).toBe(
      RELAY_CLOSE.badMessage,
    );
  });
});

describe('accounts and limits', () => {
  it('counts desktops per account', async () => {
    const relay = await start({ accountLimits: { maxDesktops: 1 } });
    await desktop(relay);
    expect((await desktop(relay)).closed).toEqual([RELAY_CLOSE.limit]);
  });

  it("takes an account's own limits from the host", async () => {
    const relay = await start({
      entitlement: () => ({ ...granted, limits: { maxDesktops: 2 } }),
      accountLimits: { maxDesktops: 1 },
    });
    await desktop(relay);
    expect((await desktop(relay)).ready()).toBe(true);
  });

  it('gives a stream back when it ends, so the limit is of simultaneous ones', async () => {
    const relay = await start({ accountLimits: { maxStreams: 1 } });
    const { endpoint } = await desktop(relay);
    for (let i = 0; i < 3; i++) {
      const stream = await phone(relay, endpoint);
      stream.destroy();
      await until('it to end', () => relay.relay.stats().streams === 0);
    }
  });

  it('refuses a limit that is not a positive integer and a URL that is not canonical', () => {
    expect(() => resolveLimits({ a: 1 }, { a: 0 })).toThrow(TypeError);
    expect(() => resolveLimits({ a: 1 }, { a: 1.5 })).toThrow(TypeError);
    for (const url of ['https://relay.example/', 'wss://relay.example'])
      expect(() =>
        createAccessRelay({ url, entitlement: () => granted }),
      ).toThrow(TypeError);
  });

  it('charges bytes at the rate and lets a second of it pass at once', () => {
    let now = 0;
    const budget = new ByteBudget(1_000, () => now);
    expect(budget.take(1_000)).toBe(0);
    expect(budget.take(500)).toBe(500);
    now = 500;
    expect(budget.take(100)).toBe(100);
    now = 10_000;
    expect(budget.take(1_000)).toBe(0);
  });
});

describe('connection health', () => {
  it('drops a desktop that stops answering pings', async () => {
    const relay = await start({ limits: { heartbeatMs: 60 } });
    const key = await newKey();
    const socket = new WebSocket(
      relayPathUrl(relay.url, key.desktopId, 'control'),
      { ca: relay.ca, autoPong: false },
    );
    socket.on('message', (data) => {
      const { type, nonce } = JSON.parse(String(data));
      if (type !== 'challenge') return;
      const challenge = {
        relayUrl: relay.url,
        desktopId: key.desktopId,
        nonce,
      };
      socket.send(
        JSON.stringify({
          type: 'authenticate',
          publicKey: key.publicKey,
          signature: signControlChallenge(challenge, key.privateKey),
        }),
      );
    });
    await new Promise((resolve) => socket.once('close', resolve));
    await until('it to be gone', () => relay.relay.stats().desktops === 0);
  });

  it('ends the streams of a desktop whose connection is cut, and carries on', async () => {
    const relay = await start();
    const lost = await desktop(relay);
    const stream = await phone(relay, lost.endpoint);
    stream.resume();
    lost.control.terminate();
    await until('the stream to close', () => stream.destroyed);
    expect(relay.relay.stats()).toMatchObject({ desktops: 0, streams: 0 });
    expect((await desktop(relay)).ready()).toBe(true);
  });

  it('tells desktops to come back when it stops', async () => {
    const relay = await start();
    const target = await desktop(relay);
    relay.relay.close();
    await until('the goodbye', () => target.closed.length > 0);
    expect(target.closed).toEqual([RELAY_CLOSE.goingAway]);
  });
});
