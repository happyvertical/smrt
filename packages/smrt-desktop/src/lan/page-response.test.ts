import { createServer, type RequestListener, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PHONE_PAIRING_HEADER,
  phoneLocation,
  preparePhoneResponse,
} from './page-response.js';

const APP = 'http://127.0.0.1:4100';
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function answer(listener: RequestListener) {
  const server = createServer((incoming, response) => {
    preparePhoneResponse(response, {
      target: incoming.url ?? '/',
      appOrigin: APP,
    });
    listener(incoming, response);
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  cleanups.push(() => new Promise((resolve) => server.close(resolve)));
  return new Promise<{
    status: number;
    message: string;
    raw: string[];
    headers: Record<string, unknown>;
    body: string;
  }>((resolve, reject) => {
    request(
      {
        port: (server.address() as AddressInfo).port,
        host: '127.0.0.1',
        path: '/m/a',
        agent: false,
      },
      async (response) => {
        let body = '';
        for await (const chunk of response) body += chunk;
        resolve({
          status: response.statusCode ?? 0,
          message: response.statusMessage ?? '',
          raw: response.rawHeaders,
          headers: response.headers,
          body,
        });
      },
    )
      .on('error', reject)
      .end();
  });
}

describe('phoneLocation', () => {
  it.each([
    ['/m/b?x=1#y', '/m/b?x=1#y'],
    ['b', '/m/b'],
    ['?x=1', '/m/a?x=1'],
    [`${APP}/m/b?x=1`, '/m/b?x=1'],
    ['http://localhost:4100/m/b', '/m/b'],
    ['https://accounts.example/o?r=1', 'https://accounts.example/o?r=1'],
    ['mailto:a@example.com', 'mailto:a@example.com'],
    // Another server of this computer, however it is written.
    ['http://127.0.0.1:9/', undefined],
    ['http://localhost/', undefined],
    ['http://a.localhost:9/', undefined],
    ['http://[::1]:4101/', undefined],
    ['http://[::ffff:127.0.0.1]:9/', undefined],
    ['http://2130706433:9/', undefined],
    ['http://0.0.0.0:9/', undefined],
    ['//127.0.0.1:9/', undefined],
    // A path that would name a host.
    [`${APP}//evil.example/`, undefined],
    ['http://', undefined],
  ])('%s leads to %s', (location, expected) => {
    expect(phoneLocation(location, '/m/a', APP)).toBe(expected);
  });
});

describe('preparePhoneResponse', () => {
  it.each<[string, RequestListener]>([
    [
      'setHeader',
      (_request, response) => {
        response.setHeader('Set-Cookie', ['a=1', 'b=2']);
        response.setHeader('X-Kept', 'yes');
        response.end('ok');
      },
    ],
    [
      'appendHeader, sent implicitly by a stream',
      (_request, response) => {
        response.appendHeader('set-cookie', 'a=1');
        response.appendHeader('x-kept', 'yes');
        response.write('o');
        setTimeout(() => response.end('k'), 5);
      },
    ],
    [
      'flushHeaders',
      (_request, response) => {
        response.setHeader('set-cookie', 'a=1');
        response.setHeader('x-kept', 'yes');
        response.flushHeaders();
        response.end('ok');
      },
    ],
    [
      'writeHead with an object',
      (_request, response) => {
        response.writeHead(200, { 'Set-Cookie': 'a=1', 'X-Kept': 'yes' });
        response.end('ok');
      },
    ],
    [
      'writeHead with a reason and a flat list',
      (_request, response) => {
        response.writeHead(200, 'Fine', [
          'Set-Cookie',
          'a=1',
          'X-Kept',
          'yes',
          'set-cookie',
          'b=2',
        ]);
        response.end('ok');
      },
    ],
    [
      'writeHead with pairs',
      (_request, response) => {
        response.writeHead(200, [
          ['Set-Cookie', 'a=1'],
          ['X-Kept', 'yes'],
        ] as never);
        response.end('ok');
      },
    ],
  ])('never sends a cookie set with %s', async (_name, listener) => {
    const reply = await answer(listener);
    expect(reply.raw.map((name) => name.toLowerCase())).not.toContain(
      'set-cookie',
    );
    expect(reply.headers['x-kept']).toBe('yes');
    expect(reply.headers['cache-control']).toBe('private, no-store');
    expect(reply).toMatchObject({ status: 200, body: 'ok' });
  });

  it('drops what acts on the phone’s own origin, and the gate’s mark', async () => {
    const reply = await answer((_request, response) => {
      response.writeHead(401, {
        'clear-site-data': '"*"',
        refresh: '0;url=http://127.0.0.1:9/',
        [PHONE_PAIRING_HEADER]: 'none',
      });
      response.end();
    });
    expect(reply.status).toBe(401);
    for (const name of ['clear-site-data', 'refresh', PHONE_PAIRING_HEADER])
      expect(reply.headers).not.toHaveProperty(name);
  });

  it('makes a redirect into the app a path, and refuses one to this computer', async () => {
    const to = (location: string) =>
      answer((_request, response) => {
        response.writeHead(303, { location }).end();
      });
    expect(await to(`${APP}/m/b`)).toMatchObject({
      status: 303,
      headers: { location: '/m/b' },
    });
    const refused = await to('http://127.0.0.1:9/secret');
    expect(refused.status).toBe(502);
    expect(refused.headers).not.toHaveProperty('location');
  });

  it('keeps the app’s content policy, naming its own origin portably', async () => {
    const reply = await answer((_request, response) => {
      response.writeHead(200, {
        etag: '"1"',
        'content-security-policy': `default-src 'none'; connect-src ${APP}`,
      });
      response.end();
    });
    expect(reply.headers['content-security-policy']).toBe(
      "default-src 'none'; connect-src 'self'",
    );
    expect(reply.headers['cache-control']).toBe('private, no-cache');
  });
});
