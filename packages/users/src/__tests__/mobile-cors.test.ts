import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { SessionService } from '../services/SessionService.js';
import {
  applyMobileCorsHeaders,
  createMobileAuthHandlers,
  createMobileCorsHandle,
  createMobileCorsPreflightHandler,
  DEFAULT_MOBILE_ALLOWED_ORIGINS,
  isAllowedMobileOrigin,
  normalizeMobileAllowedOrigins,
} from '../sveltekit/index.js';

describe('mobile CORS and cross-origin bearer guard (#6569)', () => {
  let dbPath = '';
  let db: { type: 'sqlite'; url: string };
  let token = '';

  beforeEach(async () => {
    dbPath = join(
      tmpdir(),
      `smrt-mobile-cors-${Date.now()}-${Math.random().toString(36).slice(2)}.db`,
    );
    db = { type: 'sqlite', url: dbPath };
    const users = await UserCollection.create({ db });
    const tenants = await TenantCollection.create({ db });
    const roles = await RoleCollection.create({ db });
    const memberships = await MembershipCollection.create({ db });
    const sessions = await SessionService.create({ db });

    const user = await users.create({ email: 'field@example.test' });
    await user.save();
    const tenant = await tenants.create({ name: 'Field Org' });
    await tenant.save();
    const role = await roles.create({ name: 'Member', slug: 'member' });
    await role.save();
    const membership = await memberships.create({
      userId: user.id,
      tenantId: tenant.id,
      roleId: role.id,
    });
    await membership.save();
    const issued = await sessions.createSession(
      user.id as string,
      tenant.id as string,
      { authMethod: 'mobile' },
    );
    token = issued.token;
  });

  afterEach(() => {
    if (dbPath && existsSync(dbPath)) rmSync(dbPath, { force: true });
    dbPath = '';
  });

  it('defaults to HTTPS localhost and rejects custom schemes and unsafe origins', () => {
    expect(DEFAULT_MOBILE_ALLOWED_ORIGINS).toEqual(['https://localhost']);
    expect(isAllowedMobileOrigin('https://localhost')).toBe(true);
    expect(isAllowedMobileOrigin('HTTPS://LOCALHOST:443')).toBe(true);
    expect(isAllowedMobileOrigin('http://127.0.0.1:5173')).toBe(false);
    expect(isAllowedMobileOrigin('capacitor://localhost')).toBe(false);
    expect(isAllowedMobileOrigin('https://evil.example')).toBe(false);
    expect(isAllowedMobileOrigin('null')).toBe(false);
    expect(isAllowedMobileOrigin('*')).toBe(false);

    for (const bad of [
      ['*'],
      ['null'],
      ['http://remote.example'],
      ['https://app.example/path'],
      ['https://user:pass@app.example'],
      ['https://app.example?x=1'],
      ['ftp://localhost'],
      ['capacitor://localhost'],
    ]) {
      expect(() => normalizeMobileAllowedOrigins(bad)).toThrow(TypeError);
    }

    expect(normalizeMobileAllowedOrigins(['http://localhost:5173'])).toEqual([
      'http://localhost:5173',
    ]);
    expect(() =>
      createMobileAuthHandlers({ db, providers: {}, allowedOrigins: ['*'] }),
    ).toThrow(TypeError);
  });

  it('handles OPTIONS preflight for allowed origins with no credentials and refuses unlisted origins', async () => {
    const preflight = createMobileCorsPreflightHandler({
      allowedOrigins: ['https://localhost', 'http://127.0.0.1:5173'],
    });

    const allowed = await preflight({
      request: new Request('https://api.example.test/api/mobile/captures', {
        method: 'OPTIONS',
        headers: { origin: 'http://127.0.0.1:5173' },
      }),
    });
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get('access-control-allow-origin')).toBe(
      'http://127.0.0.1:5173',
    );
    expect(allowed.headers.get('access-control-allow-credentials')).toBeNull();
    expect(allowed.headers.get('access-control-allow-headers')).toContain(
      'Authorization',
    );
    expect(allowed.headers.get('access-control-allow-headers')).toContain(
      'Idempotency-Key',
    );
    expect(allowed.headers.get('vary')).toContain('Origin');

    const denied = await preflight({
      request: new Request('https://api.example.test/api/mobile/captures', {
        method: 'OPTIONS',
        headers: { origin: 'https://evil.example' },
      }),
    });
    expect(denied.status).toBe(403);
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
    expect(denied.headers.get('access-control-allow-credentials')).toBeNull();
    expect(denied.headers.get('vary')).toContain('Origin');
  });

  it('strips any accidental Access-Control-Allow-Credentials header and omits CORS headers for unlisted origins', () => {
    const upstream = new Response('ok', {
      status: 200,
      headers: {
        'access-control-allow-credentials': 'true',
        'access-control-allow-origin': '*',
      },
    });
    const unlisted = applyMobileCorsHeaders(
      upstream,
      new Request('https://api.example.test/api/mobile/session', {
        headers: { origin: 'https://evil.example' },
      }),
    );
    expect(unlisted.headers.get('access-control-allow-origin')).toBeNull();
    expect(unlisted.headers.get('access-control-allow-credentials')).toBeNull();
    expect(unlisted.headers.get('vary')).toContain('Origin');

    const allowed = applyMobileCorsHeaders(
      upstream,
      new Request('https://api.example.test/api/mobile/session', {
        headers: { origin: 'https://localhost' },
      }),
    );
    expect(allowed.headers.get('access-control-allow-origin')).toBe(
      'https://localhost',
    );
    expect(allowed.headers.get('access-control-allow-credentials')).toBeNull();
  });

  it('allows bearer multipart POST from allowed origins, blocks cookie-only writes and unlisted origins', async () => {
    const handlers = createMobileAuthHandlers({ db, providers: {} });
    const guarded = handlers.guard(async (event, ctx) => {
      const form = await event.request.formData();
      return new Response(
        JSON.stringify({
          ok: true,
          userId: ctx.userId,
          captureId: form.get('clientCaptureId'),
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    });

    const makeMultipart = (origin: string, headers: Record<string, string>) => {
      const form = new FormData();
      form.set('clientCaptureId', 'cap-42');
      form.set('photo', new Blob(['img'], { type: 'image/jpeg' }), 'a.jpg');
      return {
        request: new Request('https://api.example.test/api/mobile/captures', {
          method: 'POST',
          headers: { origin, ...headers },
          body: form,
        }),
        locals: {},
      };
    };

    const ok = await guarded(
      makeMultipart('https://localhost', {
        authorization: `Bearer ${token}`,
      }),
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe(
      'https://localhost',
    );
    expect(ok.headers.get('access-control-allow-credentials')).toBeNull();
    expect(await ok.json()).toMatchObject({ ok: true, captureId: 'cap-42' });

    const noBearer = await guarded(
      makeMultipart('https://localhost', {
        cookie: `sid=${token}`,
      }),
    );
    expect(noBearer.status).toBe(401);
    expect(noBearer.headers.get('access-control-allow-origin')).toBe(
      'https://localhost',
    );
    expect(noBearer.headers.get('access-control-allow-credentials')).toBeNull();
    expect((await noBearer.json()).code).toBe('missing_bearer_token');

    for (const origin of ['https://evil.example', 'capacitor://localhost']) {
      const foreign = await guarded(
        makeMultipart(origin, {
          authorization: `Bearer ${token}`,
        }),
      );
      expect(foreign.status).toBe(403);
      expect(foreign.headers.get('access-control-allow-origin')).toBeNull();
      expect(
        foreign.headers.get('access-control-allow-credentials'),
      ).toBeNull();
      expect((await foreign.json()).code).toBe('origin_not_allowed');
    }

    const opt = await handlers.OPTIONS({
      request: new Request('https://api.example.test/api/mobile/captures', {
        method: 'OPTIONS',
        headers: { origin: 'https://localhost' },
      }),
    });
    expect(opt.status).toBe(204);
    expect(opt.headers.get('access-control-allow-origin')).toBe(
      'https://localhost',
    );
    expect(opt.headers.get('access-control-allow-credentials')).toBeNull();
  });

  it('scopes createMobileCorsHandle strictly to mobile routes and enforces bearer on cross-origin writes', async () => {
    const handle = createMobileCorsHandle({
      basePath: '/api/mobile',
      allowedOrigins: ['https://localhost', 'http://127.0.0.1:5173'],
    });

    // Non-mobile route is completely untouched.
    const webRes = await handle({
      event: {
        url: { pathname: '/api/mobile-docs' },
        request: new Request('https://api.example.test/api/mobile-docs', {
          headers: { origin: 'https://localhost' },
        }),
      },
      resolve: async () => new Response('web'),
    });
    expect(webRes.headers.get('access-control-allow-origin')).toBeNull();
    expect(webRes.headers.get('vary')).toBeNull();

    // Public auth handshake write from an allowed app origin does not need a bearer.
    const startRes = await handle({
      event: {
        url: { pathname: '/api/mobile/auth/start' },
        request: new Request('https://api.example.test/api/mobile/auth/start', {
          method: 'POST',
          headers: { origin: 'http://127.0.0.1:5173' },
        }),
      },
      resolve: async () => new Response('started'),
    });
    expect(startRes.status).toBe(200);
    expect(startRes.headers.get('access-control-allow-origin')).toBe(
      'http://127.0.0.1:5173',
    );
    expect(startRes.headers.get('access-control-allow-credentials')).toBeNull();

    // Non-public cross-origin write without a bearer is refused with 401.
    const cookieWrite = await handle({
      event: {
        url: { pathname: '/api/mobile/captures' },
        request: new Request('https://api.example.test/api/mobile/captures', {
          method: 'POST',
          headers: { origin: 'https://localhost', cookie: `sid=${token}` },
        }),
      },
      resolve: async () => new Response('should not run'),
    });
    expect(cookieWrite.status).toBe(401);
    expect(cookieWrite.headers.get('access-control-allow-origin')).toBe(
      'https://localhost',
    );

    // Non-public cross-origin write with a bearer succeeds.
    const bearerWrite = await handle({
      event: {
        url: { pathname: '/api/mobile/captures' },
        request: new Request('https://api.example.test/api/mobile/captures', {
          method: 'POST',
          headers: {
            origin: 'https://localhost',
            authorization: `Bearer ${token}`,
          },
        }),
      },
      resolve: async () => new Response('accepted', { status: 201 }),
    });
    expect(bearerWrite.status).toBe(201);
    expect(bearerWrite.headers.get('access-control-allow-origin')).toBe(
      'https://localhost',
    );
    expect(
      bearerWrite.headers.get('access-control-allow-credentials'),
    ).toBeNull();

    // Unlisted origin write is refused with no CORS headers.
    const evilWrite = await handle({
      event: {
        url: { pathname: '/api/mobile/captures' },
        request: new Request('https://api.example.test/api/mobile/captures', {
          method: 'POST',
          headers: {
            origin: 'https://evil.example',
            authorization: `Bearer ${token}`,
          },
        }),
      },
      resolve: async () => new Response('should not run'),
    });
    expect(evilWrite.status).toBe(403);
    expect(evilWrite.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('allows loopback-to-loopback http Origin on mobile auth writes without granting CORS', async () => {
    const handlers = createMobileAuthHandlers({ db, providers: {} });

    const evilOnLoopback = await handlers.session.DELETE({
      request: new Request('http://127.0.0.1/api/mobile/session', {
        method: 'DELETE',
        headers: {
          origin: 'https://evil.example',
          authorization: `Bearer ${token}`,
        },
      }),
      locals: {},
    });
    expect(evilOnLoopback.status).toBe(403);

    const malformedLoopback = await handlers.session.DELETE({
      request: new Request('http://127.0.0.1/api/mobile/session', {
        method: 'DELETE',
        headers: {
          origin: 'http://localhost/evil',
          authorization: `Bearer ${token}`,
        },
      }),
      locals: {},
    });
    expect(malformedLoopback.status).toBe(403);

    const loopbackOnHttps = await handlers.session.DELETE({
      request: new Request('https://api.example.test/api/mobile/session', {
        method: 'DELETE',
        headers: {
          origin: 'http://localhost',
          authorization: `Bearer ${token}`,
        },
      }),
      locals: {},
    });
    expect(loopbackOnHttps.status).toBe(403);

    const localDelete = await handlers.session.DELETE({
      request: new Request('http://127.0.0.1/api/mobile/session', {
        method: 'DELETE',
        headers: {
          origin: 'http://localhost',
          authorization: `Bearer ${token}`,
        },
      }),
      locals: {},
    });
    expect(localDelete.status).toBe(200);
    expect(localDelete.headers.get('access-control-allow-origin')).toBeNull();
    expect(
      localDelete.headers.get('access-control-allow-credentials'),
    ).toBeNull();
  });
});
