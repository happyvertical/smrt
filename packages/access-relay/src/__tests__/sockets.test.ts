/**
 * How the relay cleans up its sockets when a side leaves early, sends a frame
 * that is not valid or stops answering. A WebSocket library would answer for
 * the peer, so most peers here write to the relay's plain HTTP port directly.
 */
import { randomBytes } from 'node:crypto';
import { type IncomingMessage, Server } from 'node:http';
import { type AddressInfo, connect, Socket } from 'node:net';
import { createServer as createTlsServer, type TLSSocket } from 'node:tls';
import { relayEndpoint } from '@happyvertical/smrt-connection-ticket';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import {
  type AccessRelayKey,
  accessRelayKey,
  dialRelay,
  openDesktopControl,
  openDesktopStream,
  RELAY_CLOSE,
} from '../client.js';
import {
  type RunningAccessRelay,
  type StartAccessRelayOptions,
  startAccessRelay,
} from '../node-server.js';
import { signControlChallenge } from '../protocol.js';
import type { AccessRelay } from '../relay.js';
import { localhostCertificate, startTestRelay, until } from './fixtures.js';

const RELAY_URL = 'wss://relay.example/';
/** A close code on the wire: an unmasked close frame with two bytes. */
const closeFrame = (code: number) =>
  Buffer.from([0x88, 0x02, code >> 8, code & 0xff]);
/** A text frame without a mask, which no client may send. */
const MALFORMED = Buffer.from([0x81, 0x00]);

/** The header of a client's binary message of 1 MiB, with a mask of zeros. */
const LARGE_HEADER = Buffer.from([
  0x82, 0xff, 0, 0, 0, 0, 0, 0x10, 0, 0, 0, 0, 0, 0,
]);
/** A frame of a client, with a mask of zeros. */
const frame = (first: number, payload: string) =>
  Buffer.concat([
    Buffer.from([first, 0x80 | payload.length, 0, 0, 0, 0]),
    Buffer.from(payload),
  ]);

const cleanups: Array<() => unknown> = [];
const uncaught: unknown[] = [];
const collect = (error: unknown) => uncaught.push(error);
beforeEach(() => {
  uncaught.length = 0;
  process.on('uncaughtException', collect);
});
afterEach(async () => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  process.off('uncaughtException', collect);
  // Socket errors are handled where they happen.
  expect(uncaught).toEqual([]);
});

async function start(
  options: Partial<StartAccessRelayOptions> = {},
): Promise<RunningAccessRelay> {
  const running = await startAccessRelay({
    url: RELAY_URL,
    port: 0,
    host: '127.0.0.1',
    entitlement: () => ({ granted: true, accountId: 'account-1' }),
    ...options,
  });
  cleanups.push(() => running.close());
  return running;
}

const newKey = () => accessRelayKey(new Uint8Array(randomBytes(32)));

interface Raw {
  socket: Socket;
  /** Everything received. */
  received: () => Buffer;
  /** The status of the answer, once there is one. */
  status: () => number | undefined;
  closed: () => boolean;
}

const handshake = () => ({
  'Sec-WebSocket-Version': '13',
  'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
});

/** An upgrade request written by hand; nothing answers the relay's frames. */
function raw(
  port: number,
  path: string,
  headers: Record<string, string> = handshake(),
  after: Buffer = Buffer.alloc(0),
): Raw {
  const socket = connect({ port, host: '127.0.0.1', allowHalfOpen: true });
  const chunks: Buffer[] = [];
  let closed = false;
  socket.on('error', () => {});
  socket.on('data', (chunk) => chunks.push(chunk));
  // The relay closed it. By itself this side would stay half open.
  socket.once('end', () => socket.destroy());
  socket.once('close', () => {
    closed = true;
  });
  const lines = Object.entries({
    Host: 'relay.example',
    Connection: 'Upgrade',
    Upgrade: 'websocket',
    ...headers,
  }).map(([name, value]) => `${name}: ${value}`);
  socket.write(
    Buffer.concat([
      Buffer.from(`GET ${path} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`),
      after,
    ]),
  );
  cleanups.push(() => socket.destroy());
  return {
    socket,
    received: () => Buffer.concat(chunks),
    status: () => {
      const line = /^HTTP\/1\.1 (\d{3})/.exec(String(Buffer.concat(chunks)));
      return line ? Number(line[1]) : undefined;
    },
    closed: () => closed,
  };
}

const route = (key: AccessRelayKey, name: string) =>
  `/v1/desktops/${key.desktopId}/${name}`;

