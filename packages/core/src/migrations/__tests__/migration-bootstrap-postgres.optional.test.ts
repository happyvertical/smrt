import { randomUUID } from 'node:crypto';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropScratchDatabase } from '../../__tests__/fixtures/postgres-scratch-database.js';
import {
  ensureSystemTables,
  runSerializedAgainstSystemTableBootstrap,
} from '../../system/index.js';
import { MigrationTracker } from '../tracker.js';

const pgUrl = process.env.SMRT_TEST_POSTGRES_URL;
const bootstrapLock =
  "pg_try_advisory_xact_lock(hashtext('smrt'), hashtext('system-tables'))";

describe.skipIf(!pgUrl)(
  'atomic migration bootstrap on PostgreSQL (#5895)',
  () => {
    let admin: DatabaseInterface;
    let databaseName: string;
    let url: string;
    let db: DatabaseInterface;
    const handles: DatabaseInterface[] = [];

    const connect = async () => {
      const handle = await getDatabase({
        type: 'postgres',
        url,
        dbid: `bootstrap5895-${randomUUID()}`,
      });
      handles.push(handle);
      return handle;
    };
    const apply = (on: DatabaseInterface, id: string, up: string[]) =>
      new MigrationTracker({ db: on, engineHint: 'postgres' }).applyAll(
        [{ id, description: id, version: '1.0.0', up, down: [] }],
        { atomic: true, postgresSafe: false },
      );
    const live = async (table: string) =>
      (await db.query('SELECT to_regclass(?) AS name', table)).rows[0].name !==
      null;
    const canAcquire = async () =>
      (await db.query(`SELECT ${bootstrapLock} AS acquired`)).rows[0].acquired;

    beforeEach(async () => {
      admin = await getDatabase({
        type: 'postgres',
        url: process.env.SMRT_TEST_POSTGRES_ADMIN_URL ?? pgUrl,
      });
      databaseName = `smrt_r5895_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const parsed = new URL(pgUrl as string);
      const owner = `"${decodeURIComponent(parsed.username).replace(/"/g, '""')}"`;
      await admin.query(`CREATE DATABASE ${databaseName} OWNER ${owner}`);
      parsed.pathname = `/${databaseName}`;
      url = String(parsed);
      db = await connect();
    });
    afterEach(async () => {
      for (const handle of handles.splice(0)) await handle.close?.();
      if (databaseName) await dropScratchDatabase(admin, databaseName);
      await admin?.close?.();
    });

    it.each([
      false,
      true,
    ])('two native batches contend without the history-index lock upgrade cycle (caller bootstrap: %s)', async (callerBootstrap) => {
      await new MigrationTracker({ db, engineHint: 'postgres' }).initialize();
      await db.query('CREATE TABLE bootstrap_retired (id TEXT PRIMARY KEY)');
      const pids: number[] = [];
      let writes = 0;
      let release!: () => void;
      let firstWrite!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const arrived = new Promise<void>((resolve) => {
        firstWrite = resolve;
      });
      const wrap = (on: DatabaseInterface): DatabaseInterface =>
        new Proxy(on, {
          get(target, key, receiver) {
            const value = Reflect.get(target, key, receiver);
            if (typeof value !== 'function') return value;
            if (key === 'transaction')
              return (work: (tx: DatabaseInterface) => Promise<unknown>) =>
                value.call(target, async (tx: DatabaseInterface) => {
                  pids.push(
                    Number(
                      (await tx.query('SELECT pg_backend_pid() AS pid')).rows[0]
                        .pid,
                    ),
                  );
                  return work(wrap(tx));
                });
            if (key !== 'query') return value.bind(target);
            return async (sql: string, ...args: unknown[]) => {
              if (/^\s*INSERT INTO _smrt_schema_migrations/.test(sql)) {
                writes++;
                firstWrite();
                await held;
              }
              return value.call(target, sql, ...args);
            };
          },
        });
      const peers = await Promise.all([connect(), connect()]);
      const up = [
        'DO $retire$ BEGIN LOCK TABLE bootstrap_retired IN ACCESS EXCLUSIVE MODE; EXCEPTION WHEN undefined_table THEN NULL; END $retire$',
        'DROP TABLE IF EXISTS bootstrap_retired',
      ];
      const settled = Promise.allSettled(
        peers.map((peer, i) => {
          const on = wrap(peer);
          if (!callerBootstrap) return apply(on, `contender_${i}`, up);
          return on.transaction!(async (tx) => {
            const scoped = tx as unknown as DatabaseInterface;
            await new MigrationTracker({
              db: scoped,
              engineHint: 'postgres',
            }).initialize();
            return apply(scoped, `contender_${i}`, up);
          });
        }),
      );
      let queued = false;
      let outcomes: Awaited<typeof settled>;
      try {
        await arrived;
        await vi.waitFor(
          async () => {
            const locks = (
              await db.query(
                "SELECT pid, mode, granted, pg_blocking_pids(pid) AS blockers FROM pg_locks WHERE locktype = 'advisory' AND pid = ANY(?::int[]) AND NOT granted",
                [pids],
              )
            ).rows;
            queued = locks.length > 0;
            // On the old executor both native transactions reach the INSERT
            // holding ShareLock. On the fixed executor the peer is observably
            // waiting before index DDL; neither actor is serialized by the test.
            expect(writes === 2 || queued).toBe(true);
          },
          { interval: 10, timeout: 10000 },
        );
      } finally {
        release();
        outcomes = await settled;
      }
      expect(outcomes.map((outcome) => outcome.status)).toEqual([
        'fulfilled',
        'fulfilled',
      ]);
      for (const outcome of outcomes) {
        if (outcome.status === 'fulfilled')
          expect(outcome.value[0].success).toBe(true);
      }
      expect(queued).toBe(true);
      expect(await live('bootstrap_retired')).toBe(false);
      expect(await canAcquire()).toBe(true);
    });

    it('shares the canonical bootstrap order with public system-table coordinators', async () => {
      // Respect the base-provision-before-caller-transaction contract.
      await ensureSystemTables(db, 'postgres');
      const [coordinator, caller] = await Promise.all([connect(), connect()]);
      let coordinatorPid = 0;
      let callerPid = 0;
      let initialized = false;
      let entered!: () => void;
      let proceedCoordinator!: () => void;
      let proceedCaller!: () => void;
      const coordinatorHeld = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const coordinatorGate = new Promise<void>((resolve) => {
        proceedCoordinator = resolve;
      });
      const callerGate = new Promise<void>((resolve) => {
        proceedCaller = resolve;
      });
      const first = runSerializedAgainstSystemTableBootstrap(
        coordinator,
        'postgres',
        async (scoped) => {
          coordinatorPid = Number(
            (await scoped.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,
          );
          entered();
          await coordinatorGate;
          await new MigrationTracker({
            db: scoped,
            engineHint: 'postgres',
          }).initialize();
        },
      );
      const second = (async () => {
        await coordinatorHeld;
        return caller.transaction!(async (tx) => {
          const scoped = tx as unknown as DatabaseInterface;
          callerPid = Number(
            (await scoped.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,
          );
          await new MigrationTracker({
            db: scoped,
            engineHint: 'postgres',
          }).initialize();
          initialized = true;
          await callerGate;
          await runSerializedAgainstSystemTableBootstrap(
            scoped,
            'postgres',
            async (unit) => {
              await unit.query('SELECT 1');
            },
          );
        });
      })();
      const settled = Promise.allSettled([first, second]);
      let queuedOnCanonical = false;
      let outcomes: Awaited<typeof settled>;
      try {
        await coordinatorHeld;
        await vi.waitFor(
          async () => {
            const rows = (
              await db.query(
                "SELECT pg_blocking_pids(pid) AS blockers FROM pg_locks WHERE locktype = 'advisory' AND pid = ? AND NOT granted AND objid = hashtext('system-tables')::oid",
                callerPid,
              )
            ).rows;
            queuedOnCanonical = rows.some((row) =>
              (row.blockers as number[]).includes(coordinatorPid),
            );
            expect(initialized || queuedOnCanonical).toBe(true);
          },
          { interval: 10, timeout: 10000 },
        );
        proceedCoordinator();
        if (initialized) {
          // The incorrect dedicated-key implementation holds that key while
          // the coordinator holds the canonical key. Establish its reciprocal
          // native wait before allowing the caller to request the canonical key.
          await vi.waitFor(
            async () => {
              const rows = (
                await db.query(
                  "SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND pid = ? AND NOT granted",
                  coordinatorPid,
                )
              ).rows;
              expect(rows.length).toBeGreaterThan(0);
            },
            { interval: 10, timeout: 10000 },
          );
        }
      } finally {
        proceedCoordinator();
        proceedCaller();
        outcomes = await settled;
      }
      expect(outcomes.map((outcome) => outcome.status)).toEqual([
        'fulfilled',
        'fulfilled',
      ]);
      expect(queuedOnCanonical).toBe(true);
    });

    it('bootstraps a fresh database for two concurrent atomic batches', async () => {
      const other = await connect();
      const results = await Promise.all([
        apply(db, 'fresh_a', ['CREATE TABLE fresh_a (id TEXT PRIMARY KEY)']),
        apply(other, 'fresh_b', ['CREATE TABLE fresh_b (id TEXT PRIMARY KEY)']),
      ]);
      expect(results.map((result) => result[0].success)).toEqual([true, true]);
      expect(await live('fresh_a')).toBe(true);
      expect(await live('fresh_b')).toBe(true);
      expect(await canAcquire()).toBe(true);
    });

    it('initializes a fresh database concurrently through query-only pooled root handles', async () => {
      const other = await connect();
      await Promise.all(
        [db, other].map((on) =>
          new MigrationTracker({
            db: { query: on.query.bind(on) } as DatabaseInterface,
            engineHint: 'postgres',
          }).initialize(),
        ),
      );
      expect(await live('_smrt_schema_migrations')).toBe(true);
      expect(await canAcquire()).toBe(true);
    });

    it('orders non-atomic applies inside two caller-owned transactions', async () => {
      const peers = await Promise.all([connect(), connect()]);
      const results = await Promise.all(
        peers.map((peer, i) =>
          peer.transaction!(async (tx) => {
            const tracker = new MigrationTracker({
              db: tx as unknown as DatabaseInterface,
              engineHint: 'postgres',
            });
            await tracker.initialize();
            return tracker.apply({
              id: `non_atomic_${i}`,
              description: 'caller owns the transaction',
              version: '1.0.0',
              up: [`CREATE TABLE non_atomic_${i} (id TEXT PRIMARY KEY)`],
              down: [],
            });
          }),
        ),
      );
      expect(results.map((result) => result.success)).toEqual([true, true]);
      expect(await live('non_atomic_0')).toBe(true);
      expect(await live('non_atomic_1')).toBe(true);
      expect(await canAcquire()).toBe(true);
    });

    it.each([
      'commit',
      'rollback',
    ] as const)('keeps bootstrap locks on the caller transaction until %s', async (ending) => {
      const caller = await connect();
      const work = caller.transaction?.(async (tx) => {
        const result = await apply(
          tx as unknown as DatabaseInterface,
          'caller',
          ['CREATE TABLE caller_work (id TEXT PRIMARY KEY)'],
        );
        expect(result[0].success).toBe(true);
        expect(await canAcquire()).toBe(false);
        if (ending === 'rollback') throw new Error('caller rollback');
      });
      if (ending === 'rollback')
        await expect(work).rejects.toThrow('caller rollback');
      else await work;
      expect(await canAcquire()).toBe(true);
      expect(await live('caller_work')).toBe(ending === 'commit');
    });

    it('rolls back failed DDL and its lock while the caller catches and commits', async () => {
      const caller = await connect();
      await caller.transaction?.(async (tx) => {
        const scoped = tx as unknown as DatabaseInterface;
        await scoped.query('CREATE TABLE caller_kept (id TEXT PRIMARY KEY)');
        const result = await apply(scoped, 'failed', [
          'CREATE TABLE caller_failed (id TEXT PRIMARY KEY)',
          'SELECT 1 / 0',
        ]);
        expect(result[0].success).toBe(false);
        expect(await canAcquire()).toBe(true);
        await scoped.query(
          'INSERT INTO caller_kept VALUES (?)',
          'still usable',
        );
      });
      expect(await live('caller_failed')).toBe(false);
      expect((await db.query('SELECT * FROM caller_kept')).rows).toHaveLength(
        1,
      );
    });

    it('bounds bootstrap contention and restores connection timeout settings', async () => {
      const caller = await connect();
      const waiter = await connect();
      const before = (await waiter.query('SHOW lock_timeout')).rows;
      await caller.transaction?.(async (tx) => {
        await apply(tx as unknown as DatabaseInterface, 'holder', [
          'CREATE TABLE holder_work (id TEXT PRIMARY KEY)',
        ]);
        const tracker = new MigrationTracker({
          db: waiter,
          engineHint: 'postgres',
          lockTimeout: 100,
        });
        await expect(
          tracker.applyAll(
            [
              {
                id: 'waiter',
                description: 'waiter',
                version: '1.0.0',
                up: ['CREATE TABLE waiter_work (id TEXT PRIMARY KEY)'],
                down: [],
              },
            ],
            { atomic: true },
          ),
        ).rejects.toThrow(/SQLSTATE 55P03/);
        expect((await waiter.query('SHOW lock_timeout')).rows).toEqual(before);
        expect(await canAcquire()).toBe(false);
      });
      expect(await canAcquire()).toBe(true);
      expect(await live('waiter_work')).toBe(false);
    });
  },
);
