/** The app's pages through the real listener and gate. */
import { mkdtemp } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { connectPinned } from '@happyvertical/smrt-connection-ticket/node';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createPhoneAccess,
  type PhoneAccess,
  type PhoneAccessOptions,
} from './phone-access.js';

const ORIGIN = 'http://127.0.0.1:4100';
const PAGES = ['/', '/m/', '/api/events', '/api/shell/records/'];
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** Every request that reached the app. */
let seen: IncomingMessage[];

async function open(
  options: Partial<PhoneAccessOptions> = {},
): Promise<PhoneAccess> {
  seen = [];
  const access = await createPhoneAccess({
    directory: await mkdtemp(join(tmpdir(), 'smrt-phone-pages-')),
    port: 0,
    host: '127.0.0.1',
    appOrigin: ORIGIN,
    pages: PAGES,
    handler: (incoming, response) => {
      seen.push(incoming);
      if (incoming.url === '/api/events') {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.write('event: ready\n\n');
      } else if (incoming.url === '/m/refused') {
        response.writeHead(401, { 'x-smrt-phone-pairing': 'none' }).end();
      } else {
        response.setHeader('set-cookie', 'sid=owner');
        response.end('page');
      }
    },
    ...options,
  });
  cleanups.push(() => access.stop());
  await access.start();
  return access;
}

async function send(
  access: PhoneAccess,
  path: string,
  headers: Record<string, string> = {},
  method = 'GET',
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    request({
      path,
      method,
      headers,
      host: '127.0.0.1',
      port: access.status()?.port,
      // The key is the subject of other tests.
      rejectUnauthorized: false,
      agent: false,
    })
      .on('response', resolve)
      .on('error', reject)
      .end();
  });
}

async function pair(access: PhoneAccess) {
  const { ticket } = await access.createPairingTicket({
    endpoints: ['https://192.168.1.20:47110/'],
  });
  const { port, pin } = access.status() as { port: number; pin: string };
  const socket = await connectPinned({ host: '127.0.0.1', port, pin });
  const body = JSON.stringify({ ticket });
  socket.write(
    `POST /api/mobile/pair HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Length: ${body.length}\r\n\r\n${body}`,
  );
  const reply = await text(socket);
  const answer = JSON.parse(
    reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1),
  );
  return {
    id: answer.device.id as string,
    headers: { authorization: `Bearer ${answer.accessToken}` },
  };
}

describe('phone pages', () => {
  it('serves a paired phone the listed pages, and answers 404 for the rest before the app runs', async () => {
    const access = await open();
    const phone = await pair(access);
    for (const path of ['/', '/__data.json', '/m/Chore', '/m/Chore/1?x=1']) {
      const reply = await send(access, path, phone.headers);
      expect(reply.statusCode, path).toBe(200);
      expect(reply.headers, path).not.toHaveProperty('set-cookie');
    }
    seen = [];
    for (const path of [
      '/setup',
      '/mcp',
      '/api/_runtime/owner-link?launch=x',
      '/api/shell/phone-access/ticket',
      '/m/../setup',
      '/m/%2e%2e/setup',
      '/m/%252e%252e/setup',
      '//m/Chore',
      '/m//Chore',
      '/m\\..\\setup',
      '/M/Chore',
      '/%6d/Chore',
    ])
      for (const headers of [phone.headers, {}])
        for (const method of ['GET', 'POST'])
          expect(
            (await send(access, path, headers, method)).statusCode,
            path,
          ).toBe(404);
    expect(seen).toHaveLength(0);
  });

  it('keeps the gate on pages: no pairing, no page; no cookie and no loopback peer reaches the app', async () => {
    const access = await open();
    const cases: Record<string, string>[] = [{}, { cookie: 'sid=owner' }];
    for (const headers of cases) {
      const reply = await send(access, '/m/Chore', headers);
      expect(reply.statusCode).toBe(401);
      expect(reply.headers).not.toHaveProperty('x-smrt-phone-pairing');
    }
    expect(seen).toHaveLength(0);
    const phone = await pair(access);
    await send(access, '/m/Chore', { ...phone.headers, cookie: 'sid=owner' });
    expect(seen[0]?.headers).not.toHaveProperty('cookie');
    expect(seen[0]?.headers).not.toHaveProperty('authorization');
    const raw = JSON.stringify([seen[0]?.rawHeaders, seen[0]?.headersDistinct]);
    expect(raw).not.toMatch(/smrt_phone|Bearer|sid=owner/);
    expect(seen[0]?.headers.origin).toBe(ORIGIN);
    expect(seen[0]?.socket.remoteAddress).not.toMatch(/127\.|::1/);
  });

  it('marks only its own refusal of a phone that is not paired any more', async () => {
    const access = await open();
    const phone = await pair(access);
    const own = await send(access, '/m/refused', phone.headers);
    expect(own.statusCode).toBe(401);
    expect(own.headers).not.toHaveProperty('x-smrt-phone-pairing');
    await access.revokeDevice(phone.id);
    const gone = await send(access, '/m/Chore', phone.headers);
    expect(gone.statusCode).toBe(401);
    expect(gone.headers['x-smrt-phone-pairing']).toBe('none');
  });

  it('streams, and ends the stream when the phone is revoked', async () => {
    const access = await open();
    const phone = await pair(access);
    const stream = await send(access, '/api/events', phone.headers);
    const first = await new Promise((resolve) => stream.once('data', resolve));
    expect(String(first)).toBe('event: ready\n\n');
    const ended = new Promise((resolve) => stream.once('close', resolve));
    stream.on('error', () => {});
    await access.revokeDevice(phone.id);
    await ended;
  });

  it('ends an open stream once the phone may no longer be served', async () => {
    let served = true;
    const access = await open({
      bearerFor: async () => (served ? 'session' : null),
      recheckMs: 20,
    });
    const phone = await pair(access);
    const stream = await send(access, '/api/events', phone.headers);
    const first = await new Promise((resolve) => stream.once('data', resolve));
    expect(String(first)).toBe('event: ready\n\n');
    let closed = false;
    const ended = new Promise<void>((resolve) =>
      stream.once('close', () => {
        closed = true;
        resolve();
      }),
    );
    stream.on('error', () => {});
    // Still allowed: asked again, and the stream stays.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(closed).toBe(false);
    served = false;
    await ended;
    // The phone stays paired: its next request is not a 401.
    const next = await send(access, '/m/Chore', phone.headers);
    expect(next.statusCode).toBe(503);
  });

  it('changes nothing without a list', async () => {
    const access = await open({ pages: undefined });
    const phone = await pair(access);
    for (const path of ['/', '/m/Chore'])
      expect((await send(access, path, phone.headers)).statusCode).toBe(404);
    expect(seen).toHaveLength(0);
    const reply = await send(access, '/api/mobile/x', phone.headers);
    expect(reply.headers['set-cookie']).toEqual(['sid=owner']);
    expect(reply.headers).not.toHaveProperty('cache-control');
    await access.revokeDevice(phone.id);
    const gone = await send(access, '/api/mobile/x', phone.headers);
    expect(gone.statusCode).toBe(401);
    expect(gone.headers).not.toHaveProperty('x-smrt-phone-pairing');
  });

  it('refuses a list that reaches a route which trusts this computer', async () => {
    await expect(open({ pages: ['/api/'] })).rejects.toThrow(TypeError);
  });
});
