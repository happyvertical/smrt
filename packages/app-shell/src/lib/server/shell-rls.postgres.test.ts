// The shell's own tables under `required` tenancy and forced row-level
// security (#5191): the registered `test:postgres` suite. It runs on an
// in-process PGlite (its twin) and ALSO on a real server when
// `SMRT_TEST_POSTGRES_URL` is set (CI's "Registered PostgreSQL Suites" lane).
//
// The shell's login here is a NOSUPERUSER NOBYPASSRLS role that OWNS the
// tables (the single-login profile: only FORCE keeps the policies on an
// owner). Two owners share the database. The assertions go AROUND the
// application layer on purpose (raw SQL names the other owner's row id,
// which the tenancy interceptor never sees), so they fail when the policies
// are removed: the last test shows what the same read returns without them.

import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { postgresPrincipalSettings } from '@happyvertical/smrt-users/postgres-settings';
import {
  createSheet,
  createWorkbook,
  getSpreadsheets,
  parseFormula,
} from '@happyvertical/spreadsheets';
import { getDatabase } from '@happyvertical/sql';
import { importPGlite } from '@happyvertical/sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DatabaseConfig } from '../../engine/db/index.ts';
import * as applyRoute from '../../routes/api/shell/changes/apply/+server.ts';
import { POST as discardRoute } from '../../routes/api/shell/changes/discard/+server.ts';
import { POST as createRecord } from '../../routes/api/shell/records/[model]/+server.ts';
import { App } from '../objects/App.ts';
import { ApprovalCollection } from '../objects/Approval.ts';
import { CloudWorkbookImportCollection } from '../objects/CloudWorkbookImport.ts';
import { ownerTenantFor } from './accounts.ts';
import { applyOwnBatch } from './approvals.ts';
import { reviewBatch } from './change-review.ts';
import { changesState, flushChecks } from './changes.ts';
import {
  cleanupExpiredCloudWorkbookSource,
  reviewCloudImport,
  reviseCloudImport,
  startCloudImport,
} from './cloud-import.ts';
import { type CloudHarness, openCloudShell } from './cloud-test-support.ts';
import { discardNow } from './drafts.ts';
import {
  closeOwnApp,
  getDraftSlot,
  getHost,
  getLiveStore,
  getShellDb,
  openHost,
} from './host.ts';
import { principalFor, runAs } from './owner.ts';
import { REMOTE_MCP_SCOPE } from './remote-mcp-contract.ts';
import { createRemoteMcpServer } from './remote-mcp-tools.ts';
import {
  ALLOW_RLS_BYPASS_ENV,
  applyShellRls,
  bindShellScope,
  protectShellTables,
  SHELL_PROTECTED_EXTERNAL_MODELS,
  SHELL_RLS_POLICY_VERSION,
  SHELL_TENANT_MODELS,
  shellPoliciesCurrent,
  shellPolicyDigest,
  shellPolicyStatementDigest,
  shellPolicyStatus,
  shellRlsState,
} from './shell-tenancy.ts';

const serverUrl = process.env.SMRT_TEST_POSTGRES_URL;
const backends = ['pglite', ...(serverUrl ? ['postgres'] : [])] as const;

type Db = Awaited<ReturnType<typeof getDatabase>>;
const rowsOf = (r: unknown): Array<Record<string, any>> =>
  ((Array.isArray(r) ? r : (r as { rows?: unknown[] })?.rows) ?? []) as Array<
    Record<string, any>
  >;

