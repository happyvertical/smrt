// End-to-end guest admission, per-model ceiling, no-read-back create, grant
// lifecycle clearing, rate limits, metering, and cross-site CORS/CSRF allow-list
// (#5197 G1, G2, G3).
//
// Runs over an in-process PGlite configured identically to hosted cloud
// PostgreSQL (`NOSUPERUSER NOBYPASSRLS` role + forced RLS on both `shell.db`
// and per-app `app_<32hex>` schemas), plus fail-closed checks on local/SQLite.

import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { principalFromSessionLocals } from '@happyvertical/smrt-app-mcp/sveltekit';
import {
  getWindowForThreshold,
  TenantUsageMetricCollection,
} from '@happyvertical/smrt-subscriptions';
import { withSystemContext, withTenant } from '@happyvertical/smrt-tenancy';
import {
  PermissionCollection,
  TenantCollection,
  TenantGuestGrantCollection,
  TenantPermissionEffect,
  TenantPermissionOverrideCollection,
} from '@happyvertical/smrt-users';
import { getDatabase } from '@happyvertical/sql';
import { importPGlite } from '@happyvertical/sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseConfig } from '../../engine/db/index.ts';
import { appRoles, provisionAppRoles } from '../../engine/db/roles.ts';
import { inProcessMethodExecutor } from '../../engine/index.ts';
import {
  DELETE as appDELETE,
  GET as appGET,
  HEAD as appHEAD,
  OPTIONS as appOPTIONS,
  PATCH as appPATCH,
  POST as appPOST,
  PUT as appPUT,
} from '../../routes/api/app/[...path]/+server.ts';
import { GET as eventsGET } from '../../routes/api/events/+server.ts';
import {
  GET as accessGET,
  PUT as accessPUT,
} from '../../routes/api/shell/access/+server.ts';
import { GET as describeGET } from '../../routes/api/shell/describe/+server.ts';
import { GET as historyGET } from '../../routes/api/shell/history/+server.ts';
import {
  GET as recordsGET,
  OPTIONS as recordsOPTIONS,
  POST as recordsPOST,
} from '../../routes/api/shell/records/[model]/+server.ts';
import {
  DELETE as recordDELETE,
  GET as recordGET,
  OPTIONS as recordOPTIONS,
  PUT as recordPUT,
} from '../../routes/api/shell/records/[model]/[id]/+server.ts';
import { GET as reportGET } from '../../routes/api/shell/reports/[name]/+server.ts';
import { hostOwner } from '../../test/engine-principal.ts';
import { App } from '../objects/App.ts';
import { GuestModelConfigCollection } from '../objects/GuestModelConfig.ts';
import { normalizeAllowedOrigin } from '../objects/TenantAllowedOrigin.ts';
import { applyOwnBatch } from './approvals.ts';
import { appsRestHandle } from './apps-rest.ts';
import { changesState, flushChecks } from './changes.ts';
import { type CloudHarness, openCloudShell } from './cloud-test-support.ts';
import { configureGuestRateLimits, resetGuestAccess } from './guest-access.ts';
import { configureShell, getShellDb, hostFor } from './host.ts';
import { dismissLimitNotices, readLimitNotices } from './limit-notices.ts';
import { createShellMcpServer } from './mcp-server.ts';
import { type Principal, runAs } from './owner.ts';
import { callTool, toolsFor } from './policy.ts';
import {
  installRequestCapGate,
  RequestCapGate,
  resetRequestCapGate,
} from './request-cap.ts';
import { requestMeter, resetRequestMeter } from './request-metering.ts';
import { applyShellRls } from './shell-tenancy.ts';
import { openShell } from './test-support.ts';
import { ShellVersionStore } from './version-store.ts';

type Db = Awaited<ReturnType<typeof getDatabase>>;

const BASE_DOMAIN = 'apps.example.test';
const SESSION_COOKIE = 'smrt_0123456789abcdef01234567_sid';

describe('normalizeAllowedOrigin (#5197 G3)', () => {
  it('accepts exact https origins and loopback http origins; rejects wildcards, null, paths, credentials, and plain http', () => {
    expect(normalizeAllowedOrigin('https://Shop.Example.com')).toBe(
      'https://shop.example.com',
    );
    expect(normalizeAllowedOrigin('https://shop.example.com:8443')).toBe(
      'https://shop.example.com:8443',
    );
    expect(normalizeAllowedOrigin('http://localhost:5173')).toBe(
      'http://localhost:5173',
    );
    expect(normalizeAllowedOrigin('http://127.0.0.1:4173')).toBe(
      'http://127.0.0.1:4173',
    );

    for (const bad of [
      '',
      '*',
      'null',
      'https://*.example.com',
      'http://shop.example.com',
      'https://shop.example.com/',
      'https://shop.example.com/contact',
      'https://shop.example.com?x=1',
      'https://shop.example.com#frag',
      'https://user:pass@shop.example.com',
      'ftp://shop.example.com',
      42,
    ]) {
      expect(() => normalizeAllowedOrigin(bad), String(bad)).toThrow();
    }
  });
});

describe('fail-closed on local profile and SQLite cloud (#5197 G1)', () => {
  it('denies anonymous requests on the local profile even if guest grants exist in SQLite', async () => {
    const local = await openShell();
    try {
      await runAs(local.owner, async () => {
        await App.defineModel('Catalog', { title: { type: 'text' } });
        await changesState();
      });
      await flushChecks();
      await runAs(local.owner, async () =>
        applyOwnBatch((await changesState()).digest),
      );
      await runAs(local.owner, async () => {
        const r = await accessPUT({
          url: new URL('http://localhost/api/shell/access'),
          params: {},
          request: new Request('http://localhost/api/shell/access', {
            method: 'PUT',
            headers: {
              origin: 'http://localhost',
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              audience: 'guest',
              model: 'Catalog',
              action: 'read',
              allowed: true,
            }),
          }),
          locals: {
            user: { id: local.owner.id },
            tenantId: local.owner.tenantId,
            permissions: [],
          },
        } as never);
        expect(r.status).toBe(200);
        const state = (await r.json()) as { guestHosted: boolean };
        expect(state.guestHosted).toBe(false);
      });

      const anonUrl = new URL('http://localhost/api/shell/records/Catalog');
      const res = await recordsGET({
        url: anonUrl,
        params: { model: 'Catalog' },
        request: new Request(anonUrl),
        locals: { user: null, tenantId: null },
      } as never);
      expect(res.status).toBe(401);
    } finally {
      await local.close();
    }
  });

  it('denies anonymous requests on cloud SQLite (no PostgreSQL RLS)', async () => {
    const sqliteCloud = await openCloudShell({
      tenantBaseDomain: () => BASE_DOMAIN,
    });
    try {
      const slug = await withSystemContext(async () => {
        const t = await (
          await TenantCollection.create({ db: sqliteCloud.db })
        ).get({ id: sqliteCloud.a.tenantId });
        return t?.slug ?? 'ann';
      });
      const url = new URL(
        `https://${slug}.${BASE_DOMAIN}/api/shell/records/Catalog`,
      );
      const res = await recordsGET({
        url,
        params: { model: 'Catalog' },
        request: new Request(url, { headers: { host: url.host } }),
        locals: { user: null, tenantId: null },
      } as never);
      expect(res.status).toBe(401);
    } finally {
      await sqliteCloud.close();
    }
  });
});

