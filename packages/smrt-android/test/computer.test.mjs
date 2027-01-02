// "Connect to my computer" against the real desktop listener and the real
// relay. Only the addresses are simulated: a test cannot own 192.168.1.20.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { connect as connectTcp } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { afterEach, describe, it } from 'vitest';
import { createServer as createTlsServer } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { startAccessRelay } from '@happyvertical/smrt-access-relay';
import {
  readTicketUnverified,
  ticketEndpoints,
} from '@happyvertical/smrt-connection-ticket';
import { createPhoneAccess } from '../../smrt-desktop/src/lan/index.ts';
import * as x509 from '@peculiar/x509';
import { stageComputer } from '../lib/build.mjs';
import { connectOne, isRelay } from '../../smrt-mobile/src/computer/dial.mjs';
import { createPairingStore } from '../../smrt-mobile/src/computer/pairing.mjs';
import { createComputerProxy } from '../../smrt-mobile/src/computer/proxy.mjs';

const LAN = '192.168.1.20';
const TAILNET = '100.100.7.33';
const APP_ORIGIN = 'http://127.0.0.1:4100';
const LAUNCH = 'launch-secret';
const CONTROL = 'control-secret';
const PAGES = ['/', '/m/', '/events', '/upload', '/away/', '/_app/immutable/'];

const cleanups = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function folder() {
  const path = await mkdtemp(join(tmpdir(), 'smrt-computer-'));
  cleanups.push(() => rm(path, { recursive: true, force: true }));
  return path;
}

async function until(what, condition, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
}

const listen = (server, port = 0, host = '127.0.0.1') =>
  new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => done(server.address().port));
  });

/** The relay as an operator runs it: plain HTTP behind something ending TLS. */
async function startRelay() {
  x509.cryptoProvider.set(globalThis.crypto);
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
  const keys = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify']);
  const certificate = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: '01',
    name: 'CN=localhost',
    notBefore: new Date(Date.now() - 60_000),
    notAfter: new Date(Date.now() + 3_600_000),
    keys,
    signingAlgorithm: algorithm,
    extensions: [
      new x509.BasicConstraintsExtension(true, undefined, true),
      new x509.SubjectAlternativeNameExtension([{ type: 'dns', value: 'localhost' }]),
    ],
  });
  const ca = certificate.toString('pem');
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keys.privateKey);
  const key = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(pkcs8).toString('base64')}\n-----END PRIVATE KEY-----\n`;
  const relayed = [];
  let target = 0;
  const open = new Set();
  const front = createTlsServer({ cert: ca, key }, (client) => {
    const upstream = connectTcp(target, '127.0.0.1');
    for (const socket of [client, upstream]) {
      open.add(socket);
      socket.on('error', () => {});
      socket.once('close', () => {
        open.delete(socket);
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream);
    upstream.on('data', (chunk) => relayed.push(chunk));
    upstream.pipe(client);
  });
  front.on('tlsClientError', () => {});
  const url = `wss://localhost:${await listen(front, 0, 'localhost')}/`;
  const running = await startAccessRelay({
    url,
    port: 0,
    host: '127.0.0.1',
    entitlement: () => ({ granted: true, accountId: 'account-1' }),
  });
  target = running.port;
  cleanups.push(async () => {
    await running.close();
    for (const socket of open) socket.destroy();
    front.close();
  });
  return { url, ca, relayed: () => Buffer.concat(relayed).toString('latin1') };
}

/** An app with a page, an asset, records, a stream and an upload. */
function createApp() {
  const app = { seen: [], records: ['Milk'], streams: 0, status: undefined };
  app.handler = async (request, response) => {
    app.seen.push({ method: request.method, url: request.url, headers: request.headers });
    const { url } = request;
    if (url.startsWith('/api/mobile/')) return response.end('{}');
    if (url === '/m/refused') return response.writeHead(401).end('no');
    if (url === '/events') {
      app.streams += 1;
      response.once('close', () => {
        app.streams -= 1;
      });
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      return response.write('event: ready\n\n');
    }
    if (url === '/upload') {
      let bytes = 0;
      for await (const chunk of request) bytes += chunk.length;
      return response.end(String(bytes));
    }
    if (url === '/away/app') return response.writeHead(303, { location: `${APP_ORIGIN}/m/Item` }).end();
    if (url === '/away/web') return response.writeHead(302, { location: 'https://example.com/x' }).end();
    if (url === '/away/loopback') return response.writeHead(302, { location: 'http://127.0.0.1:9/' }).end();
    if (url.startsWith('/_app/immutable/')) {
      response.setHeader('cache-control', 'public, max-age=31536000, immutable');
      return response.end('js');
    }
    if (url === '/m/Item' && request.method === 'POST') {
      app.records.push(JSON.parse(await text(request)).name);
      return response.writeHead(201).end();
    }
    response.setHeader('content-security-policy', "script-src 'self' 'nonce-a'");
    response.setHeader('set-cookie', 'sid=owner');
    response.setHeader('access-control-allow-origin', '*');
    response.end(url === '/m/Item' ? JSON.stringify(app.records) : '<h1>Home</h1>');
  };
  return app;
}

