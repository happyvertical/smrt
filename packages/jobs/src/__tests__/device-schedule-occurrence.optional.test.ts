import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DeviceExecutionStore,
  type DeviceExecutionTarget,
  type DeviceScheduleOccurrenceAdmission,
  type DeviceScheduleOccurrenceInput,
} from '../index.js';

const target: DeviceExecutionTarget = {
  tenantId: randomUUID(),
  memberId: randomUUID(),
  deviceId: randomUUID(),
  generation: 1,
};
const scheduleId = randomUUID();
const instant = (minute: number) =>
  new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
const request = (
  minute: number,
  schedule: string = scheduleId,
): DeviceScheduleOccurrenceInput => ({
  scheduleId: schedule,
  occurrenceAt: instant(minute),
  workId: randomUUID(),
});
const postgresUrl = process.env.SMRT_TEST_POSTGRES_URL;

it('exports the internal device schedule slot for lazy activation', async () => {
  const jobs = await import('../index.js');
  const model = '@happyvertical/smrt-jobs:SmrtDeviceScheduleSlot';
  expect(jobs).toHaveProperty('SmrtDeviceScheduleSlot', expect.any(Function));
  expect(ObjectRegistry.getConfig(model)).toMatchObject({
    api: false,
    cli: false,
    mcp: false,
    tenantScoped: { mode: 'required' },
  });
});

function runTransaction<T>(
  db: DatabaseInterface,
  run: (tx: DatabaseInterface) => Promise<T>,
) {
  if (!db.transaction) throw new Error('Expected transaction support');
  return db.transaction(run);
}

function executionId(receipt: DeviceScheduleOccurrenceAdmission) {
  if (!('executionId' in receipt))
    throw new Error('Expected occurrence receipt');
  return receipt.executionId;
}