interface Desktop {
  key: AccessRelayKey;
  control: WebSocket;
  opened: string[];
  ready: () => boolean;
}

/** A desktop that authenticates and then only lists what it is told. */
async function desktop(port: number, key?: AccessRelayKey): Promise<Desktop> {
  const ownKey = key ?? (await newKey());
  const control = new WebSocket(
    `ws://127.0.0.1:${port}${route(ownKey, 'control')}`,
  );
  let ready = false;
  const opened: string[] = [];
  control.on('error', () => {});
  control.on('message', (data) => {
    const message = JSON.parse(String(data));
    if (message.type === 'challenge')
      control.send(
        JSON.stringify({
          type: 'authenticate',
          publicKey: ownKey.publicKey,
          signature: signControlChallenge(
            {
              relayUrl: RELAY_URL,
              desktopId: ownKey.desktopId,
              nonce: message.nonce,
            },
            ownKey.privateKey,
          ),
        }),
      );
    else if (message.type === 'ready') ready = true;
    else if (message.type === 'open') opened.push(message.stream);
  });
  cleanups.push(() => control.terminate());
  await until('the desktop to be ready', () => ready);
  return { key: ownKey, control, opened, ready: () => ready };
}

const bearer = (token: string | undefined) => ({
  ...handshake(),
  Authorization: `Bearer ${token}`,
});

/** A phone and the desktop side of its stream, both open. */
async function joined(
  port: number,
  target: Desktop,
): Promise<{ phone: WebSocket; side: WebSocket }> {
  const announced = target.opened.length;
  const phone = new WebSocket(
    `ws://127.0.0.1:${port}${route(target.key, 'phone')}`,
  );
  phone.on('error', () => {});
  cleanups.push(() => phone.terminate());
  await until('the phone to be announced', () => {
    return target.opened.length > announced;
  });
  const side = new WebSocket(
    `ws://127.0.0.1:${port}${route(target.key, 'stream')}`,
    { headers: { Authorization: `Bearer ${target.opened[announced]}` } },
  );
  side.on('error', () => {});
  cleanups.push(() => side.terminate());
  await until(
    'both sides to open',
    () =>
      phone.readyState === WebSocket.OPEN && side.readyState === WebSocket.OPEN,
  );
  return { phone, side };
}

/** The relay still takes a desktop and carries a phone's bytes to it. */
async function expectService(port: number): Promise<void> {
  const { phone, side } = await joined(port, await desktop(port));
  const received = new Promise((resolve) => side.once('message', resolve));
  phone.send(Buffer.from('still here'));
  expect(String(await received)).toBe('still here');
}