/** A desktop, a relay and a phone, with switches for each way between them. */
async function world({ relay: withRelay = true, timing, store } = {}) {
  const app = createApp();
  const relay = withRelay ? await startRelay() : undefined;
  const directory = await folder();
  const options = {
    directory,
    handler: app.handler,
    port: 0,
    host: '127.0.0.1',
    appOrigin: APP_ORIGIN,
    pages: PAGES,
    ...(relay
      ? { relay: { url: relay.url, ca: relay.ca }, relayGranted: true, remoteEnabled: true }
      : {}),
  };
  let access = await createPhoneAccess(options);
  await access.start();
  cleanups.push(() => access.stop());
  const relayed = () =>
    until('the relay', () => access.status()?.relay.state === 'connected');
  if (relay) await relayed();
  const ways = { [LAN]: true, [TAILNET]: true, relay: true };
  const dialled = [];
  const dialerOptions = {
    relayCa: relay?.ca,
    headStartMs: 60,
    connect: async (attempt) => {
      const { hostname, port } = new URL(attempt.endpoint);
      const way = isRelay(attempt.endpoint) ? 'relay' : hostname;
      dialled.push(way);
      if (!ways[way]) throw new Error('unreachable');
      if (way === 'relay') return connectOne(attempt);
      return connectOne({ ...attempt, endpoint: `https://127.0.0.1:${port}/` });
    },
  };
  const phone = {
    directory: await folder(),
    async start() {
      phone.proxy = createComputerProxy({
        store: createPairingStore(phone.directory),
        launchSecret: LAUNCH,
        controlSecret: CONTROL,
        dialerOptions,
        timing: { heartbeatMs: 80, retryMs: [40], ...timing },
        ...(store ? { store } : {}),
      });
      phone.port = await listen(phone.proxy.server);
      cleanups.push(() => phone.proxy.close());
    },
    file: () => join(phone.directory, 'pairing.json'),
    state: () => phone.proxy.status().state,
    is: (state) => until(`${state}, not ${phone.state()}`, () => phone.state() === state),
  };
  await phone.start();
  return {
    app,
    relay,
    ways,
    dialled,
    phone,
    get access() {
      return access;
    },
    async ticket() {
      const { port } = access.status();
      const endpoints = [`https://${LAN}:${port}/`, `https://${TAILNET}:${port}/`];
      if (relay) {
        // As the desktop orders them: the relay is last.
        const { ticket } = await access.createPairingTicket();
        endpoints.push(ticketEndpoints(readTicketUnverified(ticket)).at(-1));
      }
      return (await access.createPairingTicket({ endpoints })).ticket;
    },
    /** Quit the desktop app and open it again on the same port and folder. */
    async restart() {
      const { port } = access.status();
      await access.stop();
      return async () => {
        access = await createPhoneAccess({ ...options, port });
        await access.start();
        if (relay) await relayed();
      };
    },
  };
}

async function send(port, path, { method = 'GET', headers = {}, body } = {}) {
  const response = await new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      { host: '127.0.0.1', port, path, method, headers, agent: false },
      resolve,
    );
    outgoing.on('error', reject);
    outgoing.end(body);
  });
  return response;
}

async function ask(port, path, options) {
  const response = await send(port, path, options);
  return { status: response.statusCode, headers: response.headers, body: await text(response) };
}

const control = (phone, path, body) =>
  ask(phone.port, `/__smrt/control/${path}`, {
    method: path.startsWith('state') ? 'GET' : 'POST',
    headers: { 'x-smrt-control': phone.control ?? CONTROL },
    body: body && JSON.stringify(body),
  });

const pair = async (target, ticket) =>
  control(target.phone, 'pair', { text: ticket ?? (await target.ticket()), deviceName: 'Phone' });

