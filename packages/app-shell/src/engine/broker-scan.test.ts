// Raised reads of the database broker (#6515, `countTable` #5197): one read runs
// with `smrt.system_context` raised, no other statement of the operation does,
// and the setting is restored or the operation is over. In-process PGlite with
// the app's roles and forced row-level security, plus a scripted backend for
// the order of statements and a restore that fails.

import { MessageChannel } from 'node:worker_threads';
import { permissionIndependentScanFor } from '@happyvertical/smrt-core/app-engine';
import { importPGlite } from '@happyvertical/sql/pglite';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  Broker,
  type BrokerBackend,
  type BrokerTx,
  pgliteBackend,
} from './db/broker.ts';
import type { BrokeredDatabase } from './db/broker-client.ts';
import { openBrokered } from './db/postgres.ts';
import { appRoles, provisionAppRoles } from './db/roles.ts';
import type { PGliteClient } from './db/types.ts';
import { OperationEndedError } from './errors.ts';
import { sqlstate } from './pg-test-support.ts';
import { enginePrincipal, mintSystemPrincipal } from './principal.ts';

// The setup's `getDatabase` prepares a schema on every handle, outside any
// operation; `openBrokered` needs the SDK's own, as in a worker.
vi.unmock('@happyvertical/sql');

const TENANT = '11111111-1111-4111-8111-111111111111';
const SCHEMA = 'app_broker_scan';
const roles = appRoles(SCHEMA);
const SYS = `SELECT current_setting('smrt.system_context') AS sys`;
const member = () =>
  enginePrincipal({
    kind: 'user',
    tenantId: TENANT,
    userId: 'member',
    permissions: [],
  });

