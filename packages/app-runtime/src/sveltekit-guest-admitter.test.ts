/**
 * The guest admitter's catalog probe and caching (#5196, slice G): every
 * unverified or unexpected catalog answer refuses guests.
 */

import { disableTenancy, enableTenancy } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createGuestAdmitter,
  type GuestCatalogPosture,
  probeGuestCatalog,
} from './sveltekit/guest.js';

const TABLES = [{ schemaName: 'public', tableName: 'products' }];

function fakeDb(
  answers: (sql: string, values: unknown[]) => unknown,
): DatabaseInterface {
  return {
    query: vi.fn(async (sql: string, ...values: unknown[]) =>
      answers(sql, values),
    ),
  } as unknown as DatabaseInterface;
}

const healthy = (sql: string): unknown =>
  sql.includes('pg_roles')
    ? { rows: [{ rolsuper: false, rolbypassrls: false }] }
    : sql.includes('guest_insert_policy')
      ? {
          rows: [
            {
              row_security: true,
              force_row_security: true,
              guest_insert_policy: true,
            },
          ],
        }
      : {
          rows: [
            { row_security: true, force_row_security: true, policy_count: 2 },
          ],
        };

describe('probeGuestCatalog', () => {
  it('reads role attributes and the table posture, schema-qualified', async () => {
    const db = fakeDb(healthy);
    const result = await probeGuestCatalog(db, TABLES);
    expect(result).toEqual({
      rolePosture: { rolsuper: false, rolbypassrls: false },
      ceilingTables: [
        {
          table: 'public.products',
          rowSecurity: true,
          forceRowSecurity: true,
          policyCount: 2,
        },
      ],
      expectedCeilingTables: ['public.products'],
      auditTable: {
        table: 'public.audit_logs',
        rowSecurity: true,
        forceRowSecurity: true,
        guestInsertPolicy: true,
      },
    });
    const calls = (db.query as unknown as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls[0][0]).toContain('current_user');
    expect(calls[1].slice(1)).toEqual(['public', 'products']);
    // The audit probe names the shared policy, never a literal of its own.
    expect(calls[2].slice(1, 3)).toEqual(['public', 'audit_logs']);
    expect(calls[2][3]).toMatch(/^smrt_audit_logs_guest_insert_/);
    expect(calls[2][0]).toContain("polcmd = 'a'");
  });

  it('leaves the audit posture unverified when the table is absent or loose', async () => {
    const noTable = (sql: string) =>
      sql.includes('guest_insert_policy') ? { rows: [] } : healthy(sql);
    expect(
      (await probeGuestCatalog(fakeDb(noTable), TABLES))?.auditTable,
    ).toBeNull();
    const loose = (sql: string) =>
      sql.includes('guest_insert_policy')
        ? { rows: [{ row_security: true, force_row_security: true }] }
        : healthy(sql);
    expect(
      (await probeGuestCatalog(fakeDb(loose), TABLES))?.auditTable,
    ).toBeNull();
    expect(
      (await probeGuestCatalog(fakeDb(healthy), TABLES, { audit: false }))
        ?.auditTable,
    ).toBeNull();
  });

  it.each([
    [
      'no role row',
      (sql: string) => (sql.includes('pg_roles') ? { rows: [] } : healthy(sql)),
    ],
    [
      'role flag not a boolean',
      (sql: string) =>
        sql.includes('pg_roles')
          ? { rows: [{ rolsuper: 'f', rolbypassrls: false }] }
          : healthy(sql),
    ],
    [
      'role flag missing',
      (sql: string) =>
        sql.includes('pg_roles')
          ? { rows: [{ rolsuper: false }] }
          : healthy(sql),
    ],
    [
      'table not found',
      (sql: string) => (sql.includes('pg_roles') ? healthy(sql) : { rows: [] }),
    ],
    [
      'two relations match',
      (sql: string) =>
        sql.includes('pg_roles')
          ? healthy(sql)
          : {
              rows: [
                {
                  row_security: true,
                  force_row_security: true,
                  policy_count: 1,
                },
                {
                  row_security: true,
                  force_row_security: true,
                  policy_count: 1,
                },
              ],
            },
    ],
    [
      'row security flag not a boolean',
      (sql: string) =>
        sql.includes('pg_roles')
          ? healthy(sql)
          : {
              rows: [
                {
                  row_security: 't',
                  force_row_security: true,
                  policy_count: 1,
                },
              ],
            },
    ],
    [
      'policy count missing',
      (sql: string) =>
        sql.includes('pg_roles')
          ? healthy(sql)
          : { rows: [{ row_security: true, force_row_security: true }] },
    ],
  ])('is unverified (null) when %s', async (_name, answers) => {
    expect(await probeGuestCatalog(fakeDb(answers), TABLES)).toBeNull();
  });

  it('propagates a query failure for the admitter to refuse', async () => {
    const db = fakeDb(() => {
      throw new Error('boom');
    });
    await expect(probeGuestCatalog(db, TABLES)).rejects.toThrow('boom');
  });
});