/** What the WebView does first: open the launch address and keep the cookie. */
async function signIn(phone) {
  const opened = await ask(phone.port, `/__smrt/open?launch=${phone.launch ?? LAUNCH}`);
  assert.equal(opened.status, 303);
  assert.equal(opened.headers.location, '/');
  const cookie = opened.headers['set-cookie'][0];
  assert.match(cookie, /HttpOnly; SameSite=Strict$/);
  const headers = { cookie: cookie.split(';')[0] };
  return {
    headers,
    get: (path, extra) => ask(phone.port, path, { headers: { ...headers, ...extra } }),
    post: (path, body) =>
      ask(phone.port, path, {
        method: 'POST',
        headers: { ...headers, origin: `http://127.0.0.1:${phone.port}` },
        body,
      }),
    stream: (path) => send(phone.port, path, { headers }),
  };
}

describe('a phone and its computer', () => {
  for (const [name, open, expected] of [
    ['the home network', [LAN, TAILNET, 'relay'], LAN],
    ['a tailnet address', [TAILNET, 'relay'], TAILNET],
    ['the relay', ['relay'], 'relay'],
  ])
    it(`pairs, shows pages, writes, streams and is revoked over ${name}`, async () => {
      const target = await world();
      const { app, phone, ways } = target;
      for (const way of Object.keys(ways)) ways[way] = open.includes(way);
      assert.equal(phone.state(), 'none');
      const paired = await pair(target);
      assert.equal(paired.status, 200, paired.body);
      await phone.is('connected');
      assert.equal(phone.proxy.status().way, expected === 'relay' ? 'relay' : 'direct');
      assert.equal(target.access.listDevices()[0].name, 'Phone');
      if (expected === LAN) assert.deepEqual([...new Set(target.dialled)], [LAN]);

      const page = await signIn(phone);
      const home = await page.get('/');
      assert.equal(home.body, '<h1>Home</h1>');
      assert.equal((await page.get('/_app/immutable/a.js')).headers['cache-control'], 'public, max-age=31536000, immutable');
      assert.equal((await page.post('/m/Item', '{"name":"Eggs"}')).status, 201);
      assert.equal((await page.get('/m/Item')).body, '["Milk","Eggs"]');
      const upload = Buffer.alloc(3_000_000, 1);
      assert.equal((await page.post('/upload', upload)).body, '3000000');
      assert.equal((await page.get('/settings')).status, 404);

      const stream = await page.stream('/events');
      const first = await new Promise((done) => stream.once('data', done));
      assert.equal(String(first), 'event: ready\n\n');
      if (expected === 'relay') {
        // The relay carried it all and could read none of it.
        assert.ok(target.relay.relayed().length > 3_000_000);
        // Long markers: four letters turn up in 3 MB of ciphertext by chance.
        assert.ok(!/"Eggs"|smrt_phone|<h1>Home/.test(target.relay.relayed()));
      }

      const ended = new Promise((done) => stream.once('close', done));
      stream.on('error', () => {});
      const [device] = target.access.listDevices();
      await target.access.revokeDevice(device.id);
      await ended;
      await phone.is('removed');
      assert.ok(!existsSync(phone.file()));
      assert.deepEqual(JSON.parse((await page.get('/')).body), { code: 'not_paired' });
    });

  it('uses the machine\'s own addresses when nothing is simulated', async () => {
    // One address of this machine's network, as a real ticket names it.
    const app = createApp();
    const access = await createPhoneAccess({
      directory: await folder(),
      handler: app.handler,
      port: 0,
      appOrigin: APP_ORIGIN,
      pages: PAGES,
    });
    await access.start();
    cleanups.push(() => access.stop());
    const ticket = await access.createPairingTicket().catch(() => null);
    if (!ticket) return; // A machine without a network.
    const proxy = createComputerProxy({
      store: createPairingStore(await folder()),
      launchSecret: LAUNCH,
      controlSecret: CONTROL,
    });
    const phone = { proxy, port: await listen(proxy.server) };
    cleanups.push(() => proxy.close());
    const paired = await control(phone, 'pair', { text: ticket.ticket });
    assert.equal(paired.status, 200, paired.body);
    assert.equal((await (await signIn(phone)).get('/')).body, '<h1>Home</h1>');
  });
});