describe('raised reads on PGlite', () => {
  let client: PGliteClient;
  let broker: Broker;
  let db: BrokeredDatabase;
  let port: import('node:worker_threads').MessagePort;
  let stop: () => Promise<void>;
  let nextOp = 1;

  /** Run `fn` as one operation of `principal`, then end it with `ok`. */
  const op = async <T>(
    fn: (h: any, opId: number) => Promise<T>,
    { principal = member(), ok = true } = {},
  ): Promise<T> => {
    const id = nextOp++;
    broker.register(id, { principal, lane: 'data' });
    let done = false;
    try {
      const value = await db.run(id, 'data', () => fn(db.current(), id));
      done = true;
      return value;
    } finally {
      await broker.end(id, ok && done);
    }
  };
  const documents = async () =>
    Number(
      (
        await client.query(
          `SELECT count(*)::int AS n FROM "${SCHEMA}".documents`,
        )
      ).rows[0].n,
    );

  beforeAll(async () => {
    const { PGlite } = await importPGlite();
    client = (await PGlite.create()) as PGliteClient;
    await client.exec(`CREATE SCHEMA "${SCHEMA}"`);
    await provisionAppRoles(client, SCHEMA, 'postgres');
    await client.exec(`
      CREATE TABLE "${SCHEMA}".documents (
        id int PRIMARY KEY, tenant_id uuid, status text, snapshot_id text);
      INSERT INTO "${SCHEMA}".documents VALUES (1, '${TENANT}', 'sent', NULL);
      ALTER TABLE "${SCHEMA}".documents ENABLE ROW LEVEL SECURITY;
      ALTER TABLE "${SCHEMA}".documents FORCE ROW LEVEL SECURITY;
      CREATE POLICY reads ON "${SCHEMA}".documents FOR SELECT
        USING (current_setting('smrt.system_context', true) = 'true');
      CREATE POLICY adds ON "${SCHEMA}".documents FOR INSERT WITH CHECK (true);
      GRANT SELECT, INSERT, UPDATE, DELETE ON "${SCHEMA}".documents
        TO "${roles.app}", "${roles.owner}"`);
    broker = new Broker(pgliteBackend(client), {
      tenantId: TENANT,
      schema: SCHEMA,
      roles,
    });
    const { port1, port2 } = new MessageChannel();
    stop = broker.serve(port1);
    port = port2;
    db = await openBrokered({ kind: 'pglite', schema: SCHEMA, port });
  });
  afterAll(async () => {
    await stop();
    await client.close();
  });

  it('the declared scan sees rows the caller cannot, and the caller still cannot', async () => {
    await op(async (h) => {
      const run = permissionIndependentScanFor(h);
      expect(run).toBeTypeOf('function');
      const read = 'SELECT id FROM documents WHERE status = ?';
      expect((await h.query(read, 'sent')).rows).toEqual([]);
      const seen = await run?.(async (scan) => ({
        sys: (await scan.query(SYS)).rows[0]?.sys,
        rows: (await scan.query(read, 'sent')).rows,
      }));
      expect(seen).toEqual({ sys: 'true', rows: [{ id: 1 }] });
      expect((await h.query(SYS)).rows[0].sys).toBe('false');
      expect((await h.query(read, 'sent')).rows).toEqual([]);
    });
  });

  it("restores a system principal's own setting", async () => {
    await op(
      async (h) => {
        await permissionIndependentScanFor(h)?.((scan) => scan.query(SYS));
        expect((await h.query(SYS)).rows[0].sys).toBe('true');
      },
      { principal: mintSystemPrincipal(TENANT) },
    );
  });

  // App Shell may not depend on commerce: this closure makes the calls of
  // commerce's `assertTenantMoneyCurrent` (packages/commerce/src/upgrade/detect.ts).
  it('answers a money check like the one commerce runs, inside a transaction', async () => {
    const stale = (h: any, tenantId: string) =>
      permissionIndependentScanFor(h)?.(async (scan) => {
        if (await scan.tableExists('tax_settings')) return 'has settings';
        if (!(await scan.tableExists('documents'))) return 'no documents';
        const old = await scan.query(
          `SELECT DISTINCT CAST(tenant_id AS TEXT) AS "tenantId" FROM documents
            WHERE status <> 'draft' AND COALESCE(snapshot_id, '') = ''
              AND CAST(tenant_id AS TEXT) = ? LIMIT 1`,
          tenantId,
        );
        const catalog = await scan.query(
          `SELECT column_name AS "column" FROM information_schema.columns
            WHERE table_schema = ANY (current_schemas(false))
              AND table_name = 'documents' AND column_name = 'snapshot_id'`,
        );
        return [old.rows.length, catalog.rows.length];
      });
    await op((h) =>
      h.transaction(async (tx: any) => {
        expect(await stale(tx, TENANT)).toEqual([1, 1]);
        expect(await stale(tx, TENANT.replaceAll('1', '2'))).toEqual([0, 1]);
      }),
    );
  });

  it("sees the operation's own uncommitted rows and leaves it able to write", async () => {
    const before = await documents();
    await op(
      async (h) => {
        const add = (id: number) =>
          h.query('INSERT INTO documents (id, tenant_id) VALUES (?, ?)', [
            id,
            TENANT,
          ]);
        await add(20);
        const count = await permissionIndependentScanFor(h)?.(
          async (scan) =>
            (await scan.query('SELECT count(*)::int AS n FROM documents'))
              .rows[0]?.n,
        );
        expect(count).toBe(before + 1);
        // The read-only scope ended with the scan.
        await add(21);
      },
      { ok: false },
    );
    expect(await documents()).toBe(before);
  });

  it.each([
    'INSERT INTO documents (id) VALUES (30)',
    'WITH x AS (DELETE FROM documents RETURNING id) SELECT id FROM x',
    'SELECT 1; INSERT INTO documents (id) VALUES (30)',
  ])('refuses a write and rolls the operation back: %s', async (sql) => {
    const before = await documents();
    let refused: string | undefined;
    let next: unknown;
    const ended = await op(async (h) => {
      await h.query('INSERT INTO documents (id) VALUES (31)');
      refused = await sqlstate(async () =>
        permissionIndependentScanFor(h)?.((scan) => scan.query(sql)),
      );
      next = await h.query('SELECT 1').catch((e: unknown) => e);
    }).catch((e: unknown) => e);
    // read_only_sql_transaction, or (two statements) syntax_error
    expect(refused).toBe(sql.startsWith('SELECT 1;') ? '42601' : '25006');
    // The setting could not be restored: the operation is over, not raised.
    expect(next).toBeInstanceOf(Error);
    expect(ended).toBeInstanceOf(Error);
    expect(await documents()).toBe(before);
  });

  it('refuses the scan handle once its operation has ended', async () => {
    let kept: any;
    await op(async (h) => {
      await permissionIndependentScanFor(h)?.(async (scan) => {
        kept = scan;
      });
    });
    await expect(kept.query('SELECT 1')).rejects.toBeInstanceOf(
      OperationEndedError,
    );
    // Nor does it serve the operation that runs next.
    await op(async () => {
      await expect(kept.query('SELECT 1')).rejects.toBeInstanceOf(
        OperationEndedError,
      );
    });
  });

  it('runs no concurrent statement of the operation with raised rights', async () => {
    await op(async (h, id) => {
      for (const read of [
        () => broker.scan(id, SYS),
        () => broker.countTable(id, 'documents'),
      ]) {
        let settled = false;
        const raised = read().finally(() => {
          settled = true;
        });
        // Issued one by one while the raised read is under way, so some would
        // land between its raise and its restore.
        const seen: Array<Promise<any>> = [];
        // PGlite answers in microtasks, so step by those.
        for (let i = 0; i < 200 && !settled; i++) {
          seen.push(broker.query(id, SYS), broker.exec(id, SYS));
          await Promise.resolve();
        }
        await raised;
        expect(seen.length).toBeGreaterThan(2);
        for (const result of (await Promise.all(seen)).flat())
          expect(result.rows[0].sys).toBe('false');
      }
      expect((await h.query('SELECT id FROM documents')).rows).toEqual([]);
    });
  });
});