describe.each(backends)('shell tables, forced RLS (%s)', (backend) => {
  const tag = Math.random().toString(36).slice(2, 8);
  const role = `shell_rls_${tag}`;
  const schema = `shell_rls_${tag}`;
  const password = randomUUID();
  let admin: Db;
  let db: Db;
  let pglite: any;
  // PGlite has one connection, so the apps get an instance of their own (the
  // hosted claim and the shell's handle are different connections on a server).
  let appsPglite: any;
  let h: CloudHarness;
  let problems: string[] = [];

  /** The role's URL, its default schema the test schema (where the shell's tables are). */
  const roleUrl = (): string => {
    const url = new URL(serverUrl as string);
    url.username = role;
    url.password = password;
    url.searchParams.set(
      'options',
      `-c search_path=${schema} -c timezone=America/Chicago`,
    );
    return url.toString();
  };
  /** The role's own handle, pinned to the test schema. */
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
      // A non-superuser CI login that made the role holds only ADMIN OPTION on it
      // (16+); `CREATE SCHEMA ... AUTHORIZATION` needs SET and the cleanup (DROP of
      // what the role owns) needs INHERIT.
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
    }
    if (backend === 'postgres') {
      // The single-login profile's login is the deployment's admin: it may
      // create schemas (a draft's side schema, an app's copy) in its database
      // (cloud-profile.md: "Needs a PostgreSQL role that may CREATE SCHEMA").
      const dbName = String(
        rowsOf(await admin.query('SELECT current_database() AS n'))[0]?.n,
      );
      await admin.query(
        `GRANT CREATE, TEMPORARY ON DATABASE "${dbName.replace(/"/g, '""')}" TO "${role}"`,
      );
    }
    await admin.query(`CREATE SCHEMA "${schema}" AUTHORIZATION "${role}"`);
    // The deployment's login owns everything it makes, as a single-login
    // deployment's does.
    db = await roleDb();
    h = await openCloudShell(
      {
        // The apps live on the same server, so a publish runs inside the hosted
        // claim's own transaction with the shell's rows (store-in-swap): that
        // transaction is one the shell's handle did not open.
        appDatabase: {
          config: (appSchema): DatabaseConfig =>
            backend === 'postgres'
              ? {
                  kind: 'postgres',
                  schema: appSchema,
                  connection: { url: roleUrl(), max: 2 },
                }
              : { kind: 'pglite', schema: appSchema, client: appsPglite },
          provision: async (appSchema) => {
            if (backend === 'postgres')
              await admin.query(
                `CREATE SCHEMA IF NOT EXISTS "${appSchema}" AUTHORIZATION "${role}"`,
              );
            else
              await appsPglite.exec(
                `CREATE SCHEMA IF NOT EXISTS "${appSchema}"`,
              );
          },
        },
      },
      {
        db,
        afterOwners: async (handle) => {
          problems = await applyShellRls(handle as never);
        },
      },
    );
  });
  afterAll(async () => {
    await h?.close();
    if (backend === 'postgres') {
      await db?.close?.();
      // Best effort: the CI database is made for this job and dropped with it.
      const attempt = async (sql: string) => {
        try {
          await admin.query(sql);
        } catch {
          /* leave it to the database's own teardown */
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
      await pglite.exec('RESET ROLE');
      await pglite.close();
      await appsPglite.close();
    }
    rmSync(h?.dir ?? '', { recursive: true, force: true });
  });

  /** A raw read of `table` as `who`, through the shell's own tenant-bound handle. */
  const rawAs = (who: CloudHarness['a'], sql: string, params: unknown[] = []) =>
    runAs(who, async () =>
      rowsOf(await (await getShellDb()).query(sql, params)),
    );
  /**
   * The same read with no tenant in the way: a transaction that carries the
   * engine's system context (no production code path does this; it counts
   * every owner's rows).
   */
  const everything = (sql: string, params: unknown[] = []) =>
    (db as Required<Pick<Db, 'transaction'>>).transaction(async (tx) => {
      await bindShellScope(tx as never, { tenantId: null, system: true });
      return rowsOf(await tx.query(sql, params));
    });

  it('changes nothing on a start that finds the policies current (no DDL under live traffic)', async () => {
    const statements: string[] = [];
    const spy = {
      engine: 'pglite',
      query: (sql: string, ...params: unknown[]) => {
        statements.push(sql);
        return db.query(sql, ...params);
      },
      transaction: undefined,
    };
    await applyShellRls(spy as never);
    expect(
      statements.filter((q) => /\b(CREATE|DROP|ALTER)\b/i.test(q)),
    ).toEqual([]);
  });

  describe('the policies are compared in full, not by count', () => {
    /** Every policy and helper body, as the catalog holds them. */
    const catalog = async () =>
      JSON.stringify([
        rowsOf(
          await db.query(
            `SELECT c.relname AS t, p.polname AS n, p.polcmd AS cmd, pg_get_expr(p.polqual, p.polrelid) AS q, pg_get_expr(p.polwithcheck, p.polrelid) AS w
               FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
              WHERE c.relnamespace = to_regnamespace('${schema}') ORDER BY 1, 2`,
          ),
        ),
        rowsOf(
          await db.query(
            `SELECT proname AS n, prosrc AS src FROM pg_proc WHERE pronamespace = to_regnamespace('${schema}') AND proname LIKE 'smrt\\_%' ORDER BY 1`,
          ),
        ),
      ]);
    const selectPolicy = async () =>
      String(
        rowsOf(
          await db.query(
            `SELECT p.polname AS n FROM pg_policy p WHERE p.polrelid = to_regclass('"${schema}"."apps"') AND p.polcmd = 'r'`,
          ),
        )[0]?.n,
      );
    const restores = async (tamper: () => Promise<void>) => {
      const original = await catalog();
      expect(await shellPoliciesCurrent(db as never)).toBe(true);
      await tamper();
      expect(await catalog()).not.toBe(original);
      // The check says so, whatever the tampering kept the same (a count, a name).
      expect(await shellPoliciesCurrent(db as never)).toBe(false);
      await applyShellRls(db as never);
      expect(await catalog()).toBe(original);
      expect(await shellPoliciesCurrent(db as never)).toBe(true);
    };

    it('a weakened predicate is stale and re-applied', async () => {
      await restores(async () => {
        await db.query(
          `ALTER POLICY "${await selectPolicy()}" ON "${schema}"."apps" USING (true)`,
        );
      });
    });

    it('a dropped policy plus a bogus one (same count) is stale and re-applied', async () => {
      await restores(async () => {
        await db.query(
          `DROP POLICY "${await selectPolicy()}" ON "${schema}"."apps"`,
        );
        await db.query(
          `CREATE POLICY bogus_open ON "${schema}"."apps" FOR SELECT USING (true)`,
        );
      });
    });

    it('a helper function rewritten behind the policies is stale and re-applied', async () => {
      await restores(async () => {
        await db.query(
          `CREATE OR REPLACE FUNCTION "${schema}".smrt_has_permission(required_permission text) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT true'`,
        );
      });
    });
  });

  describe('the policy set carries an ordered version', () => {
    const stampOf = async () =>
      String(
        rowsOf(
          await db.query(
            `SELECT obj_description(to_regclass('"${schema}"."apps"'), 'pg_class') AS s`,
          ),
        )[0]?.s,
      );
    const catalogText = async () =>
      JSON.stringify(
        rowsOf(
          await db.query(
            `SELECT c.relname AS t, p.polname AS n, pg_get_expr(p.polqual, p.polrelid) AS q FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relnamespace = to_regnamespace('${schema}') ORDER BY 1, 2`,
          ),
        ),
      );

    it('pins the policy text to its version (bump SHELL_RLS_POLICY_VERSION when this digest changes)', async () => {
      const pinned: Record<number, string> = {
        1: '664b71d5cfa8cf2b546e0a13205a62dbf4b44390de58949e78729e148277e2b5',
        // v2 adds receive_links (the CLI receive link token, #5638).
        2: '7eea979dbbd5ea19ef8b3dc69f184f8f05d264ac1d96c8fe5a76fc2f432f8939',
        // v3 adds model_access_grants (per-model staff access, #5197).
        3: '12c848e56c5633597d7bae657e23fb7aeaaf12e5eeceacdaad154e038b97c5b2',
        // v4 adds guest_model_configs and tenant_allowed_origins (guest access & CORS allow-list, #5197).
        4: 'd475765ddc6a39932034f67f0a52dbcba98e176513aede651884f3d696e209e5',
        // v5 adds tenant_guest_grants to mandatory forced shell RLS (#5197).
        5: 'e54827c2aae7f66823bbbbcba261fba65d1b2133bb4dccfda51238c281c1c9f1',
        // v6 adds the hosted workbook store and hashes a canonical statement order.
        6: 'e79f38e97b8937fa1713cf856059263521f25d847298267e4f667b9f4a248289',
      };
      expect(await shellPolicyDigest('public')).toBe(
        pinned[SHELL_RLS_POLICY_VERSION],
      );
    });

    it('fingerprints the same v6 policy statements regardless of registration order', () => {
      const first = [
        'ALTER TABLE one ENABLE ROW LEVEL SECURITY',
        'ALTER TABLE two FORCE ROW LEVEL SECURITY',
      ];
      const reversed = first.toReversed();
      expect(shellPolicyStatementDigest(first, 6)).toBe(
        shellPolicyStatementDigest(reversed, 6),
      );
      expect(shellPolicyStatementDigest(first, 5)).not.toBe(
        shellPolicyStatementDigest(reversed, 5),
      );
      expect(shellPolicyStatementDigest(first, 6)).not.toBe(
        shellPolicyStatementDigest(
          [first[0], 'ALTER TABLE two NO FORCE ROW LEVEL SECURITY'],
          6,
        ),
      );
    });

    it('stamps the applied set with the version', async () => {
      expect(await stampOf()).toMatch(
        new RegExp(`^smrt-app-shell:rls:v${SHELL_RLS_POLICY_VERSION}:`),
      );
    });

    it('re-applies over an older (and an unversioned) stamp', async () => {
      const stamp = await stampOf();
      const unversioned = stamp.replace(/:v\d+:/, ':');
      await db.query(`COMMENT ON TABLE "${schema}"."apps" IS '${unversioned}'`);
      expect(await shellPolicyStatus(db as never)).toBe('stale');
      await applyShellRls(db as never);
      expect(await stampOf()).toBe(stamp);
      expect(await shellPolicyStatus(db as never)).toBe('current');
    });

    it('leaves a newer set alone, with a warning, and re-applies at its own version', async () => {
      const newer = SHELL_RLS_POLICY_VERSION + 1;
      await applyShellRls(db as never, { version: newer });
      const text = await catalogText();
      const stamp = await stampOf();
      expect(stamp).toMatch(new RegExp(`:v${newer}:`));
      // An older replica restarts: it must not put its set back.
      expect(await shellPolicyStatus(db as never)).toBe('newer');
      const statements: string[] = [];
      const warnings: Array<Record<string, unknown>> = [];
      const spy = {
        engine: 'pglite',
        query: (sql: string, ...params: unknown[]) => {
          statements.push(sql);
          return db.query(sql, ...params);
        },
        transaction: undefined,
      };
      await applyShellRls(spy as never, { warn: (e) => warnings.push(e) });
      expect(
        statements.filter((q) => /\b(CREATE|DROP|ALTER|COMMENT)\b/i.test(q)),
      ).toEqual([]);
      expect(warnings).toHaveLength(1);
      expect(await catalogText()).toBe(text);
      expect(await stampOf()).toBe(stamp);
      // The newer host itself stays current, and a later release re-applies.
      expect(await shellPolicyStatus(db as never, newer)).toBe('current');
      expect(await shellPolicyStatus(db as never, newer + 1)).toBe('stale');
      // Restore this release's version for the tests that follow.
      for (const r of rowsOf(
        await db.query(
          `SELECT c.relname AS t FROM pg_class c WHERE c.relnamespace = to_regnamespace('${schema}') AND obj_description(c.oid, 'pg_class') LIKE 'smrt-app-shell:rls:%'`,
        ),
      ))
        await db.query(`COMMENT ON TABLE "${schema}"."${r.t}" IS NULL`);
      await applyShellRls(db as never);
      expect(await shellPolicyStatus(db as never)).toBe('current');
    });
  });

  it('refuses to start on a login that bypasses row-level security, unless told loudly', async () => {
    // The shell's real login, except that the catalog says it bypasses (what a
    // superuser or BYPASSRLS role reports); everything else is the real database.
    const seen: Array<Record<string, unknown>> = [];
    const asSuper = {
      engine: 'pglite',
      query: async (sql: string, ...params: unknown[]) =>
        /pg_roles/.test(sql)
          ? { rows: [{ bypass: true }] }
          : db.query(sql, ...params),
    };
    await expect(
      protectShellTables(asSuper, { env: {}, warn: (e) => seen.push(e) }),
    ).rejects.toThrow(/bypasses row-level security/);
    expect(seen[0]).toMatchObject({ event: 'app-shell.database.rls-bypass' });
    seen.length = 0;
    await expect(
      protectShellTables(asSuper, {
        env: { [ALLOW_RLS_BYPASS_ENV]: '1' },
        warn: (e) => seen.push(e),
      }),
    ).resolves.toBeUndefined();
    expect(seen[0]).toMatchObject({
      event: 'app-shell.database.rls-bypass-allowed',
    });
  });

  /** Run what the generated decide route does as `who`, on a request database that carries `permissions`. */
  const decideAs = async (
    who: CloudHarness['a'],
    id: string,
    permissions: string[],
  ) => {
    const settings = postgresPrincipalSettings({
      tenantId: who.tenantId,
      userId: who.id,
      session: null,
      sessionId: null,
      permissions,
      superAdminBypass: false,
      systemContext: false,
    });
    const methods = new Set([
      'get',
      'list',
      'query',
      'insert',
      'update',
      'upsert',
      'delete',
      'count',
    ]);
    const requestDb = new Proxy(db, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && methods.has(prop))
          return (...args: unknown[]) =>
            (target as Required<Pick<Db, 'transaction'>>).transaction(
              async (tx) => {
                for (const [k, v] of settings)
                  await tx.query('SELECT set_config(?, ?, true)', [k, v]);
                return (
                  tx as never as Record<string, (...a: unknown[]) => unknown>
                )[prop](...args);
              },
            );
        const v = Reflect.get(target, prop, receiver);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    // The generated `POST /api/approvals/[id]/decide` (a build output, not in the
    // repository) does exactly this: the permission gate, the row loaded through
    // the request's own database (404 when it is not visible), then `decide`.
    if (!permissions.includes('approvals.update')) return { status: 403 };
    return runAs(who, async () => {
      const item = await (
        await ApprovalCollection.create({ db: requestDb as never })
      ).get(id);
      if (!item) return { status: 404 };
      return { status: 200, outcome: await item.decide(false) };
    });
  };

  it('lets an owner decide their own approval the way the generated route loads it, and nobody else’s', async () => {
    const pending: Record<string, string> = {};
    for (const owner of [h.a, h.b])
      pending[owner.tenantId] = await runAs(owner, async () => {
        const row = await (
          await ApprovalCollection.create({ db: await getShellDb() })
        ).create({
          status: 'pending',
          summary: 'x',
          actionKey: randomUUID(),
          requestedBy: owner.id,
          command: '{}',
          createdAt: new Date().toISOString(),
        });
        await row.save();
        return row.id as string;
      });
    const owned = ['approvals.read', 'approvals.update'];
    // Another owner's id: the policy hides the row, so the route says 404.
    expect((await decideAs(h.b, pending[h.a.tenantId], owned)).status).toBe(
      404,
    );
    // A session without the read permission sees nothing either.
    expect(
      (await decideAs(h.a, pending[h.a.tenantId], ['approvals.update'])).status,
    ).toBe(404);
    // The owner's own: loaded through their request database, decided by the shell.
    const mine = await decideAs(h.a, pending[h.a.tenantId], owned);
    expect(mine.status).toBe(200);
    expect(mine).toMatchObject({
      outcome: { id: pending[h.a.tenantId], status: 'denied' },
    });
    // And bob's own is still his to decide.
    expect((await decideAs(h.b, pending[h.b.tenantId], owned)).status).toBe(
      200,
    );
  });

  it('puts every shell table under forced row-level security and finds the login subject to it', async () => {
    expect(problems).toEqual([]);
    const state = await shellRlsState(db as never);
    expect(state.map((s) => s.table).sort()).toHaveLength(
      SHELL_TENANT_MODELS.length + SHELL_PROTECTED_EXTERNAL_MODELS.length,
    );
    for (const s of state)
      expect(s, s.table).toMatchObject({
        rls: true,
        forced: true,
        policies: 4,
      });
  });

  it('keeps each owner’s app, versions, approvals and drafts from the other, below the application layer', async () => {
    // ann builds something and starts changes waiting; bob does the same.
    await runAs(h.a, () =>
      App.defineModel('Chore', { title: { type: 'text' } }),
    );
    await runAs(h.b, () =>
      App.defineModel('Invoice', { number: { type: 'text' } }),
    );
    for (const owner of [h.a, h.b]) await runAs(owner, () => changesState());
    await flushChecks();
    await runAs(h.a, async () => applyOwnBatch((await changesState()).digest));
    await runAs(h.b, async () => applyOwnBatch((await changesState()).digest));

    // Each owner's rows exist (the system path counts every owner's)...
    const tables = ['apps', 'app_versions', 'approvals', 'app_drafts'];
    for (const table of tables) {
      const all = await everything(`SELECT id, tenant_id FROM ${table}`);
      const tenants = new Set(all.map((r) => String(r.tenant_id)));
      expect(tenants, table).toEqual(new Set([h.a.tenantId, h.b.tenantId]));
    }
    // ...and each owner reads only their own, even asking for the other's
    // row by id with raw SQL (the interceptor never sees raw SQL).
    for (const table of tables) {
      const theirs = (
        await everything(`SELECT id FROM ${table} WHERE tenant_id = ?`, [
          h.a.tenantId,
        ])
      ).map((r) => r.id);
      expect(theirs.length, table).toBeGreaterThan(0);
      const asBob = await rawAs(
        h.b,
        `SELECT id, tenant_id FROM ${table} WHERE id IN (${theirs.map(() => '?').join(', ')})`,
        theirs,
      );
      expect(asBob, `${table} as bob`).toEqual([]);
      const own = await rawAs(h.b, `SELECT tenant_id FROM ${table}`);
      expect(own.length, `${table} own`).toBeGreaterThan(0);
      for (const r of own) expect(String(r.tenant_id)).toBe(h.b.tenantId);
    }
  });

  it('refuses another owner’s write: nothing changes, nothing can be planted in their name', async () => {
    const appRow = (
      await everything('SELECT id, name FROM apps WHERE tenant_id = ?', [
        h.a.tenantId,
      ])
    )[0];
    // UPDATE and DELETE of ann's row by id, as bob: no row is visible to touch.
    const updated = await rawAs(
      h.b,
      'UPDATE apps SET name = ? WHERE id = ? RETURNING id',
      ['pwned', appRow.id],
    );
    expect(updated).toEqual([]);
    const deleted = await rawAs(
      h.b,
      'DELETE FROM apps WHERE id = ? RETURNING id',
      [appRow.id],
    );
    expect(deleted).toEqual([]);
    expect(
      (await everything('SELECT name FROM apps WHERE id = ?', [appRow.id]))[0]
        ?.name,
    ).toBe(appRow.name);
    // INSERT as bob into ann's tenant is refused by the policy itself.
    await expect(
      rawAs(
        h.b,
        'INSERT INTO app_drafts (id, tenant_id, status) VALUES (?, ?, ?)',
        [randomUUID(), h.a.tenantId, 'open'],
      ),
    ).rejects.toThrow(/row-level security|policy/i);
  });

  it('shows nothing to a connection that carries no tenant, owner or not', async () => {
    // The role owns the tables; with FORCE it is still subject to the
    // policies. A raw statement on the base handle (no settings) sees no rows
    // although rows exist.
    const exists = await everything('SELECT count(*) AS n FROM apps');
    expect(Number(exists[0].n)).toBeGreaterThan(0);
    const bare = await runAs(h.a, async () => {
      const handle = db as unknown as {
        query(sql: string): Promise<unknown>;
      };
      return rowsOf(await handle.query('SELECT id FROM apps'));
    });
    expect(bare).toEqual([]);
  });

  it('refuses a store call that has no tenant context at all', async () => {
    await expect(getShellDb()).rejects.toThrow();
    // A store holds its handle for its whole life: the tenant is read when
    // the operation runs, so a call made after the request ended is refused.
    const held = await runAs(h.a, () => getShellDb());
    await expect(held.query('SELECT id FROM apps')).rejects.toThrow(
      /no tenant context/,
    );
  });

  it('would show the other owner’s rows if the policy were not there (the test bites)', async () => {
    const tables = ['apps'];
    for (const table of tables)
      await db.query(
        `ALTER TABLE "${schema}"."${table}" NO FORCE ROW LEVEL SECURITY`,
      );
    for (const table of tables)
      await db.query(
        `ALTER TABLE "${schema}"."${table}" DISABLE ROW LEVEL SECURITY`,
      );
    try {
      const theirs = (
        await everything('SELECT id FROM apps WHERE tenant_id = ?', [
          h.a.tenantId,
        ])
      ).map((r) => r.id);
      const asBob = await rawAs(h.b, 'SELECT id FROM apps WHERE id = ?', [
        theirs[0],
      ]);
      expect(asBob.map((r) => r.id)).toEqual([theirs[0]]);
    } finally {
      await applyShellRls(db as never);
    }
    expect(
      await rawAs(h.b, 'SELECT id FROM apps WHERE tenant_id = ?', [
        h.a.tenantId,
      ]),
    ).toEqual([]);
  });
  it.skipIf(backend !== 'postgres')(
    'stages, recovers, revises and applies the scoped workbook once',
    async () => {
      // Vitest retries use the same suite database. Each attempt provisions
      // both tenants from fresh accounts and touches only their app rows.
      const attempt = randomUUID().replaceAll('-', '');
      const provisionOwner = async (name: string) => {
        const { id } = await h.newUser(
          `${name.toLowerCase()}-${attempt}@example.test`,
        );
        return { id, tenantId: await ownerTenantFor(db, { id, name }) };
      };
      const owner = await provisionOwner('Bakery');
      const neighbor = await provisionOwner('Neighbor');
      const denyCleanup = `deny_source_cleanup_${attempt}`;
      const denyPublish = `deny_publish_${attempt}`;
      const pin = await runAs(owner, async () => ({
        appId: (await (await getLiveStore()).appRow()).id as string,
      }));
      const products = createSheet('Products');
      const sales = createSheet('Sales');
      const notes = createSheet('Production Notes');
      const write = (
        sheet: typeof sales,
        rows: (string | number | Date | null)[][],
      ) => {
        for (const [i, row] of rows.entries()) {
          for (const [j, value] of row.entries()) {
            if (value === null) continue;
            const type =
              value instanceof Date
                ? 'date'
                : typeof value === 'string'
                  ? 'text'
                  : 'number';
            sheet.cells.set(i + 1, j + 1, { value, type });
          }
        }
      };
      write(products, [
        ['Product Code', 'Product Name'],
        ['BRD', 'Bread'],
        ['CAK', 'Cake'],
      ]);
      write(sales, [
        ['Date', 'Product Code', 'Qty', 'Receipt'],
        [new Date('2026-11-01'), 'BRD', 2, 'R-101'],
        [new Date('2026-11-14'), 'CAK', 4, 'R-102'],
        [new Date('2026-11-30'), 'BRD', 3, 'R-103'],
        ['Subtotal', null, 9, null],
      ]);
      sales.cells.set(5, 3, {
        value: 9,
        type: 'number',
        formula: parseFormula('SUBTOTAL(9,C2:C4)'),
      });
      notes.state = 'hidden';
      write(notes, [['Private notes'], ['Not a record']]);
      const workbookPath = process.env.SMRT_TEST_CLOUD_WORKBOOK_PATH;
      const bytes = workbookPath
        ? readFileSync(workbookPath)
        : await (await getSpreadsheets({ type: 'xlsx' })).write(
            createWorkbook([products, sales, notes]),
          );
      const orphanRevision = randomUUID();
      await runAs(owner, async () => {
        const uploads = await CloudWorkbookImportCollection.create({
          db: await getShellDb(),
        });
        const orphan = await uploads.create({
          id: pin.appId,
          ownerId: owner.id,
          tenantId: owner.tenantId,
          importId: randomUUID(),
          revision: orphanRevision,
          status: 'failed',
          expiresMs: Date.now() + 60_000,
          workbook: Buffer.from(bytes).toString('base64'),
        });
        await orphan.save();
      });
      expect((await runAs(owner, changesState)).orphanWorkbookRevision).toBe(
        orphanRevision,
      );
      const discardOrphan = (revision: string) => {
        const url = new URL(
          '/api/shell/changes/discard',
          'https://shell.example.test',
        );
        return discardRoute({
          url,
          request: new Request(url, {
            method: 'POST',
            headers: { origin: url.origin, 'content-type': 'application/json' },
            body: JSON.stringify({ workbookRevision: revision }),
          }),
          locals: { user: { id: owner.id }, tenantId: owner.tenantId },
        } as never);
      };
      expect((await discardOrphan(randomUUID())).status).toBe(409);
      expect(await cleanupExpiredCloudWorkbookSource(owner, pin)).toBe(
        'unexpired',
      );
      expect((await discardOrphan(orphanRevision)).status).toBe(200);
      expect(await cleanupExpiredCloudWorkbookSource(owner, pin)).toBe(
        'absent',
      );
      expect(
        (await runAs(owner, changesState)).orphanWorkbookRevision,
      ).toBeUndefined();
      const other = await runAs(neighbor, async () => {
        const app = await (await getLiveStore()).appRow();
        const appId = app.id as string;
        const collection = await CloudWorkbookImportCollection.create({
          db: await getShellDb(),
        });
        const row = await collection.create({
          id: appId,
          ownerId: neighbor.id,
          tenantId: neighbor.tenantId,
          importId: randomUUID(),
          status: 'pending',
          expiresMs: 0,
          workbook: 'AQID',
        });
        await row.save();
        return appId;
      });
      const interrupted = await startCloudImport(owner, bytes, pin);
      expect(interrupted.status).toBe('review');
      await flushChecks();
      // Stop after the engine journals the discard, before Changes can clear the upload.
      await runAs(owner, async () => {
        const slot = await getDraftSlot();
        expect(slot).not.toBeNull();
        await discardNow(slot?.id);
        await closeOwnApp();
      });
      const sourceState = () =>
        rawAs(
          owner,
          "SELECT status, workbook <> '' AS retained FROM cloud_workbook_imports WHERE id = ?",
          [pin.appId],
        );
      expect(await sourceState()).toEqual([
        { status: 'review', retained: true },
      ]);
      expect((await runAs(owner, changesState)).status).toBe('none');
      expect(await sourceState()).toEqual([
        { status: 'discarded', retained: false },
      ]);
      expect(
        await rawAs(
          neighbor,
          "SELECT workbook <> '' AS retained FROM cloud_workbook_imports WHERE id = ?",
          [other],
        ),
      ).toEqual([{ retained: true }]);

      const expired = await startCloudImport(owner, bytes, pin);
      expect(await cleanupExpiredCloudWorkbookSource(owner, pin)).toBe(
        'unexpired',
      );
      await expect(
        cleanupExpiredCloudWorkbookSource(neighbor, pin),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        cleanupExpiredCloudWorkbookSource({ ...owner, id: neighbor.id }, pin),
      ).rejects.toMatchObject({ status: 403 });

      await rawAs(
        owner,
        'UPDATE cloud_workbook_imports SET expires_ms = 0 WHERE id = ?',
        [pin.appId],
      );
      await flushChecks();
      await runAs(owner, closeOwnApp);
      expect(await runAs(owner, async () => openHost())).toBeNull();
      await db.query(
        `ALTER TABLE "${schema}".cloud_workbook_imports ADD CONSTRAINT "${denyCleanup}" CHECK (id <> '${pin.appId}' OR workbook <> '') NOT VALID`,
      );
      try {
        await expect(
          cleanupExpiredCloudWorkbookSource(owner, pin),
        ).rejects.toThrow();
        expect(
          await rawAs(
            owner,
            "SELECT workbook <> '' AS retained FROM cloud_workbook_imports WHERE id = ?",
            [pin.appId],
          ),
        ).toEqual([{ retained: true }]);
      } finally {
        await db.query(
          `ALTER TABLE "${schema}".cloud_workbook_imports DROP CONSTRAINT "${denyCleanup}"`,
        );
      }
      expect(await cleanupExpiredCloudWorkbookSource(owner, pin)).toBe(
        'cleared',
      );
      expect(await cleanupExpiredCloudWorkbookSource(owner, pin)).toBe(
        'absent',
      );
      expect(
        await rawAs(
          owner,
          "SELECT workbook = '' AS cleared FROM cloud_workbook_imports WHERE id = ?",
          [pin.appId],
        ),
      ).toEqual([{ cleared: true }]);
      expect(await runAs(owner, async () => openHost())).toBeNull();
      expect(
        await rawAs(
          neighbor,
          "SELECT workbook <> '' AS retained FROM cloud_workbook_imports WHERE id = ?",
          [other],
        ),
      ).toEqual([{ retained: true }]);

      expect(
        (await reviewCloudImport(owner, expired.importId, pin)).status,
      ).toBe('discarded');
      expect((await runAs(owner, changesState)).status).toBe('none');
      expect(
        await rawAs(
          owner,
          'SELECT workbook FROM cloud_workbook_imports WHERE id = ?',
          [pin.appId],
        ),
      ).toEqual([{ workbook: '' }]);
      const origin = 'https://shell.example.test';
      const remote = (
        reader: typeof owner,
        name: string,
        args?: Record<string, unknown>,
      ) =>
        createRemoteMcpServer(() => true, origin).callTool({
          name,
          arguments: args,
          principal: {
            id: reader.id,
            tenantId: reader.tenantId,
            kind: 'human',
            tenantBinding: 'direct',
            identity: { issuer: origin, subject: reader.id },
            scopes: [REMOTE_MCP_SCOPE],
          },
        });
      const [staged, duplicate] = await Promise.all([
        startCloudImport(owner, bytes, pin),
        startCloudImport(owner, bytes, pin),
      ]);
      expect(duplicate).toEqual(staged);
      expect(staged.importId).not.toBe(expired.importId);
      expect(staged).toMatchObject({
        status: 'review',
        counts: { tables: 2, rows: 5 },
        reviewPath: '/changes',
        review: {
          checkState: 'checking',
          tables: [
            {
              sheet: 'Products',
              sourceRows: 2,
              loadedRows: 2,
              excludedSubtotalRows: [],
            },
            {
              sheet: 'Sales',
              sourceRows: 4,
              loadedRows: 3,
              excludedSubtotalRows: [5],
            },
          ],
          quantity: { sheet: 'Sales', heading: 'Qty', total: 9 },
          excludedSheets: ['Production Notes'],
          revisionChoices: expect.arrayContaining([
            { sheet: 'Sales', heading: 'Qty' },
          ]),
        },
      });
      expect(
        (await remote(owner, 'get_workspace')).structuredContent,
      ).toMatchObject({
        currentImport: {
          importId: staged.importId,
          revision: staged.revision,
          status: 'review',
        },
      });
      await flushChecks();
      expect(
        (await reviewCloudImport(owner, staged.importId, pin)).review
          ?.checkState,
      ).toBe('ready');
      expect(await startCloudImport(owner, bytes, pin)).toEqual(staged);
      expect(
        await runAs(owner, async () =>
          Object.keys((await getHost()).def.models),
        ),
      ).toEqual([]);
      expect(
        await rawAs(
          neighbor,
          'SELECT id FROM cloud_workbook_imports WHERE id = ?',
          [pin.appId],
        ),
      ).toEqual([]);
      await expect(
        reviewCloudImport(neighbor, staged.importId, pin),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        reviewCloudImport({ ...owner, id: neighbor.id }, staged.importId, pin),
      ).rejects.toMatchObject({ status: 403 });

      const review = async () => {
        await runAs(owner, changesState);
        await flushChecks();
        return runAs(owner, changesState);
      };
      const before = await review();
      expect(before.canApply).toBe(true);
      expect(before.applyNow).toBe(false);
      const reviewer = vi.fn(async () => null);
      await runAs(owner, () =>
        reviewBatch(
          {
            batchId: before.batchId as string,
            generation: before.generation,
            owner,
            ok: true,
            isCurrent: async () => true,
          },
          reviewer,
        ),
      );
      expect(reviewer).not.toHaveBeenCalled();

      const revised = await reviseCloudImport(
        owner,
        staged.importId,
        staged.revision,
        'Rename column: Sales / Qty / Units sold',
        pin,
      );
      expect(revised.revision).not.toBe(staged.revision);
      expect(revised.counts).toEqual(staged.counts);
      expect(revised.review?.quantity).toMatchObject({
        heading: 'Units sold',
        total: 9,
      });
      await expect(
        reviseCloudImport(
          owner,
          staged.importId,
          staged.revision,
          'Rename column: Sales / Qty / Wrong',
          pin,
        ),
      ).rejects.toMatchObject({ status: 409 });
      const renamedAgain = await reviseCloudImport(
        owner,
        staged.importId,
        revised.revision,
        'Rename column: Products / Product Name / Item',
        pin,
      );
      expect(renamedAgain.revision).not.toBe(revised.revision);
      expect(renamedAgain.review?.quantity).toMatchObject({
        heading: 'Units sold',
        total: 9,
      });
      await flushChecks();
      // Recreate a process stop just before the durable proof marker. No read
      // may resume or publish it. Repeating the source resumes the same revision.
      await runAs(owner, closeOwnApp);
      await rawAs(
        owner,
        "UPDATE cloud_workbook_imports SET status = 'pending' WHERE id = ?",
        [pin.appId],
      );
      expect(
        (await reviewCloudImport(owner, staged.importId, pin)).status,
      ).toBe('pending');
      expect(await startCloudImport(owner, bytes, pin)).toEqual(renamedAgain);

      const after = await review();
      expect(after.canApply).toBe(true);

      const send = (body: unknown) => {
        const url = new URL(
          '/api/shell/changes/apply',
          'https://shell.example.test',
        );
        return applyRoute.POST({
          url,
          request: new Request(url, {
            method: 'POST',
            headers: { origin: url.origin, 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }),
          locals: { user: { id: owner.id }, tenantId: owner.tenantId },
        } as never);
      };
      expect(
        (await send({ expect: before.digest, generation: before.generation }))
          .status,
      ).toBe(409);
      expect(
        (
          await send({
            expect: after.digest,
            generation: after.generation,
            source: 'chat',
          })
        ).status,
      ).toBe(409);
      // Force the final workbook receipt write to fail after the version store
      // reaches its publish transaction. A failed swap leaves no live data
      // and the source and reviewed draft stay available for the same Apply.
      await db.query(
        `ALTER TABLE "${schema}".cloud_workbook_imports ADD CONSTRAINT "${denyPublish}" CHECK (id <> '${pin.appId}' OR status <> 'published')`,
      );
      try {
        const rejected = await send({
          expect: after.digest,
          generation: after.generation,
        });
        expect(rejected.status).toBe(409);
        expect(
          await runAs(owner, async () =>
            Object.keys((await getHost()).def.models),
          ),
        ).toEqual([]);
        expect(
          (await reviewCloudImport(owner, staged.importId, pin)).status,
        ).toBe('review');
      } finally {
        await db.query(
          `ALTER TABLE "${schema}".cloud_workbook_imports DROP CONSTRAINT "${denyPublish}"`,
        );
      }
      const applied = await send({
        expect: after.digest,
        generation: after.generation,
      });
      expect(applied.status, await applied.clone().text()).toBe(200);
      expect(
        (await send({ expect: after.digest, generation: after.generation }))
          .status,
      ).toBe(404);
      expect(await startCloudImport(owner, bytes, pin)).toMatchObject({
        status: 'published',
        revision: renamedAgain.revision,
      });
      expect(
        await rawAs(
          owner,
          'SELECT workbook FROM cloud_workbook_imports WHERE id = ?',
          [pin.appId],
        ),
      ).toEqual([{ workbook: '' }]);

      const { reportId, productId } = await runAs(owner, async () => {
        const live = await getHost();
        const principal = principalFor(owner, live.def);
        expect(await live.countRows(principal, 'Products')).toBe(2);
        expect(await live.countRows(principal, 'Sales')).toBe(3);
        expect(live.def.models.Sales.fields.qty.label).toBe('Units sold');
        expect(live.def.models.Products.fields.productName.label).toBe('Item');
        const products = await live.list(principal, 'Products');
        return {
          reportId: Object.keys(live.def.reports ?? {})[0],
          productId: products.find((record) => record.productName === 'Cake')
            ?.id,
        };
      });
      expect(productId).toBeDefined();
      const readReport = (reader: typeof owner) =>
        remote(reader, 'run_report', { reportId });
      const initial = await readReport(owner);
      expect(initial.structuredContent).toMatchObject({
        rows: [
          [expect.stringContaining('2026-11'), 'Bread', 5],
          [expect.stringContaining('2026-11'), 'Cake', 4],
        ],
      });
      const url = new URL('/api/shell/records/Sales', origin);
      const response = await runAs(owner, async () =>
        createRecord({
          url,
          params: { model: 'Sales' },
          request: new Request(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin },
            body: JSON.stringify({
              date: '2026-11-21T00:00:00.000Z',
              productCode: productId,
              qty: 2,
            }),
          }),
          locals: { user: { id: owner.id }, tenantId: owner.tenantId },
        } as never),
      );
      expect(response.status, await response.clone().text()).toBe(201);
      expect((await readReport(owner)).structuredContent).toMatchObject({
        rows: [
          [expect.stringContaining('2026-11'), 'Cake', 6],
          [expect.stringContaining('2026-11'), 'Bread', 5],
        ],
      });
      expect(await readReport(neighbor)).toMatchObject({ isError: true });
    },
    // Each staged revision and Apply rehearses a native PostgreSQL copy.
    // CI timed out during the final Apply retry. Use the integration budget.
    300_000,
  );
});