describe('a phone that cannot be joined', () => {
  it('is refused before its desktop is told, the same for every desktop id', async () => {
    const { port, relay } = await start({
      accountLimits: { maxOpensPerMinute: 1 },
    });
    const target = await desktop(port);
    const unknown = await newKey();
    const { 'Sec-WebSocket-Key': key, ...noKey } = handshake();
    const refused: Record<string, string>[] = [
      noKey,
      { ...noKey, 'Sec-WebSocket-Key': 'short' },
      { 'Sec-WebSocket-Key': key },
      { ...handshake(), 'Sec-WebSocket-Version': '12' },
      { ...handshake(), 'Sec-WebSocket-Protocol': ',,' },
      { ...handshake(), Upgrade: 'h2c' },
    ];
    for (const headers of refused) {
      const answers: string[] = [];
      for (const desktopKey of [target.key, unknown]) {
        const phone = raw(port, route(desktopKey, 'phone'), headers);
        await until('the refusal', phone.closed, 1_000);
        expect(phone.status()).toBe(400);
        answers.push(String(phone.received()));
      }
      expect(answers[0]).toBe(answers[1]);
    }
    expect(target.opened).toEqual([]);
    expect(relay.stats()).toEqual({ desktops: 1, streams: 0, sockets: 1 });
    // They did not use up the desktop's rate either.
    await joined(port, target);
  });

  it('is let go at once when it hangs up while it waits', async () => {
    const { port, relay } = await start();
    const target = await desktop(port);
    const phone = raw(port, route(target.key, 'phone'));
    await until('the announcement', () => target.opened.length === 1);
    phone.socket.end();
    await until('its stream to end', () => relay.stats().streams === 0, 1_000);
    const late = raw(
      port,
      route(target.key, 'stream'),
      bearer(target.opened[0]),
      MALFORMED,
    );
    await until('the desktop side to close', late.closed, 1_000);
    expect(relay.stats()).toEqual({ desktops: 1, streams: 0, sockets: 1 });
    await expectService(port);
  });

  it.each([
    ['breaks the protocol at once', MALFORMED],
    ['sends nothing', Buffer.alloc(0)],
  ])('ends the desktop side too, when that %s', async (_name, after) => {
    const running = await start();
    const { port, relay } = running;
    const target = await desktop(port);
    // The phone's connection breaks in the moment its desktop picks it up.
    let waiting: { destroy(): unknown } | undefined;
    running.server.prependListener('upgrade', (request, socket) => {
      if (request.url === route(target.key, 'phone')) waiting = socket;
      else if (request.url === route(target.key, 'stream')) waiting?.destroy();
    });
    const phone = raw(port, route(target.key, 'phone'));
    await until('the announcement', () => target.opened.length === 1);
    const late = raw(
      port,
      route(target.key, 'stream'),
      bearer(target.opened[0]),
      after,
    );
    await until(
      'both sides to close',
      () => phone.closed() && late.closed(),
      1_000,
    );
    // Not even an open stream that is then closed: there was nothing to join.
    expect(late.received().includes(closeFrame(RELAY_CLOSE.normal))).toBe(
      false,
    );
    expect(relay.stats()).toEqual({ desktops: 1, streams: 0, sockets: 1 });
    await expectService(port);
  });

  it('is handled the same behind a listener that passes upgrades on', async () => {
    // A host with a listener of its own may hold back the first bytes and
    // close a connection when the count of streams falls as it is handled.
    const served = new Server();
    const running = await start();
    const { relay } = running;
    const inner = new Server();
    (relay as AccessRelay).attach(inner);
    let waiting: { destroy(): unknown } | undefined;
    const fell: string[] = [];
    served.on('upgrade', (request, socket, head) => {
      if (request.url?.endsWith('/phone')) waiting = socket;
      else if (fell.length === 0 && request.url?.endsWith('/stream'))
        waiting?.destroy();
      const { streams } = relay.stats();
      inner.emit('upgrade', request, socket, Buffer.alloc(0));
      if (relay.stats().streams < streams) {
        fell.push(request.url ?? '');
        socket.destroy();
      } else if (head.length > 0 && !socket.destroyed) socket.unshift(head);
    });
    await new Promise<void>((resolve) =>
      served.listen(0, '127.0.0.1', resolve),
    );
    cleanups.push(() => {
      served.closeAllConnections();
      served.close();
    });
    const { port } = served.address() as AddressInfo;
    const target = await desktop(port);
    raw(port, route(target.key, 'phone'));
    await until('the announcement', () => target.opened.length === 1);
    const late = raw(
      port,
      route(target.key, 'stream'),
      bearer(target.opened[0]),
      MALFORMED,
    );
    await until('the desktop side to close', late.closed, 1_000);
    expect(fell).toEqual([route(target.key, 'stream')]);

    // What a desktop sends along with its pickup reaches the phone.
    const phone = raw(port, route(target.key, 'phone'));
    await until('the announcement', () => target.opened.length === 2);
    raw(
      port,
      route(target.key, 'stream'),
      bearer(target.opened[1]),
      Buffer.from([0x82, 0x81, 0, 0, 0, 0, 0x2a]),
    );
    await until('the byte', () =>
      phone.received().includes(Buffer.from([0x82, 0x01, 0x2a])),
    );
    await expectService(port);
  });
});

/** Wait in real time, also while the timers of the code are faked. */
async function realTime(ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) await new Promise((done) => setImmediate(done));
}

