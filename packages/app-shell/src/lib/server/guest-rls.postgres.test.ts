// Registered `test:postgres` proof for per-model guest access, create-only RLS
// (`INSERT` with no `SELECT` visibility), two-tenant isolation across both
// `shell.db` and `app_<32hex>`, and fail-closed `NOSUPERUSER NOBYPASSRLS` +
// forced-RLS posture verification (#5197 G1, G2, G3).
//
// Runs on PGlite AND on real PostgreSQL when `SMRT_TEST_POSTGRES_URL` is set.

import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import { TenantCollection } from '@happyvertical/smrt-users';
import { postgresPrincipalSettings } from '@happyvertical/smrt-users/postgres-settings';
import { getDatabase } from '@happyvertical/sql';
import { importPGlite } from '@happyvertical/sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DatabaseConfig } from '../../engine/db/index.ts';
import { appRoles, provisionAppRoles } from '../../engine/db/roles.ts';
import type { AppLimits } from '../../engine/index.ts';
import {
  GET as appGET,
  OPTIONS as appOPTIONS,
  POST as appPOST,
} from '../../routes/api/app/[...path]/+server.ts';
import { PUT as accessPUT } from '../../routes/api/shell/access/+server.ts';
import {
  GET as recordsGET,
  POST as recordsPOST,
} from '../../routes/api/shell/records/[model]/+server.ts';
import { hostOwner } from '../../test/engine-principal.ts';
import { App } from '../objects/App.ts';
import { applyOwnBatch } from './approvals.ts';
import { changesState, flushChecks } from './changes.ts';
import { type CloudHarness, openCloudShell } from './cloud-test-support.ts';
import { resetGuestAccess } from './guest-access.ts';
import { appSchemaName, closeHost, getShellDb, hostFor } from './host.ts';
import { type Principal, runAs } from './owner.ts';
import { applyShellRls, bindShellScope } from './shell-tenancy.ts';
import { ShellVersionStore } from './version-store.ts';

const serverUrl = process.env.SMRT_TEST_POSTGRES_URL;
const backends = ['pglite', ...(serverUrl ? ['postgres'] : [])] as const;

type Db = Awaited<ReturnType<typeof getDatabase>>;
const rowsOf = (r: unknown): Array<Record<string, any>> =>
  ((Array.isArray(r) ? r : (r as { rows?: unknown[] })?.rows) ?? []) as Array<
    Record<string, any>
  >;

const BASE_DOMAIN = 'apps.example.test';