describe('what ends a pairing', () => {
  it('survives the computer sleeping, and the app restarting', async () => {
    const target = await world({ relay: false });
    const { phone } = target;
    await pair(target);
    await phone.is('connected');
    const page = await signIn(phone);
    const wake = await target.restart();
    await phone.is('offline');
    const offline = await page.get('/');
    assert.equal(offline.status, 503);
    assert.deepEqual(JSON.parse(offline.body), { code: 'computer_offline' });
    // A status would end a page's event stream for good.
    await assert.rejects(page.get('/events', { accept: 'text/event-stream' }), {
      code: 'ECONNRESET',
    });
    assert.ok(existsSync(phone.file()));
    // The phone's app is closed and opened while the computer is away.
    phone.proxy.close();
    await phone.start();
    await phone.is('offline');
    await wake();
    await phone.is('connected');
    assert.equal((await (await signIn(phone)).get('/')).body, '<h1>Home</h1>');
  });

  it('moves between networks, and back', async () => {
    const target = await world({ timing: { heartbeatMs: 60_000 } });
    const { phone, ways } = target;
    await pair(target);
    await phone.is('connected');
    const page = await signIn(phone);
    ways[LAN] = false;
    ways[TAILNET] = false;
    await control(phone, 'network');
    await until('the relay', () => phone.proxy.status().way === 'relay');
    assert.equal((await page.get('/')).status, 200);
    ways[LAN] = true;
    await control(phone, 'network');
    await until('the home network', () => phone.proxy.status().way === 'direct');
    assert.equal((await page.get('/')).status, 200);
  });

  it('is not a 401 of a page, another machine at the address, or a dead relay', async () => {
    const target = await world({ relay: false });
    const { phone } = target;
    await pair(target);
    await phone.is('connected');
    const page = await signIn(phone);
    assert.equal((await page.get('/m/refused')).status, 401);
    assert.equal(phone.state(), 'connected');

    // Another computer, with another key, that says "not paired" at once.
    const { port } = target.access.status();
    await target.restart();
    const impostor = await createPhoneAccess({
      directory: await folder(),
      handler: () => {},
      port,
      host: '127.0.0.1',
      pages: PAGES,
    });
    await impostor.start();
    cleanups.push(() => impostor.stop());
    await phone.is('offline');
    await control(phone, 'network');
    await new Promise((done) => setTimeout(done, 300));
    assert.equal(phone.state(), 'offline');
    assert.ok(existsSync(phone.file()));
  });

  it('forgets on the phone at once, whether or not the computer is there', async () => {
    const target = await world({ relay: false });
    const { phone } = target;
    await pair(target);
    await phone.is('connected');
    const page = await signIn(phone);
    const stream = await page.stream('/events');
    stream.on('error', () => {});
    await target.restart();
    assert.equal((await control(phone, 'forget')).status, 200);
    assert.equal(phone.state(), 'none');
    assert.deepEqual(await readdir(phone.directory), []);
    assert.deepEqual(JSON.parse((await page.get('/')).body), { code: 'not_paired' });
  });
});

describe('pairing', () => {
  it('names each reason, and keeps the pairing there is', async () => {
    const target = await world({ relay: false });
    const { phone, ways } = target;
    const code = async (ticket) => JSON.parse((await pair(target, ticket)).body).code;
    assert.equal(await code('hello'), 'code_unreadable');
    const ticket = await target.ticket();
    // As pasted from a message that broke the line.
    assert.equal((await pair(target, ` ${ticket.slice(0, 40)}\n${ticket.slice(40)} `)).status, 200);
    await phone.is('connected');
    const before = await readFile(phone.file(), 'utf8');
    assert.equal(statSync(phone.file()).mode & 0o777, 0o600);
    assert.equal(await code(ticket), 'code_used');
    const next = await target.ticket();
    ways[LAN] = false;
    ways[TAILNET] = false;
    assert.equal(await code(next), 'computer_offline');
    assert.equal(await readFile(phone.file(), 'utf8'), before);
    ways[LAN] = true;
    await phone.is('connected');
  });

  it('denies a previous page access to the next pairing', async () => {
    const target = await world({ relay: false });
    const { phone } = target;
    await pair(target);
    await phone.is('connected');
    const first = await signIn(phone);
    await control(phone, 'forget');
    await pair(target);
    await phone.is('connected');
    assert.equal((await first.get('/')).status, 403);
    assert.equal((await (await signIn(phone)).get('/')).status, 200);
  });

  it('starts unpaired when the file is damaged', async () => {
    const directory = await folder();
    await writeFile(join(directory, 'pairing.json'), '{"v":1');
    assert.equal(createPairingStore(directory).read(), null);
  });
});