describe('a connection of which the peer closed only its half', () => {
  it.each([
    'phone',
    'stream',
  ] as const)('gives the place of its stream back in time (/%s)', async (half) => {
    const running = await start({ accountLimits: { maxStreams: 1 } });
    const { port, relay } = running;
    const target = await desktop(port);
    const inside = new Map<string, Socket>();
    running.server.prependListener('upgrade', (request, socket) => {
      inside.set(String(request.url), socket as Socket);
    });
    const phone = raw(port, route(target.key, 'phone'));
    await until('the announcement', () => target.opened.length === 1);
    const side = raw(
      port,
      route(target.key, 'stream'),
      bearer(target.opened[0]),
    );
    await until('the join', () => phone.status() === 101);
    const [leaving, other] = half === 'phone' ? [phone, side] : [side, phone];
    const held = inside.get(route(target.key, half)) as Socket;
    // It stops reading, so bytes for it stay behind in the relay. As when the
    // buffers of the system are full: nothing leaves any more.
    await until('the answer to be sent', () => held.writableLength === 0);
    held._writev = undefined;
    held._write = () => {};
    leaving.socket.pause();
    // The second message stays unread, so the relay does not see the other
    // side leave either.
    const message = Buffer.concat([LARGE_HEADER, Buffer.alloc(1_048_576)]);
    for (let i = 0; i < 2; i++) other.socket.write(message);
    await until('the relay to wait', () => held.writableLength > 1_048_576);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    leaving.socket.end();
    await realTime(200);
    other.socket.destroy();
    await realTime(200);
    expect(relay.stats().streams).toBe(1);
    vi.advanceTimersByTime(30_000);
    await realTime(200);
    vi.useRealTimers();
    expect(relay.stats()).toEqual({ desktops: 1, streams: 0, sockets: 1 });
    await joined(port, target);
  });

  it('closes a control connection after 2 seconds', async () => {
    const running = await start();
    const { port, relay } = running;
    let held: Socket | undefined;
    running.server.prependListener('upgrade', (_request, socket) => {
      held = socket as Socket;
    });
    const control = raw(port, route(await newKey(), 'control'));
    await until('the upgrade', () => control.status() === 101);
    control.socket.pause();
    // Pings, until the relay has answers that it cannot send.
    const pings = Buffer.concat(
      Array.from({ length: 20 }, () => frame(0x89, 'x'.repeat(125))),
    );
    const deadline = Date.now() + 10_000;
    // One batch at a time: `ws` ends a connection with 60 answers waiting.
    while (held?.writableLength === 0 && Date.now() < deadline) {
      // An answer has no mask, so it is 4 bytes shorter than its ping.
      const answered = held.bytesWritten + pings.length - 20 * 4;
      control.socket.write(pings);
      while (held.bytesWritten < answered && Date.now() < deadline)
        await new Promise((done) => setImmediate(done));
    }
    expect(held?.writableLength).toBeGreaterThan(0);
    control.socket.end();
    await until('it to close', () => relay.stats().sockets === 0, 4_000);
  });
});

describe('connections that are over but not closed', () => {
  /** Refused for its first message; it reads nothing, so it never answers. */
  async function refusedControl(port: number): Promise<number> {
    const socket = new WebSocket(
      `ws://127.0.0.1:${port}${route(await newKey(), 'control')}`,
    );
    cleanups.push(() => socket.terminate());
    return new Promise((resolve) => {
      socket.on('error', () => {});
      socket.once('unexpected-response', (_request, response) =>
        resolve(response.statusCode ?? 0),
      );
      socket.once('open', () => {
        socket.pause();
        socket.send('not a message', () => resolve(101));
      });
    });
  }

  it('hold a place among the pending desktops until they close, which is soon', async () => {
    const { port, relay } = await start({ limits: { maxPendingDesktops: 3 } });
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 3; i++) expect(await refusedControl(port)).toBe(101);
      // Time for the relay to have refused them all.
      await new Promise((resolve) => setTimeout(resolve, 100));
      for (let i = 0; i < 3; i++) expect(await refusedControl(port)).toBe(503);
      expect(relay.stats().sockets).toBe(3);
      await until(
        'the relay to close them',
        () => relay.stats().sockets === 0,
        5_000,
      );
    }
    await expectService(port);
  });
});

describe('a refused request whose client does not read', () => {
  it.each([
    ['an unknown desktop', 'phone', {}],
    ['a phone request that is not valid', 'phone', { version: '12' }],
    ['a control request that is not valid', 'control', { version: '12' }],
    ['a pickup without a token', 'stream', {}],
  ] as const)('gives its place back after 2 seconds (%s)', async (_name, path, {
    version = '13',
  }: { version?: string }) => {
    const running = await start();
    running.server.prependListener('upgrade', (_request, socket) => {
      // As when the buffers of the system are full: nothing leaves any more.
      (socket as Socket)._writev = undefined;
      (socket as Socket)._write = () => {};
    });
    raw(running.port, route(await newKey(), path), {
      ...handshake(),
      'Sec-WebSocket-Version': version,
    });
    const sockets = () => running.relay.stats().sockets;
    await until('the request', () => sockets() === 1);
    await until('its place to be free', () => sockets() === 0, 4_000);
  });
});