describe('hosted cloud guest access, lifecycle, and CORS/CSRF (#5197 G1, G2, G3)', () => {
  const tag = Math.random().toString(36).slice(2, 8);
  const role = `guest_cloud_${tag}`;
  const schema = `guest_cloud_${tag}`;
  let pglite: any;
  let appsPglite: any;
  let admin: Db;
  let appsAdmin: Db;
  let db: Db;
  let h: CloudHarness;
  let slugA = '';
  let slugB = '';
  let proxyHops = 0;
  let baseDomain: string | undefined = BASE_DOMAIN;
  let catalogItemId = '';

  const buildShellContext = () => ({
    // This suite's apps carry method code: it runs in the process under test.
    methodExecutor: () => inProcessMethodExecutor,
    appDatabase: {
      config: (appSchema: string): DatabaseConfig => ({
        kind: 'pglite',
        schema: appSchema,
        client: appsPglite,
        roles: appRoles(appSchema),
      }),
      provision: async (appSchema: string) => {
        await appsPglite.exec(`CREATE SCHEMA IF NOT EXISTS "${appSchema}"`);
        await provisionAppRoles(appsAdmin as never, appSchema, 'postgres');
      },
    },
    tenantBaseDomain: () => baseDomain,
    trustedProxyHops: () => proxyHops,
    sessionCookieName: () => SESSION_COOKIE,
  });

  beforeAll(async () => {
    const { PGlite } = await importPGlite();
    pglite = await PGlite.create();
    appsPglite = await PGlite.create();
    admin = await getDatabase({ type: 'pglite', client: pglite } as never);
    appsAdmin = await getDatabase({
      type: 'pglite',
      client: appsPglite,
    } as never);
    await admin.query(
      `CREATE ROLE "${role}" LOGIN PASSWORD '${randomUUID()}' NOSUPERUSER NOBYPASSRLS`,
    );
    await admin.query(`CREATE SCHEMA "${schema}" AUTHORIZATION "${role}"`);
    await pglite.exec(`SET ROLE "${role}"; SET search_path TO "${schema}"`);
    db = await getDatabase({ type: 'pglite', client: pglite } as never);

    h = await openCloudShell(buildShellContext(), {
      db,
      afterOwners: async (handle) => {
        const problems = await applyShellRls(handle as never);
        expect(problems).toEqual([]);
      },
    });

    await withSystemContext(async () => {
      const tenants = await TenantCollection.create({ db });
      slugA = (await tenants.get({ id: h.a.tenantId }))?.slug ?? '';
      slugB = (await tenants.get({ id: h.b.tenantId }))?.slug ?? '';
    });
    expect(slugA).toBeTruthy();
    expect(slugB).toBeTruthy();

    // Build Tenant A's app: Catalog (read-only public), Order (create-only public
    // contact/order submission), Secret (closed), plus a custom method and report.
    await runAs(h.a, async () => {
      await App.defineModel('Catalog', {
        title: { type: 'text', required: true },
        price: { type: 'integer' },
      });
      await App.defineModel('Order', {
        customerEmail: { type: 'text', required: true },
        quantity: { type: 'integer' },
        internalNote: { type: 'text' },
      });
      await App.defineModel('Secret', {
        note: { type: 'text' },
      });
      await App.addMethod('Order', 'approve', {
        description: 'approve order',
        code: 'return 1;',
      });
      await changesState();
    });
    await flushChecks();
    await runAs(h.a, async () => applyOwnBatch((await changesState()).digest));

    // Seed one Catalog row and one Secret row in Tenant A, and one Catalog row in Tenant B.
    await runAs(h.a, async () => {
      const host = await hostFor('live');
      const item = await host.create(hostOwner(host), 'Catalog', {
        title: 'Widget',
        price: 2500,
      });
      catalogItemId = String(item.id);
      await host.create(hostOwner(host), 'Secret', { note: 'classified' });
    });

    await runAs(h.b, async () => {
      await App.defineModel('Catalog', {
        title: { type: 'text', required: true },
      });
      await changesState();
    });
    await flushChecks();
    await runAs(h.b, async () => applyOwnBatch((await changesState()).digest));
    await runAs(h.b, async () => {
      const host = await hostFor('live');
      await host.create(hostOwner(host), 'Catalog', {
        title: 'Bob Private Item',
      });
    });
  });

  afterAll(async () => {
    resetRequestMeter();
    await resetGuestAccess();
    await h?.close();
    await pglite?.exec('RESET ROLE').catch(() => {});
    await appsPglite?.exec('RESET ROLE').catch(() => {});
    await pglite?.close?.();
    await appsPglite?.close?.();
    rmSync(h?.dir ?? '', { recursive: true, force: true });
  });

  function ownerAccessEvent(
    who: Principal,
    method: 'GET' | 'PUT',
    body?: unknown,
    origin = `https://${slugA}.${BASE_DOMAIN}`,
  ) {
    const url = new URL(`https://${slugA}.${BASE_DOMAIN}/api/shell/access`);
    return {
      url,
      params: {},
      request: new Request(url, {
        method,
        headers: {
          host: url.host,
          origin,
          'content-type': 'application/json',
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
      locals: { user: { id: who.id }, tenantId: who.tenantId, permissions: [] },
    } as never;
  }

  function guestEvent(
    sub: string,
    pathname: string,
    opts: {
      method?: string;
      params?: Record<string, string>;
      body?: unknown;
      rawBody?: string;
      contentType?: string | null;
      origin?: string | null;
      cookie?: string;
      headers?: Record<string, string>;
      locals?: Record<string, unknown>;
      ip?: string;
    } = {},
  ) {
    const method = opts.method ?? 'GET';
    const host = sub ? `${sub}.${BASE_DOMAIN}` : BASE_DOMAIN;
    const url = new URL(`https://${host}${pathname}`);
    const headers = new Headers({ host, ...(opts.headers ?? {}) });
    if (opts.origin !== undefined && opts.origin !== null)
      headers.set('origin', opts.origin);
    if (opts.cookie) headers.set('cookie', opts.cookie);
    let reqBody: string | undefined;
    if (opts.rawBody !== undefined) {
      reqBody = opts.rawBody;
      if (opts.contentType !== null)
        headers.set('content-type', opts.contentType ?? 'application/json');
    } else if (opts.body !== undefined) {
      reqBody = JSON.stringify(opts.body);
      if (opts.contentType !== null)
        headers.set('content-type', opts.contentType ?? 'application/json');
    }
    return {
      url,
      params: opts.params ?? {},
      request: new Request(url, { method, headers, body: reqBody }),
      locals: opts.locals ?? { user: null, tenantId: null },
      getClientAddress: () => opts.ip ?? '203.0.113.10',
    } as never;
  }

  it('owner configures guest read on Catalog and create-only allowedFields on Order; rejects bad fields and non-owners', async () => {
    const initial = await (
      await accessGET(ownerAccessEvent(h.a, 'GET'))
    ).json();
    expect(initial.guestHosted).toBe(true);
    expect(initial.allowedOrigins).toEqual([]);

    // Non-owner cannot read or change guest settings
    const nonMember = await h.newUser('outsider@example.test');
    expect(
      (
        await accessPUT(
          ownerAccessEvent(
            { id: nonMember.id, tenantId: h.a.tenantId },
            'PUT',
            {
              audience: 'guest',
              model: 'Catalog',
              action: 'read',
              allowed: true,
            },
          ),
        )
      ).status,
    ).toBe(403);

    // Rejects update/delete actions for guest
    for (const badAction of ['update', 'delete', 'approve']) {
      expect(
        (
          await accessPUT(
            ownerAccessEvent(h.a, 'PUT', {
              audience: 'guest',
              model: 'Order',
              action: badAction,
              allowed: true,
            }),
          )
        ).status,
      ).toBe(409);
    }

    // Rejects missing required field (`customerEmail`) or system/protected field (`id`, `tenantId`)
    for (const badFields of [
      [],
      ['quantity'],
      ['customerEmail', 'id'],
      ['customerEmail', 'tenantId'],
      ['customerEmail', 'nonExistent'],
    ]) {
      expect(
        (
          await accessPUT(
            ownerAccessEvent(h.a, 'PUT', {
              audience: 'guest',
              model: 'Order',
              action: 'create',
              allowed: true,
              allowedFields: badFields,
            }),
          )
        ).status,
      ).toBe(400);
    }

    // Grant public read on Catalog, and create-only (NO read!) on Order over ['customerEmail', 'quantity']
    const rRead = await accessPUT(
      ownerAccessEvent(h.a, 'PUT', {
        audience: 'guest',
        model: 'Catalog',
        action: 'read',
        allowed: true,
      }),
    );
    expect(rRead.status).toBe(200);

    const rCreate = await accessPUT(
      ownerAccessEvent(h.a, 'PUT', {
        audience: 'guest',
        model: 'Order',
        action: 'create',
        allowed: true,
        allowedFields: ['customerEmail', 'quantity'],
      }),
    );
    expect(rCreate.status).toBe(200);
    const updated = await rCreate.json();
    const orderRow = updated.models.find(
      (m: { model: string }) => m.model === 'Order',
    );
    expect(orderRow.guest).toMatchObject({
      grantable: true,
      read: false,
      create: true,
      allowedFields: ['customerEmail', 'quantity'],
    });
  });

  it('Acceptance 2: create-only guest submits Order with 201 empty body (no id, no Location) and is denied read/update/delete/methods/builder/MCP/events/reports', async () => {
    resetRequestMeter(
      new (await import('./request-metering.ts')).RequestMeter({
        db: async () => db,
        profile: async () => 'cloud',
      }),
    );
    configureGuestRateLimits();

    // 1. Public read on Catalog works on both shell record routes and /api/app/*
    const listShell = await recordsGET(
      guestEvent(slugA, '/api/shell/records/Catalog', {
        params: { model: 'Catalog' },
      }),
    );
    expect(listShell.status).toBe(200);
    expect(((await listShell.json()) as { records: any[] }).records).toEqual([
      expect.objectContaining({
        id: catalogItemId,
        title: 'Widget',
        price: 2500,
      }),
    ]);

    const getShell = await recordGET(
      guestEvent(slugA, `/api/shell/records/Catalog/${catalogItemId}`, {
        params: { model: 'Catalog', id: catalogItemId },
      }),
    );
    expect(getShell.status).toBe(200);

    const listApp = await appGET(
      guestEvent(slugA, '/api/app/catalogs', { params: { path: 'catalogs' } }),
    );
    expect(listApp.status).toBe(200);
    expect(await listApp.json()).toEqual([
      expect.objectContaining({ id: catalogItemId, title: 'Widget' }),
    ]);

    const countApp = await appGET(
      guestEvent(slugA, '/api/app/catalogs/count', {
        params: { path: 'catalogs/count' },
      }),
    );
    expect(countApp.status).toBe(200);
    expect(await countApp.json()).toEqual({ count: 1 });

    const headApp = await appHEAD(
      guestEvent(slugA, '/api/app/catalogs', {
        method: 'HEAD',
        params: { path: 'catalogs' },
      }),
    );
    expect(headApp.status).toBe(200);
    expect(await headApp.text()).toBe('');

    // Tenant B has NO guest grants -> 401, never leaks Bob's Catalog
    const bobList = await recordsGET(
      guestEvent(slugB, '/api/shell/records/Catalog', {
        params: { model: 'Catalog' },
      }),
    );
    expect(bobList.status).toBe(401);

    // 2. Create-only Order submission via /api/shell/records/Order AND /api/app/orders:
    //    201, empty body, NO id, NO Location header, disallowed/system fields stripped!
    const createdShell = await recordsPOST(
      guestEvent(slugA, '/api/shell/records/Order', {
        method: 'POST',
        params: { model: 'Order' },
        origin: `https://${slugA}.${BASE_DOMAIN}`,
        body: {
          customerEmail: 'guest1@example.test',
          quantity: 2,
          internalNote: 'attempt to set private field',
          id: '00000000-0000-4000-8000-000000000042',
          tenantId: h.b.tenantId,
          _smrt_spoof: 'x',
        },
      }),
    );
    expect(createdShell.status).toBe(201);
    expect(await createdShell.text()).toBe('');
    expect(createdShell.headers.get('location')).toBeNull();

    const createdApp = await appPOST(
      guestEvent(slugA, '/api/app/orders', {
        method: 'POST',
        params: { path: 'orders' },
        origin: `https://${slugA}.${BASE_DOMAIN}`,
        body: {
          customerEmail: 'guest2@example.test',
          quantity: 5,
          internalNote: 'hidden',
        },
      }),
    );
    expect(createdApp.status).toBe(201);
    expect(await createdApp.text()).toBe('');
    expect(createdApp.headers.get('location')).toBeNull();

    // Verify rows persisted in Tenant A only, with stripped internalNote & server id
    await runAs(h.a, async () => {
      const host = await hostFor('live');
      const orders = await host.list(hostOwner(host), 'Order');
      expect(orders).toHaveLength(2);
      for (const o of orders) {
        expect(o.internalNote).toBe('');
        expect(o.id).not.toBe('00000000-0000-4000-8000-000000000042');
      }
      expect(orders.map((o) => o.customerEmail).sort()).toEqual([
        'guest1@example.test',
        'guest2@example.test',
      ]);
    });

    // 3. Create-only guest CANNOT read Order, Secret, or Catalog writes
    expect(
      (
        await recordsGET(
          guestEvent(slugA, '/api/shell/records/Order', {
            params: { model: 'Order' },
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await appGET(
          guestEvent(slugA, '/api/app/orders', { params: { path: 'orders' } }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await appGET(
          guestEvent(slugA, '/api/app/orders/count', {
            params: { path: 'orders/count' },
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await recordsGET(
          guestEvent(slugA, '/api/shell/records/Secret', {
            params: { model: 'Secret' },
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await recordsPOST(
          guestEvent(slugA, '/api/shell/records/Catalog', {
            method: 'POST',
            params: { model: 'Catalog' },
            origin: `https://${slugA}.${BASE_DOMAIN}`,
            body: { title: 'Nope' },
          }),
        )
      ).status,
    ).toBe(403);

    // 4. PUT / PATCH / DELETE / custom segment POST / builder / MCP / events / reports all closed
    expect(
      (
        await recordPUT(
          guestEvent(slugA, `/api/shell/records/Catalog/${catalogItemId}`, {
            method: 'PUT',
            params: { model: 'Catalog', id: catalogItemId },
            origin: `https://${slugA}.${BASE_DOMAIN}`,
            body: { title: 'Tampered' },
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await recordDELETE(
          guestEvent(slugA, `/api/shell/records/Catalog/${catalogItemId}`, {
            method: 'DELETE',
            params: { model: 'Catalog', id: catalogItemId },
            origin: `https://${slugA}.${BASE_DOMAIN}`,
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await appPUT(
          guestEvent(slugA, `/api/app/catalogs/${catalogItemId}`, {
            method: 'PUT',
            params: { path: `catalogs/${catalogItemId}` },
            origin: `https://${slugA}.${BASE_DOMAIN}`,
            body: { title: 'Tampered' },
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await appPATCH(
          guestEvent(slugA, `/api/app/catalogs/${catalogItemId}`, {
            method: 'PATCH',
            params: { path: `catalogs/${catalogItemId}` },
            origin: `https://${slugA}.${BASE_DOMAIN}`,
            body: { title: 'Tampered' },
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await appDELETE(
          guestEvent(slugA, `/api/app/catalogs/${catalogItemId}`, {
            method: 'DELETE',
            params: { path: `catalogs/${catalogItemId}` },
            origin: `https://${slugA}.${BASE_DOMAIN}`,
          }),
        )
      ).status,
    ).toBe(401);
    // Custom segment POST (`POST /api/app/<route>/<segment>`) and sync/apply -> 403
    expect(
      (
        await appPOST(
          guestEvent(slugA, '/api/app/orders/approve', {
            method: 'POST',
            params: { path: 'orders/approve' },
            origin: `https://${slugA}.${BASE_DOMAIN}`,
            body: {},
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await appPOST(
          guestEvent(slugA, '/api/app/sync/apply', {
            method: 'POST',
            params: { path: 'sync/apply' },
            origin: `https://${slugA}.${BASE_DOMAIN}`,
            body: { operations: [] },
          }),
        )
      ).status,
    ).toBe(403);
    // Builder, events, reports, MCP -> 401
    expect(
      (await describeGET(guestEvent(slugA, '/api/shell/describe'))).status,
    ).toBe(401);
    expect(
      (await historyGET(guestEvent(slugA, '/api/shell/history'))).status,
    ).toBe(401);
    expect((await eventsGET(guestEvent(slugA, '/api/events'))).status).toBe(
      401,
    );
    expect(
      (
        await reportGET(
          guestEvent(slugA, '/api/shell/reports/orders', {
            params: { name: 'orders' },
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await appsRestHandle({
          event: guestEvent(slugA, '/api/apps/defineModel', {
            method: 'POST',
            origin: `https://${slugA}.${BASE_DOMAIN}`,
            body: { name: 'Evil', fields: {} },
          }),
          resolve: async () => new Response('unexpected'),
        })
      ).status,
    ).toBe(401);
    // MCP resolves session-less guest locals to `null` and denies tool listing & execution
    expect(
      principalFromSessionLocals({
        user: null,
        tenantId: h.a.tenantId,
      } as never),
    ).toBeNull();
    expect(await toolsFor(null)).toEqual([]);
    await expect(callTool(null, 'catalog_list', {})).rejects.toMatchObject({
      status: 401,
    });
    const mcpServer = createShellMcpServer();
    await expect(
      mcpServer.callTool({
        name: 'catalog_list',
        arguments: {},
        principal: {
          id: '',
          tenantId: h.a.tenantId,
          kind: 'guest',
          scopes: [],
        },
      } as never),
    ).rejects.toMatchObject({ status: 401 });

    // 5. Request metering recorded `callerKind: 'guest'`
    await requestMeter().flush();
    await withTenant(
      { tenantId: h.a.tenantId, permissions: new Set<string>() },
      async () => {
        const metrics = await (
          await TenantUsageMetricCollection.create({ db: await getShellDb() })
        ).list({ limit: 100 });
        const guestMetrics = metrics.filter(
          (m) =>
            m.tenantId === h.a.tenantId &&
            (m.getDimensions?.() as Record<string, unknown>)?.callerKind ===
              'guest',
        );
        expect(guestMetrics.length).toBeGreaterThan(0);
      },
    );
  });

  it('never falls back to guest when ANY session cookie is present, and fails closed on domain/proxy/ancestor-DENY gates', async () => {
    // 1. Tampered / expired / unknown session cookie (`sid` or scoped `smrt_<hex>_sid`) -> 401, NEVER guest 200!
    for (const cookie of [
      'sid=expired-or-tampered',
      `${SESSION_COOKIE}=bogus-token`,
    ]) {
      const res = await recordsGET(
        guestEvent(slugA, '/api/shell/records/Catalog', {
          params: { model: 'Catalog' },
          cookie,
        }),
      );
      expect(res.status, cookie).toBe(401);
    }

    // 2. Valid authenticated non-member -> 403, NEVER guest 200!
    const stranger = await h.newUser('stranger2@example.test');
    const nonMemberRes = await recordsGET(
      guestEvent(slugA, '/api/shell/records/Catalog', {
        params: { model: 'Catalog' },
        locals: {
          user: { id: stranger.id },
          tenantId: h.a.tenantId,
          permissions: [],
        },
      }),
    );
    expect(nonMemberRes.status).toBe(403);

    // 3. Missing TENANT_BASE_DOMAIN, root host, reserved subdomain, multi-level subdomain -> 401
    baseDomain = undefined;
    expect(
      (
        await recordsGET(
          guestEvent(slugA, '/api/shell/records/Catalog', {
            params: { model: 'Catalog' },
          }),
        )
      ).status,
    ).toBe(401);
    baseDomain = BASE_DOMAIN;

    for (const badSub of ['', 'www', 'api', 'admin', `deep.${slugA}`]) {
      expect(
        (
          await recordsGET(
            guestEvent(badSub, '/api/shell/records/Catalog', {
              params: { model: 'Catalog' },
            }),
          )
        ).status,
        badSub || '<root>',
      ).toBe(401);
    }

    // 4. Untrusted X-Forwarded-Host is ignored (proxyHops = 0)
    proxyHops = 0;
    expect(
      (
        await recordsGET(
          guestEvent('', '/api/shell/records/Catalog', {
            params: { model: 'Catalog' },
            headers: { 'x-forwarded-host': `${slugA}.${BASE_DOMAIN}` },
          }),
        )
      ).status,
    ).toBe(401);

    // Trusted proxy (proxyHops = 1) honors rightmost hop
    proxyHops = 1;
    expect(
      (
        await recordsGET(
          guestEvent('', '/api/shell/records/Catalog', {
            params: { model: 'Catalog' },
            headers: {
              'x-forwarded-host': `evil.${BASE_DOMAIN}, ${slugA}.${BASE_DOMAIN}`,
            },
          }),
        )
      ).status,
    ).toBe(200);
    proxyHops = 0;

    // 5. Tenant DENY override revokes guest slug immediately
    let overrideId = '';
    await withSystemContext(async () => {
      const perms = await PermissionCollection.create({ db });
      let perm = await perms.findBySlug('u_catalogs.read');
      if (!perm) {
        perm = await perms.create({
          slug: 'u_catalogs.read',
          name: 'Read catalogs',
          category: 'app',
        });
        await perm.save();
      }
      const overrides = await TenantPermissionOverrideCollection.create({ db });
      const created = await overrides.create({
        tenantId: h.a.tenantId,
        permissionId: perm.id as string,
        effect: TenantPermissionEffect.DENY,
      });
      await created.save();
      overrideId = created.id as string;
    });
    try {
      // Catalog read is now denied, while Order create still exists so guest gets 403 on Catalog
      const deniedCatalog = await recordsGET(
        guestEvent(slugA, '/api/shell/records/Catalog', {
          params: { model: 'Catalog' },
        }),
      );
      expect(deniedCatalog.status).toBe(403);
    } finally {
      await withSystemContext(async () => {
        const overrides = await TenantPermissionOverrideCollection.create({
          db,
        });
        const row = await overrides.get({ id: overrideId });
        await row?.delete();
      });
    }
  });

  it('enforces 16 KiB guest body cap (413) and sliding-window rate limits with Retry-After and denyWhenFull (429)', async () => {
    configureGuestRateLimits({
      create: {
        perClient: 2,
        perTenant: 5,
        windowMs: 60_000,
        maxEntries: 2,
      },
    });
    dismissLimitNotices(h.a.tenantId);
    dismissLimitNotices(h.b.tenantId);
    try {
      // Oversized body (> 16 KiB) -> 413
      const huge = JSON.stringify({
        customerEmail: 'big@example.test',
        quantity: 1,
        pad: 'x'.repeat(17 * 1024),
      });
      const tooBig = await recordsPOST(
        guestEvent(slugA, '/api/shell/records/Order', {
          method: 'POST',
          params: { model: 'Order' },
          origin: `https://${slugA}.${BASE_DOMAIN}`,
          rawBody: huge,
          ip: '198.51.100.1',
        }),
      );
      expect(tooBig.status).toBe(413);

      // Second request from 198.51.100.1 succeeds (2/2 used); third gets 429 + Retry-After
      const ok = await recordsPOST(
        guestEvent(slugA, '/api/shell/records/Order', {
          method: 'POST',
          params: { model: 'Order' },
          origin: `https://${slugA}.${BASE_DOMAIN}`,
          body: { customerEmail: 'ok@example.test', quantity: 1 },
          ip: '198.51.100.1',
        }),
      );
      expect(ok.status).toBe(201);

      const throttled = await recordsPOST(
        guestEvent(slugA, '/api/shell/records/Order', {
          method: 'POST',
          params: { model: 'Order' },
          origin: `https://${slugA}.${BASE_DOMAIN}`,
          body: { customerEmail: 'third@example.test', quantity: 1 },
          ip: '198.51.100.1',
        }),
      );
      expect(throttled.status).toBe(429);
      expect(
        Number(throttled.headers.get('retry-after')),
      ).toBeGreaterThanOrEqual(1);

      // Fill second client slot (maxEntries = 2), then a third distinct IP is denied (denyWhenFull: true)
      const secondIp = await recordsPOST(
        guestEvent(slugA, '/api/shell/records/Order', {
          method: 'POST',
          params: { model: 'Order' },
          origin: `https://${slugA}.${BASE_DOMAIN}`,
          body: { customerEmail: 'ip2@example.test', quantity: 1 },
          ip: '198.51.100.2',
        }),
      );
      expect(secondIp.status).toBe(201);

      const fullTable = await recordsPOST(
        guestEvent(slugA, '/api/shell/records/Order', {
          method: 'POST',
          params: { model: 'Order' },
          origin: `https://${slugA}.${BASE_DOMAIN}`,
          body: { customerEmail: 'ip3@example.test', quantity: 1 },
          ip: '198.51.100.3',
        }),
      );
      expect(fullTable.status).toBe(429);
      expect(readLimitNotices(h.a.tenantId)).toMatchObject([
        { kind: 'route', detail: { reason: 'guest_rate' }, count: 2 },
      ]);
      expect(readLimitNotices(h.b.tenantId)).toEqual([]);
    } finally {
      dismissLimitNotices(h.a.tenantId);
      configureGuestRateLimits();
    }
  });

  it('retains quota and reset only on the addressed owner’s guest period notice', async () => {
    const now = Date.UTC(2026, 10, 15, 12);
    const gate = new RequestCapGate({
      plan: async (tenantId) =>
        tenantId === h.a.tenantId
          ? [
              {
                metricKey: 'api.requests',
                enforcement: 'block',
                limit: 12500,
                window: 'month',
              },
            ]
          : [],
      usage: async () => 12501,
      windowOf: getWindowForThreshold,
      now: () => now,
    });
    await installRequestCapGate({ db: async () => h.db, gate });
    dismissLimitNotices(h.a.tenantId);
    dismissLimitNotices(h.b.tenantId);
    try {
      const refused = await recordsGET(
        guestEvent(slugA, '/api/shell/records/Catalog', {
          params: { model: 'Catalog' },
        }),
      );
      expect(refused.status).toBe(429);
      const resetsAt = '2026-12-01T00:00:00.000Z';
      const message =
        'This app has used 12,501 of the 12,500 requests its plan allows this month; the count renews on 2026-12-01.';
      expect(await refused.json()).toEqual({
        error: message,
        code: 'app_limit',
        cap: 'maxRequests',
        limit: 12500,
        current: 12501,
        requested: 1,
        resetsAt,
      });
      expect(readLimitNotices(h.a.tenantId)).toMatchObject([
        {
          kind: 'period',
          message,
          detail: {
            reason: 'plan_requests',
            limit: 12500,
            used: 12501,
            resetsAt,
          },
          count: 1,
        },
      ]);
      expect(readLimitNotices(h.b.tenantId)).toEqual([]);
    } finally {
      dismissLimitNotices(h.a.tenantId);
      resetRequestCapGate();
    }
  });

  it('G3: enforces exact cross-site allow-list (OPTIONS/GET/POST), never emits Allow-Credentials, and refuses cross-site requests when ANY session cookie is present', async () => {
    const allowedSite = 'https://marketing.example';
    const unlistedSite = 'https://evil.example';

    // 1. Before allow-listing, cross-site OPTIONS, GET, and POST are all 403 with NO ACAO
    expect(
      (
        await recordsOPTIONS(
          guestEvent(slugA, '/api/shell/records/Order', {
            method: 'OPTIONS',
            params: { model: 'Order' },
            origin: allowedSite,
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await recordsGET(
          guestEvent(slugA, '/api/shell/records/Catalog', {
            params: { model: 'Catalog' },
            origin: allowedSite,
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await recordsPOST(
          guestEvent(slugA, '/api/shell/records/Order', {
            method: 'POST',
            params: { model: 'Order' },
            origin: allowedSite,
            body: { customerEmail: 'x@y.test', quantity: 1 },
          }),
        )
      ).status,
    ).toBe(403);

    // 2. Owner allow-lists `https://marketing.example` on Tenant A
    const setOrigins = await accessPUT(
      ownerAccessEvent(h.a, 'PUT', { allowedOrigins: [allowedSite] }),
    );
    expect(setOrigins.status).toBe(200);
    expect((await setOrigins.json()).allowedOrigins).toEqual([allowedSite]);

    // 3. Session-less preflight, GET, and POST from `https://marketing.example` succeed with exact ACAO + Vary: Origin and NO ACAC
    for (const pre of [
      await recordsOPTIONS(
        guestEvent(slugA, '/api/shell/records/Order', {
          method: 'OPTIONS',
          params: { model: 'Order' },
          origin: allowedSite,
        }),
      ),
      await recordOPTIONS(
        guestEvent(slugA, `/api/shell/records/Catalog/${catalogItemId}`, {
          method: 'OPTIONS',
          params: { model: 'Catalog', id: catalogItemId },
          origin: allowedSite,
        }),
      ),
      await appOPTIONS(
        guestEvent(slugA, '/api/app/orders', {
          method: 'OPTIONS',
          params: { path: 'orders' },
          origin: allowedSite,
        }),
      ),
    ]) {
      expect(pre.status).toBe(204);
      expect(pre.headers.get('access-control-allow-origin')).toBe(allowedSite);
      expect(pre.headers.get('access-control-allow-credentials')).toBeNull();
      expect(pre.headers.get('access-control-allow-methods')).toBe(
        'GET, HEAD, POST, OPTIONS',
      );
      expect(pre.headers.get('vary')).toBe('Origin');
    }

    const corsGet = await recordsGET(
      guestEvent(slugA, '/api/shell/records/Catalog', {
        params: { model: 'Catalog' },
        origin: allowedSite,
      }),
    );
    expect(corsGet.status).toBe(200);
    expect(corsGet.headers.get('access-control-allow-origin')).toBe(
      allowedSite,
    );
    expect(corsGet.headers.get('access-control-allow-credentials')).toBeNull();
    expect(corsGet.headers.get('vary')).toBe('Origin');

    const corsPost = await appPOST(
      guestEvent(slugA, '/api/app/orders', {
        method: 'POST',
        params: { path: 'orders' },
        origin: allowedSite,
        body: { customerEmail: 'cors@example.test', quantity: 1 },
      }),
    );
    expect(corsPost.status).toBe(201);
    expect(await corsPost.text()).toBe('');
    expect(corsPost.headers.get('access-control-allow-origin')).toBe(
      allowedSite,
    );
    expect(corsPost.headers.get('access-control-allow-credentials')).toBeNull();
    expect(corsPost.headers.get('vary')).toBe('Origin');

    // 4. Unlisted origin is 403 on OPTIONS, GET, and POST with NO ACAO
    for (const bad of [
      await appOPTIONS(
        guestEvent(slugA, '/api/app/orders', {
          method: 'OPTIONS',
          params: { path: 'orders' },
          origin: unlistedSite,
        }),
      ),
      await appGET(
        guestEvent(slugA, '/api/app/catalogs', {
          params: { path: 'catalogs' },
          origin: unlistedSite,
        }),
      ),
      await appPOST(
        guestEvent(slugA, '/api/app/orders', {
          method: 'POST',
          params: { path: 'orders' },
          origin: unlistedSite,
          body: { customerEmail: 'evil@example.test', quantity: 1 },
        }),
      ),
    ]) {
      expect(bad.status).toBe(403);
      expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    }

    // 5. Tenant A's allow-list does NOT apply to Tenant B
    expect(
      (
        await appOPTIONS(
          guestEvent(slugB, '/api/app/orders', {
            method: 'OPTIONS',
            params: { path: 'orders' },
            origin: allowedSite,
          }),
        )
      ).status,
    ).toBe(403);

    // 6. CRITICAL CSRF INVARIANT: Allow-listed Origin WITH ANY session cookie (owner, staff, or stale cookie) -> 403!
    const cookiePreflight = await appOPTIONS(
      guestEvent(slugA, '/api/app/orders', {
        method: 'OPTIONS',
        params: { path: 'orders' },
        origin: allowedSite,
        cookie: `${SESSION_COOKIE}=any-session`,
      }),
    );
    expect(cookiePreflight.status).toBe(403);
    expect(
      cookiePreflight.headers.get('access-control-allow-origin'),
    ).toBeNull();

    const staleCookiePost = await appPOST(
      guestEvent(slugA, '/api/app/orders', {
        method: 'POST',
        params: { path: 'orders' },
        origin: allowedSite,
        cookie: 'sid=stale-cookie',
        body: { customerEmail: 'csrf1@example.test', quantity: 1 },
      }),
    );
    expect(staleCookiePost.status).toBe(403);
    expect(
      staleCookiePost.headers.get('access-control-allow-origin'),
    ).toBeNull();

    const ownerCrossSitePost = await appPOST(
      guestEvent(slugA, '/api/app/orders', {
        method: 'POST',
        params: { path: 'orders' },
        origin: allowedSite,
        cookie: `${SESSION_COOKIE}=owner-live-session`,
        locals: {
          user: { id: h.a.id },
          tenantId: h.a.tenantId,
          permissions: [],
        },
        body: { customerEmail: 'csrf2@example.test', quantity: 1 },
      }),
    );
    expect(ownerCrossSitePost.status).toBe(403);
    expect(
      ownerCrossSitePost.headers.get('access-control-allow-origin'),
    ).toBeNull();

    // Builder route from allow-listed origin -> 403
    expect(
      (
        await accessPUT(
          ownerAccessEvent(h.a, 'PUT', { allowedOrigins: [] }, allowedSite),
        )
      ).status,
    ).toBe(403);
  });

  it('G2: clears guest grants and metadata on model removal, undo, unstage(null), and rollback; recreated model starts closed', async () => {
    const countGuestArtifacts = async (model: string, slugPrefix: string) => {
      const cfgs = await runAs(h.a, async () =>
        (
          await GuestModelConfigCollection.create({ db: await getShellDb() })
        ).list({ limit: 100 }),
      );
      // Bare `db` with no RLS settings sees zero rows under forced shell RLS on `tenant_guest_grants`.
      expect(
        await (await TenantGuestGrantCollection.create({ db })).getGrantedSlugs(
          h.a.tenantId,
        ),
      ).toEqual([]);
      const slugs = await runAs(h.a, async () =>
        (
          await TenantGuestGrantCollection.create({ db: await getShellDb() })
        ).getGrantedSlugs(h.a.tenantId),
      );
      return {
        configs: cfgs.filter(
          (c) => c.tenantId === h.a.tenantId && c.modelName === model,
        ).length,
        slugs: slugs.filter((s) => s.startsWith(`${slugPrefix}.`)).length,
      };
    };

    expect(await countGuestArtifacts('Catalog', 'u_catalogs')).toEqual({
      configs: 1,
      slugs: 1,
    });

    // 1. Transaction rollback safety: failed commit leaves grants untouched
    await expect(
      runAs(h.a, async () => {
        const shellDb = await getShellDb();
        if (!shellDb.transaction) throw new Error('expected transaction');
        await shellDb.transaction(async (tx) => {
          const s = new ShellVersionStore(tx, h.a.tenantId);
          const cur = (await s.current()) ?? 1;
          await s.commit(
            [
              {
                version: cur + 99,
                parent: cur,
                author: 'test',
                summary: 'abort',
                definition: { format: 1, name: 'x', recipes: [], models: {} },
                migration: null,
                createdAt: new Date().toISOString(),
              },
            ],
            cur + 99,
          );
          throw new Error('simulated mid-commit failure');
        });
      }),
    ).rejects.toThrow(/simulated mid-commit failure/);

    expect(await countGuestArtifacts('Catalog', 'u_catalogs')).toEqual({
      configs: 1,
      slugs: 1,
    });

    // 2. Removing `Catalog` clears both `guest_model_configs` and `tenant_guest_grants` (`u_catalogs.read`)
    await runAs(h.a, async () => {
      await App.removeModel('Catalog');
      await changesState();
    });
    await flushChecks();
    await runAs(h.a, async () => applyOwnBatch((await changesState()).digest));
    await resetGuestAccess();

    expect(await countGuestArtifacts('Catalog', 'u_catalogs')).toEqual({
      configs: 0,
      slugs: 0,
    });

    // 3. Recreating `Catalog` with the same name starts completely closed to guests!
    await runAs(h.a, async () => {
      await App.defineModel('Catalog', { title: { type: 'text' } });
      await changesState();
    });
    await flushChecks();
    await runAs(h.a, async () => applyOwnBatch((await changesState()).digest));
    await resetGuestAccess();

    expect(await countGuestArtifacts('Catalog', 'u_catalogs')).toEqual({
      configs: 0,
      slugs: 0,
    });
    // Order create grant is still active, so guest gets 403 on recreated Catalog
    expect(
      (
        await recordsGET(
          guestEvent(slugA, '/api/shell/records/Catalog', {
            params: { model: 'Catalog' },
          }),
        )
      ).status,
    ).toBe(403);

    // 4. Grant public read on recreated `Catalog`, then `undoTo` before its creation clears it again
    const beforeRecreatedVersion = await runAs(h.a, async () => {
      const host = await hostFor('live');
      return host.version - 1;
    });
    expect(
      (
        await accessPUT(
          ownerAccessEvent(h.a, 'PUT', {
            audience: 'guest',
            model: 'Catalog',
            action: 'read',
            allowed: true,
          }),
        )
      ).status,
    ).toBe(200);
    expect(await countGuestArtifacts('Catalog', 'u_catalogs')).toEqual({
      configs: 1,
      slugs: 1,
    });

    await runAs(h.a, async () => {
      const host = await hostFor('live');
      await host.execute(
        hostOwner(host),
        { type: 'undoTo', version: beforeRecreatedVersion },
        { author: 'test', approved: true },
      );
    });
    await resetGuestAccess();
    expect(await countGuestArtifacts('Catalog', 'u_catalogs')).toEqual({
      configs: 0,
      slugs: 0,
    });

    // 5. Paused/streamed guest POST body cannot survive model recreation (`Order` removed + recreated mid-stream)
    await resetGuestAccess();
    let releaseBody!: () => void;
    let bodyGateOpened!: () => void;
    const gateReady = new Promise<void>((r) => {
      bodyGateOpened = r;
    });
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        bodyGateOpened();
        await new Promise<void>((r) => {
          releaseBody = r;
        });
        controller.enqueue(
          new TextEncoder().encode(
            JSON.stringify({ customerEmail: 'late-stream@example.test' }),
          ),
        );
        controller.close();
      },
    });
    const hostUrl = `https://${slugA}.${BASE_DOMAIN}/api/app/orders`;
    const inFlightPost = appPOST({
      request: new Request(hostUrl, {
        method: 'POST',
        headers: {
          host: `${slugA}.${BASE_DOMAIN}`,
          origin: `https://${slugA}.${BASE_DOMAIN}`,
          'content-type': 'application/json',
        },
        body: stream,
        duplex: 'half',
      } as RequestInit),
      url: new URL(hostUrl),
      params: { path: 'orders' },
      locals: {},
      getClientAddress: () => '203.0.113.77',
    } as never);

    // Wait until `admitShellGuest` has already succeeded and `runGuestCreate` is awaiting the body stream
    await gateReady;

    // Recreate `Order` (remove + define again; also keep `Catalog` public read so guest admission itself isn't empty)
    await runAs(h.a, async () => {
      const host = await hostFor('live');
      await host.execute(
        hostOwner(host),
        { type: 'removeModel', model: 'Order' },
        { author: 'test', approved: true },
      );
      await host.execute(
        hostOwner(host),
        {
          type: 'defineModel',
          name: 'Order',
          fields: { customerEmail: { type: 'text', required: true } },
        },
        { author: 'test', approved: true },
      );
      await host.execute(
        hostOwner(host),
        {
          type: 'defineModel',
          name: 'Catalog',
          fields: { title: { type: 'text', required: true } },
        },
        { author: 'test', approved: true },
      );
    });
    expect(
      (
        await accessPUT(
          ownerAccessEvent(h.a, 'PUT', {
            audience: 'guest',
            model: 'Catalog',
            action: 'read',
            allowed: true,
          }),
        )
      ).status,
    ).toBe(200);

    releaseBody();
    const postRes = await inFlightPost;
    expect(postRes.status).toBe(403);
    await runAs(h.a, async () => {
      const host = await hostFor('live');
      expect(await host.list(hostOwner(host), 'Order')).toEqual([]);
    });

    // 6. Queued-recreation race: guest GET and POST admitted/revalidated BEFORE a
    //    queued remove+recreate commits on `AppHost.queue` still fail closed (403)
    //    once `this.queue` settles (`expectedVersion` mismatch in `AppHost.onApp`).
    expect(
      (
        await accessPUT(
          ownerAccessEvent(h.a, 'PUT', {
            audience: 'guest',
            model: 'Order',
            action: 'create',
            allowed: true,
            allowedFields: ['customerEmail'],
          }),
        )
      ).status,
    ).toBe(200);

    const liveHost = await runAs(h.a, () => hostFor('live'));
    const queuedRecreation = runAs(h.a, async () => {
      await liveHost.execute(
        hostOwner(liveHost),
        { type: 'removeModel', model: 'Catalog' },
        { author: 'test', approved: true },
      );
      await liveHost.execute(
        hostOwner(liveHost),
        {
          type: 'defineModel',
          name: 'Catalog',
          fields: { title: { type: 'text', required: true } },
        },
        { author: 'test', approved: true },
      );
      await liveHost.execute(
        hostOwner(liveHost),
        { type: 'removeModel', model: 'Order' },
        { author: 'test', approved: true },
      );
      await liveHost.execute(
        hostOwner(liveHost),
        {
          type: 'defineModel',
          name: 'Order',
          fields: { customerEmail: { type: 'text', required: true } },
        },
        { author: 'test', approved: true },
      );
    });

    // Launch guest GET + POST concurrently while `liveHost.execute` is booting the replacement workers
    const [concurrentRead, concurrentCreate] = await Promise.all([
      appGET(
        guestEvent(slugA, '/api/app/catalogs', {
          params: { path: 'catalogs' },
        }),
      ),
      appPOST(
        guestEvent(slugA, '/api/app/orders', {
          method: 'POST',
          params: { path: 'orders' },
          origin: `https://${slugA}.${BASE_DOMAIN}`,
          body: { customerEmail: 'queued-race@example.test' },
        }),
      ),
      queuedRecreation,
    ]);
    expect([401, 403]).toContain(concurrentRead.status);
    expect([401, 403]).toContain(concurrentCreate.status);
    await runAs(h.a, async () => {
      const host = await hostFor('live');
      expect(await host.list(hostOwner(host), 'Order')).toEqual([]);
    });

    // Re-grant `Catalog` read once so step 7 can verify `unstage(..., null)` clearing
    expect(
      (
        await accessPUT(
          ownerAccessEvent(h.a, 'PUT', {
            audience: 'guest',
            model: 'Catalog',
            action: 'read',
            allowed: true,
          }),
        )
      ).status,
    ).toBe(200);

    // 7. `unstage(..., null)` clears remaining guest grants
    expect(await countGuestArtifacts('Catalog', 'u_catalogs')).toEqual({
      configs: 1,
      slugs: 1,
    });
    await runAs(h.a, async () => {
      const s = new ShellVersionStore(await getShellDb(), h.a.tenantId);
      await s.unstage([], null);
    });
    expect(await countGuestArtifacts('Catalog', 'u_catalogs')).toEqual({
      configs: 0,
      slugs: 0,
    });
  });
});
