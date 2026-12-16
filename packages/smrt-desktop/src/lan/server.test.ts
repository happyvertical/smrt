import { mkdtemp } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TLSSocket } from 'node:tls';
import {
  connectPinned,
  PinMismatchError,
} from '@happyvertical/smrt-connection-ticket/node';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { type LanIdentity, loadLanIdentity } from './identity.js';
import {
  type LanRequestHandler,
  type LanServer,
  servedPath,
  startLanServer,
} from './server.js';

let identity: LanIdentity;
let other: LanIdentity;
const running: LanServer[] = [];

beforeAll(async () => {
  identity = await loadLanIdentity({
    directory: await mkdtemp(join(tmpdir(), 'smrt-lan-server-')),
  });
  other = await loadLanIdentity({
    directory: await mkdtemp(join(tmpdir(), 'smrt-lan-other-')),
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(running.splice(0).map((server) => server.close()));
});

interface Seen {
  url?: string;
  remoteAddress?: string;
  headers: IncomingMessage['headers'];
}

function recordingHandler(seen: Seen[]): LanRequestHandler {
  return (request, response) => {
    seen.push({
      url: request.url,
      remoteAddress: request.socket.remoteAddress,
      headers: { ...request.headers },
    });
    response.writeHead(200, {
      'content-type': 'text/plain',
      'content-length': '7',
    });
    response.end('handled');
  };
}

async function start(
  handler: LanRequestHandler,
  paths?: string[],
): Promise<LanServer> {
  const server = await startLanServer({
    identity,
    handler,
    port: 0,
    host: '127.0.0.1',
    ...(paths ? { paths } : {}),
  });
  running.push(server);
  return server;
}

/** Send one raw HTTP/1.1 request over a pinned connection; return the status. */
async function send(
  port: number,
  target: string,
  extraHeaders = '',
  pin = identity.pin,
): Promise<{ status: number; body: string; localAddress?: string }> {
  const socket: TLSSocket = await connectPinned({
    host: '127.0.0.1',
    port,
    pin,
  });
  const localAddress = socket.localAddress;
  socket.write(
    `GET ${target} HTTP/1.1\r\nHost: desktop.lan\r\nConnection: close\r\n${extraHeaders}\r\n`,
  );
  const chunks: Buffer[] = [];
  for await (const chunk of socket) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  const status = Number(/^HTTP\/1\.1 (\d{3})/.exec(text)?.[1]);
  return { status, body: text.split('\r\n\r\n')[1] ?? '', localAddress };
}

describe('servedPath', () => {
  const prefixes = ['/api/mobile/'];
  it.each([
    ['/api/mobile/session', '/api/mobile/session'],
    ['/api/mobile/captures?since=1', '/api/mobile/captures'],
    ['/api/mobile/', '/api/mobile/'],
  ])('serves %s', (target, path) => {
    expect(servedPath(target, prefixes)).toBe(path);
  });

  it.each([
    undefined,
    '',
    '*',
    'https://desktop.lan/api/mobile/session',
    '//desktop.lan/api/mobile/session',
    '/api/mobile',
    '/api/mobile/../setup',
    '/api/mobile/%2e%2e/setup',
    '/api/mobile/./session',
    '/api/mobile\\..\\setup',
    '/API/mobile/session',
    '/setup',
    '/api/mobile/session#x',
  ])('refuses %s', (target) => {
    expect(servedPath(target, prefixes)).toBeUndefined();
  });
});

describe('startLanServer', () => {
  it('runs the handler for an allowlisted path over a pinned connection, with the real peer', async () => {
    const seen: Seen[] = [];
    const server = await start(recordingHandler(seen));
    const reply = await send(server.port, '/api/mobile/session');
    expect(reply.status).toBe(200);
    expect(reply.body).toBe('handled');
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe('/api/mobile/session');
    expect(reply.localAddress).toBeTruthy();
    expect(seen[0].remoteAddress).toBe(reply.localAddress);
  });

  it('answers 404 without calling the handler for any other path', async () => {
    const seen: Seen[] = [];
    const server = await start(recordingHandler(seen));
    for (const target of [
      '/setup',
      '/',
      '/api/mobile/../setup',
      '/api/mobile/%2e%2e/owner',
      '//evil/api/mobile/x',
    ]) {
      expect((await send(server.port, target)).status).toBe(404);
    }
    expect((await send(server.port, 'https://x/api/mobile/x')).status).toBe(
      400,
    );
    expect(seen).toHaveLength(0);
  });

  it('drops headers that would name another client, including app-configured ones with any prefix', async () => {
    vi.stubEnv('ADDRESS_HEADER', 'True-Client-IP');
    vi.stubEnv('MY_HOST_HEADER', 'X-Original-Host');
    vi.stubEnv('APP_PROTOCOL_HEADER', 'X-Scheme');
    const seen: Seen[] = [];
    const server = await start(recordingHandler(seen));
    await send(
      server.port,
      '/api/mobile/session',
      'X-Forwarded-For: 127.0.0.1\r\nForwarded: for=127.0.0.1\r\nX-Real-IP: 127.0.0.1\r\nTrue-Client-IP: 127.0.0.1\r\nX-Original-Host: 127.0.0.1\r\nX-Scheme: https\r\nX-Kept: yes\r\n',
    );
    expect(seen[0].headers['x-forwarded-for']).toBeUndefined();
    expect(seen[0].headers.forwarded).toBeUndefined();
    expect(seen[0].headers['x-real-ip']).toBeUndefined();
    expect(seen[0].headers['true-client-ip']).toBeUndefined();
    expect(seen[0].headers['x-original-host']).toBeUndefined();
    expect(seen[0].headers['x-scheme']).toBeUndefined();
    expect(seen[0].headers['x-kept']).toBe('yes');
  });

  it('refuses a client that pins another key before it sends anything', async () => {
    const seen: Seen[] = [];
    const server = await start(recordingHandler(seen));
    await expect(
      send(server.port, '/api/mobile/session', '', other.pin),
    ).rejects.toBeInstanceOf(PinMismatchError);
    expect(seen).toHaveLength(0);
  });

  it('answers 404 when the handler passes the request on, and 500 when it throws or rejects', async () => {
    const server = await start((request, response, next) => {
      if (request.url === '/api/mobile/next') next?.();
      else if (request.url === '/api/mobile/reject') {
        return Promise.reject(new Error('boom'));
      } else throw new Error('boom');
    });
    expect((await send(server.port, '/api/mobile/next')).status).toBe(404);
    expect((await send(server.port, '/api/mobile/throw')).status).toBe(500);
    expect((await send(server.port, '/api/mobile/reject')).status).toBe(500);
  });

  it('serves only the prefixes it is given and checks them', async () => {
    const seen: Seen[] = [];
    const server = await start(recordingHandler(seen), ['/api/devices/']);
    expect((await send(server.port, '/api/mobile/session')).status).toBe(404);
    expect((await send(server.port, '/api/devices/pair')).status).toBe(200);
    for (const paths of [[], ['/'], ['/api/mobile'], ['api/'], ['/a/../b/']]) {
      await expect(
        startLanServer({ identity, handler: () => {}, port: 0, paths }),
      ).rejects.toThrow(TypeError);
    }
    await expect(
      startLanServer({ identity, handler: () => {}, port: 70000 }),
    ).rejects.toThrow(TypeError);
  });
});