describe('the proxy', () => {
  it('serves only its own page session, and only the computer', async () => {
    const target = await world({ relay: false });
    const { app, phone } = target;
    await pair(target);
    await phone.is('connected');
    const page = await signIn(phone);
    app.seen.length = 0;
    const own = `127.0.0.1:${phone.port}`;
    const { cookie } = page.headers;
    const refused = {
      'no cookie': [{}, 403],
      'another cookie': [{ cookie: 'smrt_computer=x' }, 403],
      'the control secret instead': [{ 'x-smrt-control': CONTROL }, 403],
      'another site': [{ cookie, 'sec-fetch-site': 'cross-site' }, 403],
      'another port of this phone': [{ cookie, 'sec-fetch-site': 'same-site' }, 403],
      'another origin': [{ cookie, origin: 'http://127.0.0.1:9' }, 403],
      'a rebound name': [{ cookie, host: `evil.example:${phone.port}` }, 421],
      'localhost': [{ cookie, host: `localhost:${phone.port}` }, 421],
      'a service worker': [{ cookie, 'service-worker': 'script' }, 403],
    };
    for (const [name, [headers, status]] of Object.entries(refused))
      assert.equal((await ask(phone.port, '/m/Item', { headers })).status, status, name);
    for (const [path, status] of [
      ['http://example.com/', 400],
      [`http://${own}/m/Item`, 400],
      ['//example.com/', 400],
      ['/\\example.com/', 400],
      ['/api/mobile/session', 404],
      ['/API/mobile/pair', 404],
      ['/__smrt/open?launch=wrong', 403],
      ['/__smrt/control/state', 403],
    ])
      assert.equal((await page.get(path, { host: own })).status, status, path);
    assert.ok(!app.seen.some(({ url }) => !url.startsWith('/api/mobile/session')));

    // CONNECT and upgrades end without an answer.
    for (const start of [
      'CONNECT example.com:443 HTTP/1.1',
      'GET / HTTP/1.1\r\nConnection: Upgrade\r\nUpgrade: websocket',
    ]) {
      const socket = connectTcp(phone.port, '127.0.0.1');
      socket.write(`${start}\r\nHost: ${own}\r\nCookie: ${cookie}\r\n\r\n`);
      assert.equal(await text(socket), '');
    }
  });

  it('keeps the credential from pages, and pages from this phone', async () => {
    const target = await world({ relay: false });
    const { app, phone } = target;
    await pair(target);
    await phone.is('connected');
    const { credential } = JSON.parse(await readFile(phone.file(), 'utf8'));
    const page = await signIn(phone);
    const home = await page.get('/', {
      authorization: 'Bearer page',
      'x-forwarded-for': '127.0.0.1',
    });
    const answers = JSON.stringify([home, await control(phone, 'state')]);
    assert.ok(!answers.includes(credential) && !answers.includes(LAUNCH));
    for (const name of ['set-cookie', 'access-control-allow-origin'])
      assert.ok(!(name in home.headers), name);
    // The page's own policy stays, and ours is added.
    assert.match(home.headers['content-security-policy'], /^script-src 'self' 'nonce-a', default-src /);
    assert.match(home.headers['content-security-policy'], /connect-src 'self'/);
    assert.doesNotMatch(home.headers['content-security-policy'], /https?:/);
    const { headers } = app.seen.at(-1);
    assert.ok(!('x-forwarded-for' in headers) && !('cookie' in headers));
    assert.equal(headers.authorization, undefined);

    assert.equal((await page.get('/away/app')).headers.location, '/m/Item');
    assert.equal((await page.get('/away/web')).headers.location, 'https://example.com/x');
    const loopback = await page.get('/away/loopback');
    assert.equal(loopback.status, 502);
    assert.ok(!('location' in loopback.headers));
  });

  it('ends a stream on the computer when the page leaves', async () => {
    const target = await world({ relay: false });
    const { app, phone } = target;
    await pair(target);
    await phone.is('connected');
    const page = await signIn(phone);
    const stream = await page.stream('/events');
    stream.on('error', () => {});
    await until('the stream', () => app.streams === 1);
    stream.destroy();
    await until('its end', () => app.streams === 0);
    assert.equal(phone.state(), 'connected');
  });

  it('tells the app of a change as it happens', async () => {
    const target = await world({ relay: false });
    const { phone } = target;
    const { revision } = JSON.parse((await control(phone, 'state')).body);
    const waiting = control(phone, `state?after=${revision}`);
    await pair(target);
    assert.notEqual(JSON.parse((await waiting).body).revision, revision);
  });
});