describe('a message in many fragments', () => {
  /** `count` fragments of one byte each, the last one final. */
  const fragments = (opcode: number, count: number) =>
    Buffer.concat(
      Array.from({ length: count }, (_, i) =>
        frame((i === 0 ? opcode : 0) | (i === count - 1 ? 0x80 : 0), 'x'),
      ),
    );
  /** Fragments keep whole network reads in memory until the message ends. */
  const TOO_MANY = 1008;

  it('is refused on a control connection', async () => {
    const { port, relay } = await start();
    const control = raw(port, route(await newKey(), 'control'));
    await until('the upgrade', () => control.status() === 101);
    control.socket.write(fragments(1, 5));
    await until('it to close', control.closed);
    expect(control.received().includes(closeFrame(TOO_MANY))).toBe(true);
    await until('it to be gone', () => relay.stats().sockets === 0);
  });

  it('is forwarded on a stream up to the limit and refused above it', async () => {
    const { port } = await start();
    const target = await desktop(port);
    const phone = raw(port, route(target.key, 'phone'));
    await until('the announcement', () => target.opened.length === 1);
    const side = raw(
      port,
      route(target.key, 'stream'),
      bearer(target.opened[0]),
    );
    await until('the join', () => phone.status() === 101);
    phone.socket.write(fragments(2, 64));
    await until('the message', () =>
      side.received().includes(Buffer.from('x'.repeat(64))),
    );
    phone.socket.write(fragments(2, 65));
    await until('the refusal', () =>
      phone.received().includes(closeFrame(TOO_MANY)),
    );
  });
});

describe('a message in many small reads', () => {
  /** Write the bytes one by one until the connection closes. */
  async function singly(peer: Socket, count: number): Promise<void> {
    peer.setNoDelay(true);
    for (let i = 0; i < count && !peer.destroyed; i++) {
      peer.write('x');
      await new Promise((done) => setImmediate(done));
    }
  }
  /** Each read is kept, with what it costs, until the message ends. */
  const TOO_MANY = 1008;

  it('is refused when it arrives a byte at a time', async () => {
    const { port } = await start();
    const target = await desktop(port);
    const phone = raw(port, route(target.key, 'phone'));
    await until('the announcement', () => target.opened.length === 1);
    raw(port, route(target.key, 'stream'), bearer(target.opened[0]));
    await until('the join', () => phone.status() === 101);
    phone.socket.write(LARGE_HEADER);
    await singly(phone.socket, 12_000);
    expect(phone.received().includes(closeFrame(TOO_MANY))).toBe(true);

    const control = raw(port, route(await newKey(), 'control'));
    await until('the upgrade', () => control.status() === 101);
    control.socket.write(Buffer.from([0x81, 0xfe, 0x10, 0, 0, 0, 0, 0]));
    await singly(control.socket, 1_000);
    expect(control.received().includes(closeFrame(TOO_MANY))).toBe(true);
  });

  it('is forwarded when it is a large one in ordinary segments', async () => {
    const { port } = await start();
    const { phone, side } = await joined(port, await desktop(port));
    const received = new Promise((resolve) => side.once('message', resolve));
    const payload = randomBytes(1_048_576);
    const { _socket: socket } = phone as unknown as { _socket: Socket };
    socket.setNoDelay(true);
    socket.write(LARGE_HEADER);
    for (let at = 0; at < payload.length; at += 536) {
      socket.write(payload.subarray(at, at + 536));
      await new Promise((done) => setImmediate(done));
    }
    expect((await received) as Buffer).toEqual(payload);
  });
});