describe('createGuestAdmitter caching', () => {
  beforeEach(() => enableTenancy());
  afterEach(() => {
    disableTenancy();
    vi.useRealTimers();
  });

  const posture: GuestCatalogPosture = {
    rolePosture: { rolsuper: false, rolbypassrls: false },
    ceilingTables: [
      {
        table: 'public.products',
        rowSecurity: true,
        forceRowSecurity: true,
        policyCount: 1,
      },
    ],
    expectedCeilingTables: ['public.products'],
    auditTable: {
      table: 'public.audit_logs',
      rowSecurity: true,
      forceRowSecurity: true,
      guestInsertPolicy: true,
    },
  };

  const createConfig = {
    collections: ['products', 'messages'],
    createCollections: ['messages'],
    createFields: { messages: { allowedFields: ['name'] } },
  };

  function admitter(
    probe: () => Promise<GuestCatalogPosture | null>,
    rawConfig: unknown = { collections: ['products'] },
  ) {
    return createGuestAdmitter({
      rawConfig: () => rawConfig,
      auditWriter: () => async () => undefined,
      postgresRls: () => true,
      defaultSelector: true,
      baseDomain: () => 'base.test',
      baseClassOptions: () => ({}),
      baseDatabase: async () => ({}) as DatabaseInterface,
      ceilingTables: () => TABLES,
      probeCatalog: probe,
      resolver: async () => ({
        resolveGuestPermissions: async () => new Set(['products.read']),
      }),
    });
  }

  it('caches a verified posture for the process', async () => {
    const probe = vi.fn(async () => posture);
    const guests = admitter(probe);
    expect(await guests.admit('t1')).toMatchObject({
      tenantId: 't1',
      permissions: ['products.read'],
    });
    await guests.admit('t2');
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('shares ONE guest runtime (and its limiters) across admissions', async () => {
    const guests = admitter(async () => posture);
    const a = await guests.admit('t1');
    const b = await guests.admit('t2');
    expect(a?.runtime).toBeDefined();
    expect(b?.runtime).toBe(a?.runtime);
  });

  it('refuses guest creates unless the audit table is forced with the guest policy', async () => {
    const loose = (
      patch: Partial<NonNullable<GuestCatalogPosture['auditTable']>>,
    ) =>
      admitter(
        async () => ({
          ...posture,
          auditTable: { ...posture.auditTable!, ...patch },
        }),
        createConfig,
      );
    expect(
      await admitter(async () => posture, createConfig).admit('t1'),
    ).not.toBeNull();
    expect(await loose({ rowSecurity: false }).admit('t1')).toBeNull();
    expect(await loose({ forceRowSecurity: false }).admit('t1')).toBeNull();
    expect(await loose({ guestInsertPolicy: false }).admit('t1')).toBeNull();
    expect(
      await admitter(
        async () => ({ ...posture, auditTable: null }),
        createConfig,
      ).admit('t1'),
    ).toBeNull();
  });

  it('requires the protected audit table of a read-only guest config too', async () => {
    const guests = admitter(async () => ({ ...posture, auditTable: null }));
    expect(await guests.admit('t1')).toBeNull();
    expect(await admitter(async () => posture).admit('t1')).not.toBeNull();
  });

  describe('a model that becomes reachable after the first guest request', () => {
    const LATE = { schemaName: 'public', tableName: 'rt_late' };
    const lateTable = (forced: boolean) => ({
      table: 'public.rt_late',
      rowSecurity: true,
      forceRowSecurity: forced,
      policyCount: 1,
    });
    function lateAdmitter(lateForced: boolean | 'throw') {
      let tables = [...TABLES];
      const probe = vi.fn(
        async (_db: unknown, requested: readonly { tableName: string }[]) => {
          if (lateForced === 'throw' && requested.length > 1) {
            throw new Error('catalog down');
          }
          return {
            ...posture,
            ceilingTables: [
              ...posture.ceilingTables,
              ...(requested.some((t) => t.tableName === 'rt_late')
                ? [lateTable(lateForced === true)]
                : []),
            ],
            expectedCeilingTables: requested.map(
              (t) => `public.${t.tableName}`,
            ),
          } as GuestCatalogPosture;
        },
      );
      const guests = createGuestAdmitter({
        rawConfig: () => ({ collections: ['products'] }),
        postgresRls: () => true,
        defaultSelector: true,
        baseDomain: () => 'base.test',
        baseClassOptions: () => ({}),
        baseDatabase: async () => ({}) as DatabaseInterface,
        ceilingTables: () => tables,
        probeCatalog: probe as never,
        resolver: async () => ({
          resolveGuestPermissions: async () => new Set(['products.read']),
        }),
      });
      return {
        guests,
        probe,
        register: () => {
          tables = [...TABLES, LATE];
        },
      };
    }

    it('re-verifies the whole list and admits when the new table is protected', async () => {
      const { guests, probe, register } = lateAdmitter(true);
      expect(await guests.admit('t1')).not.toBeNull();
      expect(probe).toHaveBeenCalledTimes(1);
      register();
      expect(await guests.admit('t1')).not.toBeNull();
      expect(probe).toHaveBeenCalledTimes(2);
      expect(probe.mock.calls[1][1].map((t) => t.tableName)).toEqual([
        'products',
        'rt_late',
      ]);
      // Covered now: no further catalog work.
      await guests.admit('t1');
      expect(probe).toHaveBeenCalledTimes(2);
    });

    it('refuses, and drops the cached posture, when the new table lacks forced RLS', async () => {
      const { guests, register } = lateAdmitter(false);
      expect(await guests.admit('t1')).not.toBeNull();
      register();
      expect(await guests.admit('t1')).toBeNull();
    });

    it('runs a separate verification when a new table registers mid-flight and refuses unverified posture', async () => {
      let tables = [...TABLES];
      const releases: Array<() => void> = [];
      const calls: string[][] = [];
      const probe = vi.fn(
        (_db: unknown, requested: readonly { tableName: string }[]) =>
          new Promise<GuestCatalogPosture>((resolve) => {
            calls.push(requested.map((t) => t.tableName));
            releases.push(() =>
              resolve({
                ...posture,
                // The new table is NOT forced: neither request may admit while
                // rt_late is reachable and unverified.
                ceilingTables: [
                  ...posture.ceilingTables,
                  ...(requested.some((t) => t.tableName === 'rt_late')
                    ? [lateTable(false)]
                    : []),
                ],
                expectedCeilingTables: requested.map(
                  (t) => `public.${t.tableName}`,
                ),
              } as GuestCatalogPosture),
            );
          }),
      );
      const guests = createGuestAdmitter({
        rawConfig: () => ({ collections: ['products'] }),
        postgresRls: () => true,
        defaultSelector: true,
        baseDomain: () => 'base.test',
        baseClassOptions: () => ({}),
        baseDatabase: async () => ({}) as DatabaseInterface,
        ceilingTables: () => tables,
        probeCatalog: probe as never,
        resolver: async () => ({
          resolveGuestPermissions: async () =>
            new Set(['products.read', 'rt_late.read']),
        }),
      });
      const tick = () => new Promise((r) => setTimeout(r, 5));
      // A starts its check for {products} and is held open.
      const a = guests.admit('t1');
      await tick();
      expect(calls).toEqual([['products']]);
      // The model is registered and opted in; B starts and must run its OWN
      // check for both tables, not wait on A's.
      tables = [...TABLES, LATE];
      const b = guests.admit('t1');
      await tick();
      expect(calls).toEqual([['products'], ['products', 'rt_late']]);
      // A finishes (it verified only {products}, while {products, rt_late} is
      // now reachable and unverified): A fails closed and B stays pending.
      releases[0]();
      expect(await a).toBeNull();
      let settled = false;
      b.then(() => {
        settled = true;
      });
      await tick();
      expect(settled).toBe(false);
      // B's own check finds the new table unprotected: refused.
      releases[1]();
      expect(await b).toBeNull();
    });

    it('never overwrites a verified {T1, T2} posture when an older {T1} check resolves second', async () => {
      let tables = [...TABLES];
      const releases: Array<() => void> = [];
      const calls: string[][] = [];
      const probe = vi.fn(
        (_db: unknown, requested: readonly { tableName: string }[]) =>
          new Promise<GuestCatalogPosture>((resolve) => {
            calls.push(requested.map((t) => t.tableName));
            releases.push(() =>
              resolve({
                ...posture,
                ceilingTables: [
                  ...posture.ceilingTables,
                  ...(requested.some((t) => t.tableName === 'rt_late')
                    ? [lateTable(true)]
                    : []),
                ],
                expectedCeilingTables: requested.map(
                  (t) => `public.${t.tableName}`,
                ),
              } as GuestCatalogPosture),
            );
          }),
      );
      const guests = createGuestAdmitter({
        rawConfig: () => ({ collections: ['products'] }),
        postgresRls: () => true,
        defaultSelector: true,
        baseDomain: () => 'base.test',
        baseClassOptions: () => ({}),
        baseDatabase: async () => ({}) as DatabaseInterface,
        ceilingTables: () => tables,
        probeCatalog: probe as never,
        resolver: async () => ({
          resolveGuestPermissions: async () => new Set(['products.read']),
        }),
      });
      const tick = () => new Promise((r) => setTimeout(r, 5));
      // A starts for {products}; mid-flight T2 registers and B starts for {products, rt_late}.
      const a = guests.admit('t1');
      await tick();
      tables = [...TABLES, LATE];
      const b = guests.admit('t1');
      await tick();
      expect(calls).toEqual([['products'], ['products', 'rt_late']]);
      // B ({products, rt_late}) resolves FIRST and caches {products, rt_late}.
      releases[1]();
      expect(await b).not.toBeNull();
      // A ({products}) resolves SECOND: it must never overwrite {products, rt_late}.
      releases[0]();
      expect(await a).not.toBeNull();
      // A subsequent call hits the {products, rt_late} cache with zero extra probes.
      expect(await guests.admit('t1')).not.toBeNull();
      expect(probe).toHaveBeenCalledTimes(2);
    });

    it('isolates failure backoff per table-list signature', async () => {
      vi.useFakeTimers();
      // 1. A failed {products} check backs off {products} without blocking {products, rt_late}.
      let tables = [...TABLES];
      let failSingle = true;
      const probe1 = vi.fn(
        async (_db: unknown, requested: readonly { tableName: string }[]) => {
          if (requested.length === 1 && failSingle) {
            throw new Error('single down');
          }
          return {
            ...posture,
            ceilingTables: [
              ...posture.ceilingTables,
              ...(requested.length > 1 ? [lateTable(true)] : []),
            ],
            expectedCeilingTables: requested.map(
              (t) => `public.${t.tableName}`,
            ),
          } as GuestCatalogPosture;
        },
      );
      const guests1 = createGuestAdmitter({
        rawConfig: () => ({ collections: ['products'] }),
        postgresRls: () => true,
        defaultSelector: true,
        baseDomain: () => 'base.test',
        baseClassOptions: () => ({}),
        baseDatabase: async () => ({}) as DatabaseInterface,
        ceilingTables: () => tables,
        probeCatalog: probe1 as never,
        resolver: async () => ({
          resolveGuestPermissions: async () => new Set(['products.read']),
        }),
      });
      expect(await guests1.admit('t1')).toBeNull();
      expect(await guests1.admit('t1')).toBeNull();
      expect(probe1).toHaveBeenCalledTimes(1);
      failSingle = false;
      tables = [...TABLES, LATE];
      expect(await guests1.admit('t1')).not.toBeNull();
      expect(probe1).toHaveBeenCalledTimes(2);

      // 2. A slow {products} check finishing in failure after {products, rt_late}
      // already failed must not clear {products, rt_late}'s backoff.
      let tables2 = [...TABLES];
      let releaseSlowSingle: (() => void) | undefined;
      const probe2 = vi.fn(
        async (_db: unknown, requested: readonly { tableName: string }[]) => {
          if (requested.length === 1) {
            await new Promise<void>((r) => {
              releaseSlowSingle = r;
            });
            throw new Error('single down');
          }
          return {
            ...posture,
            ceilingTables: [...posture.ceilingTables, lateTable(false)],
            expectedCeilingTables: ['public.products', 'public.rt_late'],
          } as GuestCatalogPosture;
        },
      );
      const guests2 = createGuestAdmitter({
        rawConfig: () => ({ collections: ['products'] }),
        postgresRls: () => true,
        defaultSelector: true,
        baseDomain: () => 'base.test',
        baseClassOptions: () => ({}),
        baseDatabase: async () => ({}) as DatabaseInterface,
        ceilingTables: () => tables2,
        probeCatalog: probe2 as never,
        resolver: async () => ({
          resolveGuestPermissions: async () => new Set(['products.read']),
        }),
      });
      const slowSingle = guests2.admit('t1');
      for (let i = 0; i < 5 && !releaseSlowSingle; i++) {
        await Promise.resolve();
      }
      expect(releaseSlowSingle).toBeDefined();
      tables2 = [...TABLES, LATE];
      expect(await guests2.admit('t1')).toBeNull();
      expect(probe2).toHaveBeenCalledTimes(2);
      releaseSlowSingle?.();
      expect(await slowSingle).toBeNull();
      // {products, rt_late} remains backed off despite {products} failing after it.
      expect(await guests2.admit('t1')).toBeNull();
      expect(probe2).toHaveBeenCalledTimes(2);
    });

    it('re-verifies currentTables after loadResolver and refuses if a table appears unverified', async () => {
      let tables = [...TABLES];
      let resolveHook: (() => void) | undefined;
      const guests = createGuestAdmitter({
        rawConfig: () => ({ collections: ['products'] }),
        postgresRls: () => true,
        defaultSelector: true,
        baseDomain: () => 'base.test',
        baseClassOptions: () => ({}),
        baseDatabase: async () => ({}) as DatabaseInterface,
        ceilingTables: () => tables,
        probeCatalog: async () => {
          // Suppose a new table registers right as loadPosture returns a smaller posture.
          const current = posture;
          resolveHook?.();
          return current;
        },
        resolver: async () => ({
          resolveGuestPermissions: async () => new Set(['products.read']),
        }),
      });
      resolveHook = () => {
        tables = [...TABLES, LATE];
      };
      expect(await guests.admit('t1')).toBeNull();
    });

    it('refuses when verifying the new table errors', async () => {
      const { guests, register } = lateAdmitter('throw');
      expect(await guests.admit('t1')).not.toBeNull();
      register();
      expect(await guests.admit('t1')).toBeNull();
    });
  });

  it('remembers a failure briefly, then retries', async () => {
    vi.useFakeTimers();
    const probe = vi.fn(async (): Promise<GuestCatalogPosture | null> => {
      if (probe.mock.calls.length === 1) throw new Error('catalog down');
      return posture;
    });
    const guests = admitter(probe);
    expect(await guests.admit('t1')).toBeNull();
    expect(await guests.admit('t1')).toBeNull();
    expect(probe).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(11_000);
    expect(await guests.admit('t1')).not.toBeNull();
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('does not cache an RLS-off verdict: the live gate is read every request', async () => {
    let rls = true;
    const guests = createGuestAdmitter({
      rawConfig: () => ({ collections: ['products'] }),
      postgresRls: () => rls,
      defaultSelector: true,
      baseDomain: () => 'base.test',
      baseClassOptions: () => ({}),
      baseDatabase: async () => ({}) as DatabaseInterface,
      ceilingTables: () => TABLES,
      probeCatalog: async () => posture,
      resolver: async () => ({
        resolveGuestPermissions: async () => new Set(['products.read']),
      }),
    });
    expect(await guests.admit('t1')).not.toBeNull();
    rls = false;
    expect(await guests.admit('t1')).toBeNull();
    expect(guests.mayAdmit('t1')).toBe(false);
  });

  it('no ceiling table means no guests', async () => {
    const guests = createGuestAdmitter({
      rawConfig: () => ({ collections: ['products'] }),
      postgresRls: () => true,
      defaultSelector: true,
      baseDomain: () => 'base.test',
      baseClassOptions: () => ({}),
      baseDatabase: async () => ({}) as DatabaseInterface,
      ceilingTables: () => [],
      probeCatalog: async () => posture,
      resolver: async () => ({
        resolveGuestPermissions: async () => new Set(['products.read']),
      }),
    });
    expect(await guests.admit('t1')).toBeNull();
  });
});