/** Run the actual native entry with its platform's handoff, outside the checkout. */
async function launchBundle(platform, directory, authority) {
  const ios = platform === 'ios';
  const script = new URL(`../../smrt-${platform}/scripts/bundle-computer.mjs`, import.meta.url);
  const outputDirectory = ios ? directory : await folder();
  execFileSync(process.execPath, [fileURLToPath(script), outputDirectory]);
  if (!ios) await stageComputer(directory, outputDirectory);
  const entry = join(directory, 'computer.mjs');
  assert.match(await readFile(`${entry}.licenses.txt`, 'utf8'), /^ws\n[^]*Permission is hereby granted/);
  const port = 40_000 + Math.floor(Math.random() * 9_000);
  const ready = join(directory, 'ready');
  const ca = join(directory, 'ca.pem');
  await writeFile(ca, authority);
  const child = spawn(
    process.execPath,
    ios
      ? [entry, directory, '3']
      : [join(directory, 'launch.mjs')],
    {
      cwd: directory,
      stdio: ['ignore', 'pipe', 'pipe', ios ? 'pipe' : 'ignore'],
      env: ios
        ? { NODE_EXTRA_CA_CERTS: ca }
        : {
            HOST: '127.0.0.1',
            PORT: String(port),
            NODE_EXTRA_CA_CERTS: ca,
            SMRT_ANDROID_READY_FILE: ready,
            SMRT_ANDROID_ENTRY: entry,
            SMRT_ANDROID_HEALTH_ROUTE: '/__smrt/health',
            SMRT_ANDROID_COMPILE_CACHE: join(directory, 'cache'),
            SMRT_COMPUTER_DIRECTORY: directory,
            SMRT_COMPUTER_LAUNCH_SECRET: LAUNCH,
            SMRT_COMPUTER_CONTROL_SECRET: CONTROL,
          },
    },
  );
  cleanups.push(() => child.kill());
  const output = [];
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => output.push(chunk));
  const pipe = [];
  child.stdio[3]?.on('data', (chunk) => pipe.push(chunk));
  await until('the launcher', () => (ios ? pipe.length : existsSync(ready)) || child.exitCode !== null);
  assert.equal(child.exitCode, null);
  if (!ios) return { phone: { port, launch: LAUNCH, control: CONTROL }, output };
  const phone = JSON.parse(Buffer.concat(pipe).toString());
  assert.ok(Number.isSafeInteger(phone.port) && phone.port > 0 && phone.port <= 65535);
  assert.match(phone.launch, /^[a-f0-9]{64}$/);
  assert.match(phone.control, /^[a-f0-9]{64}$/);
  return { phone, output };
}

describe('as packaged', () => {
  for (const platform of ['android', 'ios']) {
    it(`pairs, shows a page and forgets through the ${platform} relay bundle`, async () => {
      const target = await world();
      const directory = await realpath(await folder());
      const { phone, output } = await launchBundle(platform, directory, target.relay.ca);
      assert.notEqual(phone.launch, phone.control);
      assert.equal((await control({ ...phone, control: phone.launch }, 'state')).status, 403);
      assert.equal((await ask(phone.port, `/__smrt/open?launch=${phone.control}`)).status, 403);

      // The desktop listens on loopback only, which no generated ticket names.
      const { ticket } = await target.access.createPairingTicket();
      const paired = await control(phone, 'pair', { text: ticket, deviceName: 'Phone' });
      assert.equal(paired.status, 200, paired.body);
      const page = await signIn(phone);
      assert.equal((await page.get('/')).body, '<h1>Home</h1>');
      assert.equal(JSON.parse((await control(phone, 'state')).body).way, 'relay');
      const file = join(directory, 'pairing.json');
      assert.equal(statSync(file).mode & 0o777, 0o600);
      assert.equal((await control(phone, 'forget')).status, 200);
      assert.equal(JSON.parse((await control(phone, 'state')).body).state, 'none');
      assert.equal(existsSync(file), false);
      assert.equal((await page.get('/')).status, 503);
      assert.equal(Buffer.concat(output).length, 0);
    });
  }
});