describe('a client', () => {
  /** A relay that accepts every WebSocket and then does as it is told. */
  async function relayThat(
    then: (socket: TLSSocket) => void,
    first = Buffer.alloc(0),
  ): Promise<{ relayUrl: string; ca: string }> {
    const { cert, key } = await localhostCertificate();
    const server = createTlsServer(
      { cert, key, allowHalfOpen: true },
      (socket) => {
        socket.on('error', () => {});
        cleanups.push(() => socket.destroy());
        let request = '';
        const read = (chunk: Buffer) => {
          request += chunk;
          const nonce = /sec-websocket-key: (\S+)\r\n/i.exec(request)?.[1];
          if (!nonce || !request.endsWith('\r\n\r\n')) return;
          socket.off('data', read);
          socket.pause();
          void accept(nonce).then((answer) => {
            socket.write(
              Buffer.concat([
                Buffer.from(
                  'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n' +
                    `Connection: Upgrade\r\nSec-WebSocket-Accept: ${answer}\r\n\r\n`,
                ),
                first,
              ]),
              () => then(socket),
            );
          });
        };
        socket.on('data', read);
      },
    );
    await new Promise<void>((resolve) =>
      server.listen(0, 'localhost', resolve),
    );
    cleanups.push(() => server.close());
    const { port } = server.address() as AddressInfo;
    return { relayUrl: `wss://localhost:${port}/`, ca: cert };
  }

  it('is not given a stream that has already failed', async () => {
    // An opcode that does not exist, in the same write as the answer.
    const relay = await relayThat(() => {}, Buffer.from([0x83, 0x00]));
    const { relayUrl, ca } = relay;
    const { desktopId } = await newKey();
    for (const dial of [
      () => dialRelay(relayEndpoint({ relayUrl, desktopId }), { ca }),
      () => openDesktopStream({ relayUrl, desktopId, stream: 'token', ca }),
    ])
      await expect(dial()).rejects.toThrow('invalid opcode');
  });

  /** Send the start of a message, then its payload byte by byte. */
  async function singlyTo(socket: TLSSocket, header: number[]): Promise<void> {
    socket.write(Buffer.from(header));
    for (let i = 0; i < 12_000 && !socket.destroyed; i++) {
      socket.write('x');
      await new Promise((done) => setImmediate(done));
    }
  }

  it('refuses a stream message that arrives a byte at a time', async () => {
    const relay = await relayThat((socket) => {
      void singlyTo(socket, [0x82, 0x7f, 0, 0, 0, 0, 0, 0x10, 0, 0]);
    });
    const { desktopId } = await newKey();
    const stream = await openDesktopStream({
      ...relay,
      desktopId,
      stream: 'token',
    });
    const failed = new Promise((resolve) => stream.once('error', resolve));
    await until('it to fail', () => stream.destroyed, 20_000);
    expect(String(await failed)).toContain('Too many buffered chunks');
  });

  it('refuses a control message that arrives a byte at a time', async () => {
    // The client answers with a close frame, after some 60 of 4 096 bytes.
    let code: number | undefined;
    const relay = await relayThat((socket) => {
      socket.once('data', (data) => {
        // A close frame: two bytes of header, four of mask, then the code.
        if (data[0] === 0x88)
          code =
            ((data.readUInt8(6) ^ data.readUInt8(2)) << 8) |
            (data.readUInt8(7) ^ data.readUInt8(3));
        socket.destroy();
      });
      socket.resume();
      void singlyTo(socket, [0x81, 0x7e, 0x10, 0]);
    });
    const closed: number[] = [];
    const control = openDesktopControl({
      ...relay,
      key: await newKey(),
      onReady: () => {},
      onOpen: () => {},
      onPong: () => {},
      onClose: (code) => closed.push(code),
    });
    cleanups.push(() => control.terminate());
    await until('it to close', () => closed.length === 1);
    expect(code).toBe(1008);
  });

  it('lets go of a connection the relay has half closed', async () => {
    const accepted: TLSSocket[] = [];
    const relay = await relayThat((socket) => accepted.push(socket));
    const { desktopId } = await newKey();
    const open = () =>
      process
        .getActiveResourcesInfo()
        .filter((name) => name === 'TCPSocketWrap').length;
    await until('earlier connections to be gone', () => open() === 0);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const stream = await openDesktopStream({
      ...relay,
      desktopId,
      stream: 'token',
    });
    await realTime(100);
    // The relay reads nothing. As when the buffers of the system are full:
    // nothing leaves any more.
    const stuck = Socket.prototype as unknown as Record<string, () => void>;
    const { _write, _writev } = stuck;
    cleanups.push(() => Object.assign(stuck, { _write, _writev }));
    stuck._write = () => {};
    stuck._writev = () => {};
    stream.write(Buffer.alloc(65_536));
    await realTime(100);
    accepted[0]?.end();
    await realTime(1_000);
    stream.destroy();
    await realTime(200);
    // The relay reads nothing, so there still is something to write.
    expect(open()).toBe(2);
    vi.advanceTimersByTime(30_000);
    await realTime(200);
    // At most the relay's end is left.
    expect(open()).toBeLessThan(2);
  });
});

/** The answer to a WebSocket key (RFC 6455 section 4.2.2). */
async function accept(nonce: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-1',
    new TextEncoder().encode(`${nonce}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`),
  );
  return Buffer.from(digest).toString('base64');
}