for (const engine of ['libsql', 'node-sqlite', 'postgres'] as const) {
  describe.skipIf(engine === 'postgres' && !postgresUrl)(
    `scheduled device occurrences (${engine})`,
    () => {
      let db: DatabaseInterface;
      let peerDb: DatabaseInterface;
      let store: DeviceExecutionStore;
      let peer: DeviceExecutionStore;
      let sqliteDir: string | undefined;
      let admin: DatabaseInterface | undefined;
      let databaseName: string | undefined;

      beforeAll(async () => {
        if (engine === 'postgres' && postgresUrl) {
          admin = await getDatabase({
            type: 'postgres',
            url: postgresUrl,
            cache: false,
          });
          databaseName = `occurrence_${randomUUID().replaceAll('-', '')}`;
          await admin.query(`CREATE DATABASE ${databaseName}`);
          const url = new URL(postgresUrl);
          url.pathname = `/${databaseName}`;
          const options = {
            type: 'postgres' as const,
            url: url.toString(),
            cache: false,
            max: 1,
          };
          db = await getDatabase(options);
          peerDb = await getDatabase(options);
        } else if (engine === 'node-sqlite') {
          sqliteDir = await realpath(
            await mkdtemp(join(tmpdir(), 'smrt-device-occurrence-')),
          );
          db = await getDatabase({
            type: 'sqlite',
            url: join(sqliteDir, 'occurrences.sqlite'),
            cache: false,
            secureFile: {
              driver: 'node:sqlite',
              custody: 'trusted-parent',
              root: sqliteDir,
            },
          });
        } else {
          db = await getDatabase({
            type: 'sqlite',
            url: ':memory:',
            cache: false,
          });
        }
        expect(db.engine).toBe(engine);
        await getTestDatabase({
          db,
          classes: ['SmrtDeviceExecution', 'SmrtDeviceScheduleSlot'],
        });
        peerDb ??= db;
        store = new DeviceExecutionStore(db);
        peer = new DeviceExecutionStore(peerDb);
        // ScheduleRunner owns this table in the host app. Reproduce the
        // relevant lock predicates without bringing the agents package into jobs.
        const idType = engine === 'postgres' ? 'UUID' : 'TEXT';
        await db.query(`CREATE TABLE _smrt_agent_schedules (
          id ${idType} PRIMARY KEY, tenant_id ${idType} NOT NULL, running_count INTEGER NOT NULL,
          enabled BOOLEAN NOT NULL, status TEXT NOT NULL, next_run TEXT NOT NULL
        )`);
      });

      beforeEach(async () => {
        await db.query('DELETE FROM _smrt_device_executions');
        await db.query('DELETE FROM _smrt_device_schedule_slots');
        await db.query('DELETE FROM _smrt_agent_schedules');
        await db.query(
          `INSERT INTO _smrt_agent_schedules (id, tenant_id, running_count, enabled, status, next_run)
                        VALUES (?, ?, 0, TRUE, 'active', ?)`,
          scheduleId,
          target.tenantId,
          instant(1),
        );
      });

      afterAll(async () => {
        if (peerDb && peerDb !== db) await peerDb.close?.();
        await db?.close?.();
        if (admin && databaseName) {
          await admin.query(
            `DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`,
          );
          await admin.close?.();
        }
        if (sqliteDir) await rm(sqliteDir, { recursive: true, force: true });
      });

      function admit(input: ReturnType<typeof request>, scope = target) {
        return runTransaction(db, (transaction) =>
          store.admitOccurrence(scope, input, { transaction }),
        );
      }

      async function claim() {
        const lease = await store.claim(target, 60_000);
        if (!lease) throw new Error('Expected a lease');
        return lease;
      }

      function hostAdmit(
        input: ReturnType<typeof request>,
        connection = db,
        executions = store,
      ) {
        return runTransaction(connection, async (transaction) => {
          const locked = await transaction.query(
            `UPDATE _smrt_agent_schedules SET running_count = running_count
             WHERE id = ? AND tenant_id = ? AND enabled = TRUE
               AND status = 'active' AND next_run = ? RETURNING id`,
            input.scheduleId,
            target.tenantId,
            input.occurrenceAt,
          );
          if (!locked.rows.length) return null;
          return executions.admitOccurrence(target, input, { transaction });
        });
      }

      function pause(status = 'paused', connection = db, executions = store) {
        return runTransaction(connection, async (transaction) => {
          await transaction.query(
            'UPDATE _smrt_agent_schedules SET enabled = FALSE, status = ? WHERE id = ? AND tenant_id = ?',
            status,
            scheduleId,
            target.tenantId,
          );
          return executions.cancelPendingOccurrence(target, scheduleId, {
            transaction,
          });
        });
      }

      async function resume(minute: number) {
        await db.query(
          "UPDATE _smrt_agent_schedules SET enabled = TRUE, status = 'active', next_run = ? WHERE id = ?",
          instant(minute),
          scheduleId,
        );
      }

      it('isolates canonical schedule and device target scopes', async () => {
        const first = request(1);
        const admitted = await admit(first);
        const separateScopes = [
          { ...target, tenantId: randomUUID() },
          { ...target, memberId: randomUUID() },
          { ...target, deviceId: randomUUID() },
          { ...target, generation: 2 },
        ];
        const ids = new Set([executionId(admitted)]);
        for (const scope of separateScopes) {
          ids.add(executionId(await admit(first, scope)));
        }
        ids.add(executionId(await admit(request(1, randomUUID()))));
        expect(ids.size).toBe(6);
        expect(
          (await db.query('SELECT id FROM _smrt_device_schedule_slots')).rows,
        ).toHaveLength(6);
        await expect(
          withTenant({ tenantId: separateScopes[0].tenantId }, () =>
            admit(request(2)),
          ),
        ).rejects.toThrow('active tenant');
        await expect(
          store.admitOccurrence(target, first, { transaction: db }),
        ).rejects.toThrow('caller-owned transaction');
        await expect(
          admit({ ...first, scheduleId: 'invalid' }),
        ).rejects.toThrow('scheduleId');
        await expect(admit({ ...first, workId: '/tmp/work' })).rejects.toThrow(
          'workId',
        );
        for (const occurrenceAt of [
          '2026-01-01T00:00:00Z',
          '2026-01-01T00:00:00.000+00:00',
          '2026-02-30T00:00:00.000Z',
          '2026-01-01T24:00:00.000Z',
        ]) {
          await expect(admit({ ...first, occurrenceAt })).rejects.toThrow(
            'occurrenceAt',
          );
        }
        const extra = { ...first, grant: 'untrusted' };
        await expect(admit(extra)).rejects.toThrow(
          'Invalid device execution input',
        );
      });

      it('replays stable receipts and never resurrects a late or retired occurrence', async () => {
        const first = request(1);
        const last = request(3);
        const original = await admit(first);
        expect(original).toMatchObject({
          outcome: 'admitted',
          skippedCount: 0,
        });
        expect(await admit(first)).toEqual({
          ...original,
          outcome: 'replayed',
        });
        const replacement = await admit(last);
        expect(replacement).toMatchObject({
          outcome: 'admitted',
          skippedCount: 1,
        });
        expect(await admit(first)).toEqual({
          ...original,
          outcome: 'replayed',
        });
        expect(await admit(last)).toEqual({
          ...replacement,
          outcome: 'replayed',
        });
        expect(await admit(request(1))).toEqual({ outcome: 'conflict' });
        expect(await admit(request(2))).toEqual({ outcome: 'stale' });
        expect(
          (await db.query('SELECT id FROM _smrt_device_executions')).rows,
        ).toHaveLength(2);
        expect(await store.get(target, executionId(original))).toMatchObject({
          status: 'cancelled',
        });
        const claimed = await claim();
        expect(claimed.ref.executionId).toBe(executionId(replacement));
        expect(await store.start(target, claimed.ref)).toBe(true);
        expect(
          await store.acknowledge(target, claimed.ref, { status: 'completed' }),
        ).toBe('accepted');
        await db.query(
          'DELETE FROM _smrt_device_executions WHERE id = ?',
          claimed.ref.executionId,
        );
        expect(await admit(last)).toEqual({ outcome: 'stale' });
        expect(await admit(request(2))).toEqual({ outcome: 'stale' });
        expect(await store.claim(target, 60_000)).toBeNull();
      });

      it('aggregates exact skips across leased and pending work and preserves started history', async () => {
        const first = await admit(request(1));
        const second = await admit(request(2));
        const leased = await claim();
        expect(leased.ref.executionId).toBe(executionId(second));
        const third = await admit(request(3));
        expect(third).toMatchObject({ skippedCount: 2 });
        expect(await store.start(target, leased.ref)).toBe(false);
        expect(await store.get(target, executionId(first))).toMatchObject({
          status: 'cancelled',
        });
        expect(await store.get(target, executionId(second))).toMatchObject({
          status: 'cancelled',
        });
        const thirdLease = await claim();
        expect(thirdLease.ref.executionId).toBe(executionId(third));
        expect(await store.start(target, thirdLease.ref)).toBe(true);
        const fourth = await admit(request(4));
        expect(fourth).toMatchObject({ skippedCount: 0 });
        expect(await store.get(target, executionId(third))).toMatchObject({
          status: 'started',
        });
        expect(
          await store.acknowledge(target, thirdLease.ref, {
            status: 'completed',
          }),
        ).toBe('accepted');
        const fourthLease = await claim();
        expect(fourthLease.ref.executionId).toBe(executionId(fourth));
        expect(await store.start(target, fourthLease.ref)).toBe(true);
        expect(await store.cancel(target, fourthLease.ref.executionId)).toBe(
          true,
        );
        const fifth = await admit(request(5));
        expect(fifth).toMatchObject({ skippedCount: 0 });
        expect(await store.get(target, executionId(third))).toMatchObject({
          status: 'completed',
        });
        expect(await store.get(target, executionId(fourth))).toMatchObject({
          status: 'uncertain',
        });
      });

      it('shares the host schedule lock for admission, pause and cancellation', async () => {
        const first = request(1);
        await pause();
        expect(await hostAdmit(first)).toBeNull();
        expect(await store.claim(target, 60_000)).toBeNull();
        await resume(1);

        const admitted = await hostAdmit(first);
        if (!admitted) throw new Error('Expected the active schedule to admit');
        const lease = await claim();
        expect(lease.ref.executionId).toBe(executionId(admitted));
        expect(await pause('cancelled')).toBe(true);
        expect(await store.start(target, lease.ref)).toBe(false);
        expect(await hostAdmit(first)).toBeNull();
        expect(await store.get(target, executionId(admitted))).toMatchObject({
          status: 'cancelled',
        });

        await resume(2);
        expect(await hostAdmit(first)).toBeNull();
        const next = await hostAdmit(request(2));
        expect(next).toMatchObject({ outcome: 'admitted', skippedCount: 0 });
        const started = await claim();
        expect(await store.start(target, started.ref)).toBe(true);
        expect(await pause()).toBe(false);
        expect(await store.get(target, started.ref.executionId)).toMatchObject({
          status: 'started',
        });
      });

      it('rolls back the new receipt, slot advance and prior lease fence together', async () => {
        const first = await admit(request(1));
        const prior = await claim();
        const next = request(2);
        let rolledBack: string | undefined;
        await expect(
          runTransaction(db, async (transaction) => {
            const result = await store.admitOccurrence(target, next, {
              transaction,
            });
            rolledBack = executionId(result);
            expect(result).toMatchObject({
              outcome: 'admitted',
              skippedCount: 1,
            });
            expect(
              await store.get(target, prior.ref.executionId, { transaction }),
            ).toMatchObject({ status: 'cancelled' });
            throw new Error('abort domain write');
          }),
        ).rejects.toThrow('abort domain write');
        if (!rolledBack)
          throw new Error('Expected a rolled-back occurrence ID');
        expect(await store.get(target, rolledBack)).toBeNull();
        expect(prior.ref.executionId).toBe(executionId(first));
        expect(await store.start(target, prior.ref)).toBe(true);
        expect(await admit(next)).toMatchObject({
          outcome: 'admitted',
          skippedCount: 0,
        });
        expect(await store.get(target, prior.ref.executionId)).toMatchObject({
          status: 'started',
        });
      });

      it('keeps the prior lease valid if the exact skipped count cannot be represented', async () => {
        const original = executionId(await admit(request(1)));
        const prior = await claim();
        await db.query(
          'UPDATE _smrt_device_executions SET skipped_count = ? WHERE id = ?',
          2_147_483_647,
          original,
        );
        await expect(admit(request(2))).rejects.toThrow(
          'skipped count exceeds the supported range',
        );
        expect(await store.start(target, prior.ref)).toBe(true);
      });

      it.runIf(engine === 'postgres')(
        'serializes two independent hosts and a competing lease start',
        async () => {
          const first = request(1);
          const admitOnPeer = (input: ReturnType<typeof request>) =>
            runTransaction(peerDb, (transaction) =>
              peer.admitOccurrence(target, input, { transaction }),
            );
          const same = await Promise.all([admit(first), admitOnPeer(first)]);
          expect(same.map(({ outcome }) => outcome).sort()).toEqual([
            'admitted',
            'replayed',
          ]);
          expect(executionId(same[0])).toBe(executionId(same[1]));
          const leased = await claim();
          const [replacement, started] = await Promise.all([
            admit(request(2)),
            peer.start(target, leased.ref),
          ]);
          expect(replacement).toMatchObject({
            outcome: 'admitted',
            skippedCount: started ? 0 : 1,
          });
          expect(await store.get(target, leased.ref.executionId)).toMatchObject(
            {
              status: started ? 'started' : 'cancelled',
            },
          );
          const latest = request(4);
          await Promise.all([admit(request(3)), admitOnPeer(latest)]);
          const replacementReplay = await admit(latest);
          expect(replacementReplay.outcome).toBe('replayed');
          expect((await claim()).ref.executionId).toBe(
            executionId(replacementReplay),
          );
          expect(await store.claim(target, 60_000)).toBeNull();
        },
      );

      it.runIf(engine === 'postgres')(
        'orders a host admission against a simultaneous schedule pause',
        async () => {
          const first = request(1);
          const [admission, fenced] = await Promise.all([
            hostAdmit(first),
            pause('paused', peerDb, peer),
          ]);
          expect(fenced).toBe(admission !== null);
          if (admission) {
            expect(
              await store.get(target, executionId(admission)),
            ).toMatchObject({ status: 'cancelled' });
          }
          expect(await hostAdmit(first)).toBeNull();
          expect(await store.claim(target, 60_000)).toBeNull();
        },
      );
    },
  );
}
