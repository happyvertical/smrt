import { describe, expect, it, vi } from 'vitest';
import { createConnectedAppRuntime } from '../connections.js';
import {
  CLOUD_CONNECTION_ID,
  type ConnectedAppOptions,
  type ConnectedDesktopTransport,
  MOBILE_CONNECTION_PATH,
} from '../connections-contract.js';
import { createMemoryTokenStore } from '../storage.js';

const CLOUD = 'https://cloud.example.test';
const HOME = 'https://self-hosted.example.test';
const SIGN_IN = '/api/mobile/auth/password/sign-in';
const RECORD = '/api/mobile/record';
const UPLOAD = '/api/mobile/capture';
const SESSION = '/api/mobile/session';

function document(serverId: string, product = 'sample') {
  return {
    serverId,
    product,
    apiVersion: 1,
    capabilities: ['records', 'capture'],
  };
}

function options(
  overrides: Partial<ConnectedAppOptions> = {},
): ConnectedAppOptions {
  return {
    product: 'sample',
    apiVersion: 1,
    requiredCapabilities: ['records'],
    cloud: { origin: CLOUD, serverId: 'cloud-installation' },
    store: createMemoryTokenStore(),
    allowTestStorage: true,
    operations: {
      record: { path: RECORD },
      capture: {
        path: UPLOAD,
        method: 'POST',
        capability: 'capture',
        idempotent: true,
      },
    },
    signInPath: SIGN_IN,
    ...overrides,
  };
}