describe.each(
  backends,
)('guest access & cross-site allow-list under forced PostgreSQL RLS (%s)', (backend) => {
  const tag = Math.random().toString(36).slice(2, 8);
  const role = `guest_rls_${tag}`;
  const schema = `guest_rls_${tag}`;
  const password = randomUUID();
  let admin: Db;
  let db: Db;
  let pglite: any;
  let appsPglite: any;
  let h: CloudHarness;
  let slugA = '';
  let slugB = '';
  let appSchemaA = '';
  let currentAppLimits: AppLimits | undefined;

  const roleUrl = (): string => {
    const url = new URL(serverUrl as string);
    url.username = role;
    url.password = password;
    url.searchParams.set('options', `-c search_path=${schema}`);
    return url.toString();
  };

  const roleDb = async (): Promise<Db> => {
    if (backend === 'postgres') {
      return getDatabase({
        type: 'postgres',
        url: roleUrl(),
        max: 4,
        cache: false,
      } as never);
    }
    await pglite.exec(`SET ROLE "${role}"; SET search_path TO "${schema}"`);
    return getDatabase({ type: 'pglite', client: pglite } as never);
  };

  beforeAll(async () => {
    if (backend === 'postgres') {
      admin = await getDatabase({
        type: 'postgres',
        url: serverUrl,
        max: 2,
        cache: false,
      } as never);
    } else {
      const { PGlite } = await importPGlite();
      pglite = await PGlite.create();
      appsPglite = await PGlite.create();
      admin = await getDatabase({ type: 'pglite', client: pglite } as never);
    }

    await admin.query(
      `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS`,
    );
    if (backend === 'postgres') {
      const major = Math.floor(
        Number(
          rowsOf(await admin.query('SHOW server_version_num'))[0]
            ?.server_version_num,
        ) / 10000,
      );
      await admin.query(
        major >= 16
          ? `GRANT "${role}" TO CURRENT_USER WITH SET TRUE, INHERIT TRUE`
          : `GRANT "${role}" TO CURRENT_USER`,
      );
      const dbName = String(
        rowsOf(await admin.query('SELECT current_database() AS n'))[0]?.n,
      );
      await admin.query(
        `GRANT CREATE, TEMPORARY ON DATABASE "${dbName.replace(/"/g, '""')}" TO "${role}"`,
      );
    }

    await admin.query(`CREATE SCHEMA "${schema}" AUTHORIZATION "${role}"`);
    db = await roleDb();
    const appsAdmin =
      backend === 'postgres'
        ? admin
        : await getDatabase({ type: 'pglite', client: appsPglite } as never);

    h = await openCloudShell(
      {
        appDatabase: {
          config: (appSchema): DatabaseConfig =>
            backend === 'postgres'
              ? {
                  kind: 'postgres',
                  schema: appSchema,
                  connection: { url: roleUrl(), max: 2 },
                }
              : {
                  kind: 'pglite',
                  schema: appSchema,
                  client: appsPglite,
                  roles: appRoles(appSchema),
                },
          provision: async (appSchema) => {
            if (backend === 'postgres')
              await admin.query(
                `CREATE SCHEMA IF NOT EXISTS "${appSchema}" AUTHORIZATION "${role}"`,
              );
            else {
              await appsPglite.exec(
                `CREATE SCHEMA IF NOT EXISTS "${appSchema}"`,
              );
              await provisionAppRoles(
                appsAdmin as never,
                appSchema,
                'postgres',
              );
            }
          },
        },
        tenantBaseDomain: () => BASE_DOMAIN,
        appLimits: () => currentAppLimits,
      },
      {
        db,
        afterOwners: async (handle) => {
          const problems = await applyShellRls(handle as never);
          expect(problems).toEqual([]);
        },
      },
    );

    await withSystemContext(async () => {
      const tenants = await TenantCollection.create({ db });
      slugA = (await tenants.get({ id: h.a.tenantId }))?.slug ?? '';
      slugB = (await tenants.get({ id: h.b.tenantId }))?.slug ?? '';
    });

    // Build Tenant A and Tenant B apps on real PostgreSQL / PGlite schemas.
    await runAs(h.a, async () => {
      await App.defineModel('Catalog', {
        title: { type: 'text', required: true },
      });
      await App.defineModel('Order', {
        customerEmail: { type: 'text', required: true },
        note: { type: 'text' },
        secretAdminFlag: { type: 'text' },
      });
      await changesState();
    });
    await flushChecks();
    await runAs(h.a, async () => applyOwnBatch((await changesState()).digest));
    await runAs(h.a, async () => {
      const host = await hostFor('live');
      await host.create(hostOwner(host), 'Catalog', { title: 'Ann Public' });
      const appRow = await new ShellVersionStore(
        await getShellDb(),
        h.a.tenantId,
      ).appRow();
      appSchemaA = appSchemaName(h.a.tenantId, appRow.id as string);
    });

    await runAs(h.b, async () => {
      await App.defineModel('Catalog', {
        title: { type: 'text', required: true },
      });
      await App.defineModel('Order', {
        customerEmail: { type: 'text', required: true },
      });
      await changesState();
    });
    await flushChecks();
    await runAs(h.b, async () => applyOwnBatch((await changesState()).digest));
    await runAs(h.b, async () => {
      const host = await hostFor('live');
      await host.create(hostOwner(host), 'Catalog', { title: 'Bob Catalog' });
    });
    // Two tenants, two apps and their schemas: over a minute on a busy runner.
  }, 180_000);

  afterAll(async () => {
    await resetGuestAccess();
    await h?.close();
    if (backend === 'postgres') {
      await db?.close?.();
      const attempt = async (sql: string) => {
        try {
          await admin.query(sql);
        } catch {
          /* best effort teardown */
        }
      };
      const owned = rowsOf(
        await admin.query(
          `SELECT nspname FROM pg_namespace WHERE nspname LIKE 'app\\_%' AND nspowner = (SELECT oid FROM pg_roles WHERE rolname = '${role}')`,
        ),
      ).map((r) => String(r.nspname));
      for (const name of owned)
        await attempt(`DROP SCHEMA IF EXISTS "${name}" CASCADE`);
      await attempt(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await attempt(`DROP ROLE IF EXISTS "${role}"`);
      await admin.close?.();
    } else {
      await pglite?.exec('RESET ROLE').catch(() => {});
      await appsPglite?.exec('RESET ROLE').catch(() => {});
      await pglite?.close?.();
      await appsPglite?.close?.();
    }
    rmSync(h?.dir ?? '', { recursive: true, force: true });
  });

  const putAccess = (who: Principal, sub: string, body: unknown) => {
    const url = new URL(`https://${sub}.${BASE_DOMAIN}/api/shell/access`);
    return accessPUT({
      url,
      params: {},
      request: new Request(url, {
        method: 'PUT',
        headers: {
          host: url.host,
          origin: url.origin,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
      locals: {
        user: { id: who.id },
        tenantId: who.tenantId,
        permissions: [],
      },
    } as never);
  };

  const guestReq = (
    sub: string,
    pathname: string,
    opts: {
      method?: string;
      params?: Record<string, string>;
      origin?: string;
      body?: unknown;
    } = {},
  ) => {
    const method = opts.method ?? 'GET';
    const host = `${sub}.${BASE_DOMAIN}`;
    const url = new URL(`https://${host}${pathname}`);
    const headers = new Headers({ host });
    if (opts.origin) headers.set('origin', opts.origin);
    if (opts.body !== undefined)
      headers.set('content-type', 'application/json');
    return {
      url,
      params: opts.params ?? {},
      request: new Request(url, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      }),
      locals: { user: null, tenantId: null },
      getClientAddress: () => '203.0.113.77',
    } as never;
  };

  it('isolates guest_model_configs and tenant_allowed_origins per tenant via forced RLS in shell.db', async () => {
    expect(
      (
        await putAccess(h.a, slugA, {
          audience: 'guest',
          model: 'Catalog',
          action: 'read',
          allowed: true,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await putAccess(h.a, slugA, {
          audience: 'guest',
          model: 'Order',
          action: 'create',
          allowed: true,
          allowedFields: ['customerEmail', 'note'],
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await putAccess(h.a, slugA, {
          allowedOrigins: ['https://ann-site.example'],
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await putAccess(h.b, slugB, {
          audience: 'guest',
          model: 'Catalog',
          action: 'read',
          allowed: true,
        })
      ).status,
    ).toBe(200);

    // Raw SQL as Bob (bypassing ORM interceptor) sees zero of Ann's guest configs or origins!
    for (const table of ['guest_model_configs', 'tenant_allowed_origins']) {
      const annIds = await (
        db as Required<Pick<Db, 'transaction'>>
      ).transaction(async (tx) => {
        await bindShellScope(tx as never, { tenantId: null, system: true });
        return rowsOf(
          await tx.query(`SELECT id FROM ${table} WHERE tenant_id = ?`, [
            h.a.tenantId,
          ]),
        ).map((r) => r.id);
      });
      expect(annIds.length, table).toBeGreaterThan(0);

      const seenByBob = await runAs(h.b, async () =>
        rowsOf(
          await (await getShellDb()).query(
            `SELECT id FROM ${table} WHERE id IN (${annIds.map(() => '?').join(', ')})`,
            annIds,
          ),
        ),
      );
      expect(seenByBob, `${table} leaked to Bob`).toEqual([]);
    }
  });

  it('allows legacy guest browse but refuses explicit exact search', async () => {
    const route = (query: string) =>
      recordsGET(
        guestReq(slugA, `/api/shell/records/Catalog${query}`, {
          params: { model: 'Catalog' },
        }),
      );
    const browse = await route('');
    expect(browse.status).toBe(200);
    expect(await browse.json()).toMatchObject({
      records: [{ title: 'Ann Public' }],
    });
    const refused = await route('?search=1&q=Ann');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({
      error: 'Record search is unavailable to this caller.',
    });
  });

  it('proves two-tenant guest isolation and create-only INSERT with NO SELECT policy match on PostgreSQL', async () => {
    // 1. Ann's guest reads ONLY Ann's Catalog; Bob's guest reads ONLY Bob's Catalog
    const annCat = await appGET(
      guestReq(slugA, '/api/app/catalogs', { params: { path: 'catalogs' } }),
    );
    expect(annCat.status).toBe(200);
    expect((await annCat.json()).map((r: any) => r.title)).toEqual([
      'Ann Public',
    ]);

    const bobCat = await appGET(
      guestReq(slugB, '/api/app/catalogs', { params: { path: 'catalogs' } }),
    );
    expect(bobCat.status).toBe(200);
    expect((await bobCat.json()).map((r: any) => r.title)).toEqual([
      'Bob Catalog',
    ]);

    // 2. Cross-site allow-list (`https://ann-site.example`) admits Ann's create-only Order submission (`201` empty body)
    const pre = await appOPTIONS(
      guestReq(slugA, '/api/app/orders', {
        method: 'OPTIONS',
        params: { path: 'orders' },
        origin: 'https://ann-site.example',
      }),
    );
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe(
      'https://ann-site.example',
    );
    expect(pre.headers.get('access-control-allow-credentials')).toBeNull();

    const created = await appPOST(
      guestReq(slugA, '/api/app/orders', {
        method: 'POST',
        params: { path: 'orders' },
        origin: 'https://ann-site.example',
        body: {
          customerEmail: 'pg-guest@example.test',
          note: 'hello from postgres',
          secretAdminFlag: 'forged',
          tenantId: h.b.tenantId,
        },
      }),
    );
    expect(created.status).toBe(201);
    expect(await created.text()).toBe('');
    expect(created.headers.get('location')).toBeNull();

    // Same create-only submission via /api/shell/records/Order also succeeds with 201 empty body
    const createdShell = await recordsPOST(
      guestReq(slugA, '/api/shell/records/Order', {
        method: 'POST',
        params: { model: 'Order' },
        origin: `https://${slugA}.${BASE_DOMAIN}`,
        body: {
          customerEmail: 'pg-guest-2@example.test',
          note: 'shell route',
        },
      }),
    );
    expect(createdShell.status).toBe(201);
    expect(await createdShell.text()).toBe('');

    // 3. Prove at the PostgreSQL RLS layer that the create-only guest principal (`u_orders.create` ONLY)
    //    CANNOT SELECT any row from `app_<32hex>.u_orders`, while Ann's owner sees both rows and Bob has 0!
    const appDb =
      backend === 'postgres'
        ? await getDatabase({
            type: 'postgres',
            url: roleUrl(),
            max: 1,
            cache: false,
          } as never)
        : await getDatabase({ type: 'pglite', client: appsPglite } as never);
    try {
      const guestRlsSelect = await (
        appDb as Required<Pick<Db, 'transaction'>>
      ).transaction(async (tx) => {
        await tx.query('SELECT set_config(?, ?, true)', [
          'search_path',
          `"${appSchemaA}"`,
        ]);
        for (const [k, v] of postgresPrincipalSettings({
          tenantId: h.a.tenantId,
          userId: null,
          session: null,
          sessionId: null,
          permissions: ['u_orders.create'],
          superAdminBypass: false,
          systemContext: false,
        })) {
          await tx.query('SELECT set_config(?, ?, true)', [k, v]);
        }
        if (backend === 'pglite') {
          await tx.query(`SET LOCAL ROLE "${appRoles(appSchemaA).app}"`);
        }
        return rowsOf(
          await tx.query(
            `SELECT id, customer_email FROM "${appSchemaA}"."u_orders"`,
          ),
        );
      });
      expect(guestRlsSelect).toEqual([]);
    } finally {
      if (backend === 'postgres') await appDb.close?.();
    }

    // HTTP GET on create-only Order is also 403, and Bob's orders stay empty + 403
    expect(
      (
        await recordsGET(
          guestReq(slugA, '/api/shell/records/Order', {
            params: { model: 'Order' },
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await appPOST(
          guestReq(slugB, '/api/app/orders', {
            method: 'POST',
            params: { path: 'orders' },
            origin: `https://${slugB}.${BASE_DOMAIN}`,
            body: { customerEmail: 'bob@example.test' },
          }),
        )
      ).status,
    ).toBe(403);

    await runAs(h.a, async () => {
      const host = await hostFor('live');
      const orders = await host.list(hostOwner(host), 'Order');
      expect(orders).toHaveLength(2);
      expect(orders.every((o) => o.secretAdminFlag === '')).toBe(true);
    });
    await runAs(h.b, async () => {
      const host = await hostFor('live');
      expect(await host.list(hostOwner(host), 'Order')).toEqual([]);
    });
  });

  it('fails closed (401) immediately without cache reset when FORCE RLS is removed from an app table or _smrt_tenant_guest_grants', async () => {
    // Warm up with a live 200 guest read first so any stale posture cache would mask tampering.
    expect(
      (
        await appGET(
          guestReq(slugA, '/api/app/catalogs', {
            params: { path: 'catalogs' },
          }),
        )
      ).status,
    ).toBe(200);

    const targetDb =
      backend === 'postgres'
        ? admin
        : await getDatabase({ type: 'pglite', client: appsPglite } as never);
    await targetDb.query(
      `ALTER TABLE "${appSchemaA}"."u_orders" NO FORCE ROW LEVEL SECURITY`,
    );
    try {
      const res = await appGET(
        guestReq(slugA, '/api/app/catalogs', {
          params: { path: 'catalogs' },
        }),
      );
      expect(res.status).toBe(401);
    } finally {
      await targetDb.query(
        `ALTER TABLE "${appSchemaA}"."u_orders" FORCE ROW LEVEL SECURITY`,
      );
    }

    // Restoring FORCE ROW LEVEL SECURITY immediately restores guest access (no resetGuestAccess).
    expect(
      (
        await appGET(
          guestReq(slugA, '/api/app/catalogs', {
            params: { path: 'catalogs' },
          }),
        )
      ).status,
    ).toBe(200);

    // Tamper with `tenant_guest_grants` in shell.db while all app tables stay forced:
    await db.query(
      `ALTER TABLE "${schema}"."tenant_guest_grants" NO FORCE ROW LEVEL SECURITY`,
    );
    try {
      const res = await appGET(
        guestReq(slugA, '/api/app/catalogs', {
          params: { path: 'catalogs' },
        }),
      );
      expect(res.status).toBe(401);
    } finally {
      await db.query(
        `ALTER TABLE "${schema}"."tenant_guest_grants" FORCE ROW LEVEL SECURITY`,
      );
    }

    const ok = await appGET(
      guestReq(slugA, '/api/app/catalogs', { params: { path: 'catalogs' } }),
    );
    expect(ok.status).toBe(200);
  });

  it('enforces AppCaps (maxRowsPerModel & maxRows) on create-only guest submissions despite zero SELECT RLS visibility', async () => {
    await resetGuestAccess();
    // Ann already has 2 Order rows and 1 Catalog row from earlier tests.
    currentAppLimits = { maxRowsPerModel: 3, maxRows: 4 };
    await closeHost();
    try {
      // 3rd Order row (total rows = 4: 1 Catalog + 3 Order) is within cap -> 201
      const third = await appPOST(
        guestReq(slugA, '/api/app/orders', {
          method: 'POST',
          params: { path: 'orders' },
          origin: `https://${slugA}.${BASE_DOMAIN}`,
          body: { customerEmail: 'cap-3@example.test', note: 'fits cap' },
        }),
      );
      expect(third.status).toBe(201);

      // 4th Order row exceeds maxRowsPerModel (3) AND maxRows (4) -> 429 app_limit!
      const fourth = await appPOST(
        guestReq(slugA, '/api/app/orders', {
          method: 'POST',
          params: { path: 'orders' },
          origin: `https://${slugA}.${BASE_DOMAIN}`,
          body: { customerEmail: 'cap-4@example.test', note: 'over cap' },
        }),
      );
      expect(fourth.status).toBe(429);
      const body = await fourth.json();
      expect(body).toEqual({
        error: 'submission limit reached',
        code: 'app_limit',
      });

      // Verify row count stayed strictly at 3 (no silent bypass under create-only RLS).
      await runAs(h.a, async () => {
        const host = await hostFor('live');
        expect(await host.list(hostOwner(host), 'Order')).toHaveLength(3);
      });
    } finally {
      currentAppLimits = undefined;
      await closeHost();
    }
  });
});