describe('raised reads on a scripted backend', () => {
  let log: string[];
  let finished: boolean[];
  let failRestore: boolean;

  const backend: BrokerBackend = {
    async open(): Promise<BrokerTx> {
      return {
        async query(sql, params) {
          const restore = params?.[0] === 'smrt.system_context';
          log.push(restore ? `restore ${params?.[1]}` : sql);
          // Let everything already queued run, as a round trip would.
          await new Promise((r) => setTimeout(r, 1));
          if (restore && failRestore) throw new Error('restore failed');
          return { rows: [{ has_table: true, has_tenant: false, n: 7 }] };
        },
        exec: async (sql) => {
          log.push(sql);
          return [];
        },
        commit: async () => void log.push('COMMIT'),
        rollback: async () => void log.push('ROLLBACK'),
        finish: async (broken) => void finished.push(broken),
      };
    },
  };
  const RAISE = "SELECT set_config('smrt.system_context', 'true', true)";
  const start = () => {
    const broker = new Broker(backend, { tenantId: TENANT, schema: SCHEMA });
    broker.register(1, { principal: member(), lane: 'data' });
    return broker;
  };
  beforeEach(() => {
    log = [];
    finished = [];
    failRestore = false;
  });

  const reads = [
    ['scan', (b: Broker) => b.scan(1, 'SELECT raised')],
    ['countTable', (b: Broker) => b.countTable(1, 'documents')],
  ] as const;

  it.each(
    reads,
  )('%s: nothing runs between raise and restore', async (_name, read) => {
    const broker = start();
    const first = read(broker);
    while (!log.includes(RAISE)) await new Promise((r) => setTimeout(r, 0));
    expect(log).not.toContain('restore false');
    await Promise.all([
      first,
      broker.query(1, 'SELECT plain'),
      broker.exec(1, 'SELECT script'),
      read(broker),
    ]);
    const raises = log.flatMap((s, i) => (s === RAISE ? [i] : []));
    expect(raises).toHaveLength(2);
    for (const from of raises) {
      const to = log.indexOf('restore false', from);
      expect(to).toBeGreaterThan(from);
      const inside = log.slice(from + 1, to);
      expect(inside).not.toContain('SELECT plain');
      expect(inside).not.toContain('SELECT script');
      expect(inside).not.toContain(RAISE);
    }
    expect(log).toContain('SELECT plain');
    expect(log).toContain('SELECT script');
  });

  it.each(
    reads,
  )('%s: a restore that fails rolls the operation back and revokes it', async (_name, read) => {
    const broker = start();
    failRestore = true;
    const waiting = Promise.allSettled([
      read(broker),
      broker.query(1, 'SELECT plain'),
    ]);
    const [first, second] = await waiting;
    expect(first).toMatchObject({ reason: { message: 'restore failed' } });
    expect(second.status).toBe('rejected');
    expect(log).toContain('ROLLBACK');
    expect(log).not.toContain('SELECT plain');
    expect(finished).toEqual([false]);
    await expect(broker.end(1, true)).rejects.toThrow('restore failed');
    expect(log).not.toContain('COMMIT');
  });

  it('end waits for a raised read to be restored, and refuses what waited behind it', async () => {
    const broker = start();
    await broker.query(1, 'SELECT first');
    const read = broker.scan(1, 'SELECT raised');
    const late = broker.query(1, 'SELECT late').catch((e) => e);
    await new Promise((r) => setTimeout(r, 0));
    await broker.end(1, true);
    await read;
    expect(await late).toBeInstanceOf(OperationEndedError);
    expect(log.indexOf('COMMIT')).toBeGreaterThan(log.indexOf('restore false'));
    expect(log).not.toContain('SELECT late');
  });
});