describe('bundled connected runtime', () => {
  it('keeps overlapping records, accounts and ambiguous uploads isolated across switches and restart', async () => {
    const writes = new Map<string, string>();
    const calls: { host: string; path: string; auth: string | null }[] = [];
    const fetchFn: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      const auth = headers.get('authorization');
      const host = url.origin;
      const serverId =
        host === CLOUD ? 'cloud-installation' : 'home-installation';
      const userToken = `Bearer ${serverId}-token`;
      calls.push({ host, path: url.pathname, auth });
      expect(init).toMatchObject({
        redirect: 'manual',
        credentials: 'omit',
        cache: 'no-store',
      });
      switch (url.pathname) {
        case MOBILE_CONNECTION_PATH:
          expect(auth).toBeNull();
          return Response.json(document(serverId));
        case SIGN_IN:
          expect(auth).toBeNull();
          expect(JSON.parse(String(init?.body))).toEqual({ user: 'same-user' });
          return Response.json({ accessToken: `${serverId}-token` });
        case SESSION:
          expect(auth).toBe(userToken);
          return Response.json({
            user: { id: 'same-user' },
            activeTenant: { id: 'same-tenant' },
          });
        case RECORD:
          expect(auth).toBe(userToken);
          return Response.json({ id: 'shared-id', title: serverId });
        case UPLOAD: {
          expect(host).toBe(CLOUD);
          expect(auth).toBe(userToken);
          const key = headers.get('idempotency-key');
          if (!key) throw new Error('Missing replay key');
          const body = init?.body;
          const serialized =
            body instanceof Blob ? await body.text() : String(body);
          if (!writes.has(key)) {
            writes.set(key, serialized);
            // Side effect happened and the reply did not reach the phone.
            throw new Error('connection lost after commit');
          }
          expect(writes.get(key)).toBe(serialized);
          return Response.json({ id: 'upload-1' });
        }
        default:
          return new Response(null, { status: 404 });
      }
    };
    const config = options({ fetchFn });
    const app = await createConnectedAppRuntime(config);
    await app.select(CLOUD_CONNECTION_ID);
    expect(app.snapshot().status).toBe('signed-out');
    await app.signIn({ user: 'same-user' });
    expect(await app.invoke('record')).toEqual({
      id: 'shared-id',
      title: 'cloud-installation',
    });
    const originalScope = app.snapshot().scope;
    if (!originalScope) throw new Error('Expected signed-in scope');
    const pending = app.prepare('capture', { photo: 'private-cloud-photo' });
    await expect(app.retry(pending)).rejects.toMatchObject({ code: 'offline' });
    expect(app.snapshot()).toMatchObject({
      selectedId: CLOUD_CONNECTION_ID,
      scope: null,
      status: 'offline',
    });

    const preview = await app.probeHost(HOME);
    expect(preview.serverId).toBe('home-installation');
    expect(app.snapshot().connections).toHaveLength(1);
    const home = await app.addHost(HOME, preview.serverId);
    await app.signIn({ user: 'same-user' });
    expect(await app.invoke('record')).toEqual({
      id: 'shared-id',
      title: 'home-installation',
    });
    const before = calls.length;
    await expect(app.retry(pending)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(
      app.request('capture', {
        scope: originalScope,
        body: new Blob(['private-cloud-photo']),
        idempotencyKey: 'old-upload',
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(calls).toHaveLength(before);

    const restarted = await createConnectedAppRuntime(config);
    expect(restarted.snapshot()).toMatchObject({
      selectedId: home.id,
      status: 'checking',
      scope: null,
    });
    await restarted.reconnect();
    expect(restarted.snapshot().status).toBe('connected');
    await restarted.select(CLOUD_CONNECTION_ID);
    await expect(
      restarted.retry(JSON.parse(JSON.stringify(pending))),
    ).resolves.toEqual({ id: 'upload-1' });
    expect(writes).toEqual(
      new Map([[pending.idempotencyKey, '{"photo":"private-cloud-photo"}']]),
    );
    const binary = {
      scope: originalScope,
      body: new Blob(['binary-payload']),
      idempotencyKey: 'stable-binary-key',
      contentType: 'application/pdf',
    };
    await expect(restarted.request('capture', binary)).rejects.toMatchObject({
      code: 'offline',
    });
    await restarted.reconnect();
    expect(await (await restarted.request('capture', binary)).json()).toEqual({
      id: 'upload-1',
    });
    expect(writes.get(binary.idempotencyKey)).toBe('binary-payload');
    await restarted.disconnect();
    expect(
      (await createConnectedAppRuntime(config)).snapshot().selectedId,
    ).toBeNull();
  });

  it('refuses invalid host selection and sends neither credentials nor writes after identity changes', async () => {
    let serverId = 'cloud-installation';
    let product = 'sample';
    let mode: 'json' | 'redirect' | 'markup' = 'json';
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      if (String(input).endsWith(MOBILE_CONNECTION_PATH)) {
        if (mode === 'redirect')
          return Response.redirect(
            'https://foreign.example.test/api/mobile/connection',
          );
        if (mode === 'markup')
          return new Response('<script></script>', {
            headers: { 'content-type': 'text/html' },
          });
        return Response.json(document(serverId, product));
      }
      if (String(input).endsWith(SIGN_IN))
        return Response.json({ accessToken: 'cloud-token' });
      return Response.json({ user: { id: 'actor' } });
    });
    const app = await createConnectedAppRuntime(options({ fetchFn }));
    await expect(app.addHost('http://example.test')).rejects.toThrow(TypeError);
    await expect(app.addHost('https://user:pass@example.test')).rejects.toThrow(
      TypeError,
    );
    await expect(app.addHost('https://example.test/somewhere')).rejects.toThrow(
      TypeError,
    );
    await app.select(CLOUD_CONNECTION_ID);
    await app.signIn({});
    fetchFn.mockClear();
    serverId = 'replacement';
    await expect(app.invoke('record')).rejects.toMatchObject({
      code: 'incompatible',
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(
      new Headers(fetchFn.mock.calls[0]?.[1]?.headers).has('authorization'),
    ).toBe(false);

    product = 'different-product';
    await expect(app.probeHost(HOME)).rejects.toMatchObject({
      code: 'incompatible',
    });
    mode = 'redirect';
    await expect(app.probeHost(HOME)).rejects.toMatchObject({
      code: 'incompatible',
    });
    mode = 'markup';
    await expect(app.probeHost(HOME)).rejects.toMatchObject({
      code: 'incompatible',
    });
    expect(app.snapshot().connections).toHaveLength(1);
  });

  it('does not publish a sign-in result after the selected server changes', async () => {
    let release!: (reply: Response) => void;
    const held = new Promise<Response>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const signing = new Promise<void>((resolve) => {
      started = resolve;
    });
    const fetchFn: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname === MOBILE_CONNECTION_PATH) {
        return Response.json(
          document(
            url.origin === CLOUD ? 'cloud-installation' : 'home-installation',
          ),
        );
      }
      if (url.pathname === SIGN_IN) {
        started();
        return held;
      }
      throw new Error('Late sign-in must never issue session bootstrap');
    };
    const cfg = options({ fetchFn });
    const app = await createConnectedAppRuntime(cfg);
    await app.select(CLOUD_CONNECTION_ID);
    const late = app.signIn({ user: 'alice' });
    await signing;
    const home = await app.addHost(HOME);
    release(Response.json({ accessToken: 'late-token' }));
    await expect(late).rejects.toMatchObject({ code: 'superseded' });
    expect(app.snapshot()).toMatchObject({
      selectedId: home.id,
      status: 'signed-out',
      scope: null,
    });
    expect(await cfg.store.get('mobile_actor.cloud')).toBeNull();
  });

  it('never uses a desktop pairing as user authority and keeps revocation distinct from offline or logout', async () => {
    let desktopState: 'online' | 'offline' | 'revoked' | 'logged-out' =
      'online';
    let pair = { pairingId: 'native-desk-pairing', pin: 'a'.repeat(43) };
    let pendingKey: string;
    const desktop: ConnectedDesktopTransport = {
      pair: vi.fn(async () => pair),
      request: vi.fn(async (descriptor, path, init) => {
        expect(descriptor).toEqual(pair);
        if (desktopState === 'offline') throw new Error('sleeping desktop');
        if (desktopState === 'revoked') {
          return new Response(null, {
            status: 401,
            headers: { 'x-smrt-phone-pairing': 'none' },
          });
        }
        const auth = new Headers(init?.headers).get('authorization');
        switch (path) {
          case MOBILE_CONNECTION_PATH:
            expect(auth).toBeNull();
            return Response.json(document('desk-installation'));
          case SIGN_IN:
            expect(auth).toBeNull();
            return Response.json({ accessToken: 'desk-app-user-token' });
          case SESSION:
            expect(auth).toBe('Bearer desk-app-user-token');
            return desktopState === 'logged-out'
              ? new Response(null, { status: 401 })
              : Response.json({
                  user: { id: 'learner' },
                  activeTenant: { id: 'family' },
                });
          case UPLOAD:
            expect(auth).toBe('Bearer desk-app-user-token');
            expect(new Headers(init.headers).get('idempotency-key')).toBe(
              pendingKey,
            );
            return Response.json({ id: 'desktop-upload' });
          case `${RECORD}?id=record+name`:
            expect(auth).toBe('Bearer desk-app-user-token');
            return new Response(new Uint8Array([1, 2, 3]), {
              headers: { 'content-type': 'application/octet-stream' },
            });
          default:
            return new Response(null, { status: 404 });
        }
      }),
      forget: vi.fn(async () => {}),
    };
    const cfg = options({
      desktop,
      fetchFn: vi.fn(async () => {
        throw new Error('HTTPS fetch is out of scope');
      }),
    });
    const app = await createConnectedAppRuntime(cfg);
    const saved = await app.addDesktop('scanned-ticket', 'phone');
    expect(app.snapshot()).toMatchObject({
      selectedId: saved.id,
      status: 'signed-out',
      scope: null,
    });
    await expect(app.invoke('record')).rejects.toMatchObject({
      code: 'signed-out',
    });
    await app.signIn({ user: 'learner' });
    expect(app.snapshot()).toMatchObject({
      status: 'connected',
      scope: { userId: 'learner', tenantId: 'family' },
    });
    const bytes = await app.request('record', {
      query: new URLSearchParams({ id: 'record name' }),
    });
    expect(new Uint8Array(await bytes.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );

    const pending = app.prepare('capture', { data: 'retained while revoked' });
    pendingKey = pending.idempotencyKey;
    desktopState = 'offline';
    await app.reconnect();
    expect(app.snapshot().status).toBe('offline');
    expect(desktop.forget).not.toHaveBeenCalled();
    desktopState = 'logged-out';
    await app.reconnect();
    expect(app.snapshot().status).toBe('signed-out');
    expect(desktop.forget).not.toHaveBeenCalled();
    desktopState = 'online';
    await app.signIn({ user: 'learner' });
    desktopState = 'revoked';
    await app.reconnect();
    expect(app.snapshot().status).toBe('revoked');
    expect(desktop.forget).toHaveBeenCalledWith(pair);
    expect(await cfg.store.get(`mobile_actor.${saved.id}`)).toBeNull();

    desktopState = 'online';
    pair = { ...pair, pairingId: 'replacement-pairing' };
    expect(await app.addDesktop('fresh-ticket', 'phone')).toMatchObject({
      id: saved.id,
    });
    expect(app.snapshot()).toMatchObject({ status: 'signed-out', scope: null });
    await expect(app.retry(pending)).rejects.toMatchObject({
      code: 'signed-out',
    });
    await app.signIn({ user: 'learner' });
    await expect(app.retry(pending)).resolves.toEqual({ id: 'desktop-upload' });

    pair = { pairingId: 'different-desktop', pin: 'b'.repeat(43) };
    expect((await app.addDesktop('other-ticket', 'phone')).id).not.toBe(
      saved.id,
    );
    await app.signIn({ user: 'learner' });
    await expect(app.retry(pending)).rejects.toMatchObject({
      code: 'forbidden',
    });
  });

  it('blocks an old retry after another account signs into the same installation', async () => {
    let actor = 'alice';
    const cfg = options({
      fetchFn: async (input) => {
        switch (new URL(String(input)).pathname) {
          case MOBILE_CONNECTION_PATH:
            return Response.json(document('cloud-installation'));
          case SIGN_IN:
            return Response.json({ accessToken: `token-${actor}` });
          case SESSION:
            return Response.json({ user: { id: actor } });
          default:
            throw new Error('Unexpected write');
        }
      },
    });
    const app = await createConnectedAppRuntime(cfg);
    await app.select(CLOUD_CONNECTION_ID);
    await app.signIn({});
    const pending = app.prepare('capture', { body: 'alice-only' });
    actor = 'bob';
    await app.signIn({});
    await expect(app.retry(pending)).rejects.toMatchObject({
      code: 'forbidden',
    });
    expect(app.snapshot().scope).toMatchObject({ userId: 'bob' });
  });
});
