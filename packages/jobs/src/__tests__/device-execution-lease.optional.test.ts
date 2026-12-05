import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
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
  type DeviceExecutionAcknowledgement,
  type DeviceExecutionLease,
  type DeviceExecutionLeaseRef,
  DeviceExecutionStore,
  type DeviceExecutionTarget,
} from '../index.js';
import { SmrtJobCollection } from '../smrt-job.js';

const target: DeviceExecutionTarget = {
  tenantId: randomUUID(),
  memberId: randomUUID(),
  deviceId: randomUUID(),
  generation: 1,
};
const otherTargets: DeviceExecutionTarget[] = [
  { ...target, tenantId: randomUUID() },
  { ...target, memberId: randomUUID() },
  { ...target, deviceId: randomUUID() },
  { ...target, generation: 2 },
];
const classes = ['SmrtDeviceExecution', 'SmrtJob'];
const postgresUrl = process.env.SMRT_TEST_POSTGRES_URL;

it('exports the internal device model for lazy activation', async () => {
  // Generated activation imports the package root and looks up the model's
  // named export even when no public surface is generated for that model.
  const jobs = await import('../index.js');
  const model = '@happyvertical/smrt-jobs:SmrtDeviceExecution';
  expect(jobs).toHaveProperty('SmrtDeviceExecution', expect.any(Function));
  expect(ObjectRegistry.getConfig(model)).toMatchObject({
    api: false,
    cli: false,
    mcp: false,
    tenantScoped: { mode: 'required' },
  });
});

const engines = ['libsql', 'node-sqlite', 'postgres'] as const;
for (const engine of engines) {
  describe.skipIf(engine === 'postgres' && !postgresUrl)(
    `DeviceExecutionStore (${engine})`,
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
          databaseName = `lease_${randomUUID().replaceAll('-', '')}`;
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
            await mkdtemp(join(tmpdir(), 'smrt-device-lease-')),
          );
          db = await getDatabase({
            type: 'sqlite',
            url: join(sqliteDir, 'device-leases.sqlite'),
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
        await getTestDatabase({ db, classes });
        peerDb ??= db;
        store = new DeviceExecutionStore(db);
        peer = new DeviceExecutionStore(peerDb);
      });

      beforeEach(async () => {
        await db.query('DELETE FROM _smrt_device_executions');
        await db.query('DELETE FROM _smrt_jobs');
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

      async function enqueue(scope = target): Promise<string> {
        return store.enqueue(scope, { workId: randomUUID() });
      }

      async function claim(): Promise<DeviceExecutionLease> {
        const lease = await store.claim(target, 60_000);
        if (!lease) throw new Error('Expected a device execution lease');
        expect(lease.expiresAt.getTime()).toBeGreaterThan(Date.now());
        return lease;
      }

      async function expireAtDatabase(
        ref: DeviceExecutionLeaseRef,
      ): Promise<void> {
        await db.query(
          'UPDATE _smrt_device_executions SET lease_expires_at = ? WHERE id = ?',
          '2000-01-01T00:00:00.000Z',
          ref.executionId,
        );
      }

      it('enforces the exact scope at every entry point', async () => {
        expect(await store.claim(target, 60_000)).toBeNull();
        const workId = randomUUID();
        const executionId = await store.enqueue(target, { workId });
        for (const other of otherTargets) {
          expect(await store.claim(other, 60_000)).toBeNull();
        }
        const { ref } = await claim();
        expect(ref.executionId).toBe(executionId);
        for (const other of otherTargets) {
          expect(await store.get(other, executionId)).toBeNull();
          expect(await store.start(other, ref)).toBe(false);
          expect(await store.cancel(other, executionId)).toBe(false);
          await store.invalidate(other);
        }
        await expect(
          withTenant({ tenantId: otherTargets[0].tenantId }, () =>
            store.enqueue(target, { workId }),
          ),
        ).rejects.toThrow('active tenant');
        await expect(
          withTenant({ tenantId: otherTargets[0].tenantId }, () =>
            store.claim(target, 60_000),
          ),
        ).rejects.toThrow('active tenant');
        expect(await store.start(target, ref)).toBe(true);
        for (const other of otherTargets) {
          expect(
            await store.acknowledge(other, ref, { status: 'completed' }),
          ).toBeNull();
        }
        expect(
          await store.acknowledge(target, ref, { status: 'completed' }),
        ).toBe('accepted');
        expect(await store.get(target, executionId)).toEqual({
          workId,
          status: 'completed',
          resultId: null,
        });
      });

      it('rejects malformed inputs and leaves the lease valid', async () => {
        await expect(
          store.enqueue(target, { workId: '/tmp/work' }),
        ).rejects.toThrow('workId');
        const unsafe = { workId: randomUUID(), command: 'run a program' };
        await expect(store.enqueue(target, unsafe)).rejects.toThrow(
          'Invalid device execution input',
        );
        await expect(
          store.claim({ ...target, generation: 0.5 }, 60_000),
        ).rejects.toThrow('generation');
        for (const leaseMs of [
          0,
          -1,
          Number.NaN,
          Number.POSITIVE_INFINITY,
          2 ** 31,
        ]) {
          await expect(store.claim(target, leaseMs)).rejects.toThrow('leaseMs');
        }
        await enqueue();
        const { ref } = await claim();
        await expect(
          store.start(target, { ...ref, leaseToken: 'missing' }),
        ).rejects.toThrow('leaseToken');
        const hasPath = { ...ref, path: '/tmp/work' };
        await expect(store.start(target, hasPath)).rejects.toThrow(
          'Invalid device execution input',
        );
        expect(await store.start(target, ref)).toBe(true);
        await expect(
          store.acknowledge(target, ref, {
            status: 'unknown',
          } as unknown as DeviceExecutionAcknowledgement),
        ).rejects.toThrow('status');
        await expect(
          store.acknowledge(target, ref, {
            status: 'completed',
            resultId: '/tmp/result',
          }),
        ).rejects.toThrow('resultId');
        const extra = { status: 'completed' as const, credential: 'untrusted' };
        await expect(store.acknowledge(target, ref, extra)).rejects.toThrow(
          'Invalid device execution input',
        );
        expect(await store.get(target, ref.executionId)).toMatchObject({
          status: 'started',
        });
      });

      it('claims each row at most once and isolates local TaskRunner claims', async () => {
        const jobs = await SmrtJobCollection.create({ db });
        const local = await jobs.enqueueJob({
          objectType: 'DeviceLeaseLocalProbe',
          method: 'run',
        });
        const remote = await enqueue();
        expect((await jobs.listReady()).map((job) => job.id)).toEqual([
          local.id,
        ]);
        expect(
          (await jobs.claimReady({ workerId: 'local', limit: 10 })).map(
            (job) => job.id,
          ),
        ).toEqual([local.id]);
        const competing = await Promise.all([
          store.claim(target, 60_000),
          peer.claim(target, 60_000),
        ]);
        expect(competing.filter(Boolean)).toHaveLength(1);
        expect(competing.find(Boolean)?.ref.executionId).toBe(remote);
        const remaining = await Promise.all([enqueue(), enqueue(), enqueue()]);
        const claims = await Promise.all([
          store.claim(target, 60_000),
          peer.claim(target, 60_000),
        ]);
        expect(claims.every(Boolean)).toBe(true);
        expect(new Set(claims.map((one) => one?.ref.executionId)).size).toBe(2);
        expect(remaining).toContain((await claim()).ref.executionId);
        expect(await store.claim(target, 60_000)).toBeNull();
      });

      it('reassigns expired unstarted work and never redispatches a durable start', async () => {
        const executionId = await enqueue();
        const { ref: old } = await claim();
        expect(
          await store.acknowledge(target, old, { status: 'completed' }),
        ).toBeNull();
        await expireAtDatabase(old);
        expect(await store.start(target, old)).toBe(false);
        const { ref } = await claim();
        expect(ref.executionId).toBe(executionId);
        expect(ref.leaseToken).not.toBe(old.leaseToken);
        expect(await store.start(target, old)).toBe(false);
        expect(await store.start(target, ref)).toBe(true);
        expect(await store.start(target, ref)).toBe(false);
        await expireAtDatabase(ref);
        expect(await store.claim(target, 60_000)).toBeNull();
        expect(
          await store.acknowledge(target, ref, { status: 'completed' }),
        ).toBeNull();
        await store.expire(otherTargets[0]);
        expect(await store.get(target, executionId)).toMatchObject({
          status: 'started',
        });
        await store.expire(target);
        expect(await store.get(target, executionId)).toMatchObject({
          status: 'uncertain',
        });
        expect(await store.claim(target, 60_000)).toBeNull();

        const pending = await enqueue();
        const { ref: unstarted } = await claim();
        await expireAtDatabase(unstarted);
        await store.expire(target);
        expect(await store.get(target, pending)).toMatchObject({
          status: 'pending',
        });
        expect((await claim()).ref.leaseToken).not.toBe(unstarted.leaseToken);
      });

      it('commits one result and accepts only identical retries after response loss', async () => {
        await enqueue();
        const { ref } = await claim();
        const results = [
          { status: 'completed', resultId: randomUUID() },
          { status: 'failed', resultId: randomUUID() },
        ] satisfies DeviceExecutionAcknowledgement[];
        expect(await store.start(target, ref)).toBe(true);
        expect(
          await store.acknowledge(
            target,
            { ...ref, leaseToken: randomUUID() },
            results[0],
          ),
        ).toBeNull();
        const racing = await Promise.all([
          store.acknowledge(target, ref, results[0]),
          peer.acknowledge(target, ref, results[1]),
        ]);
        const winner = racing.indexOf('accepted');
        expect(winner).toBeGreaterThanOrEqual(0);
        expect(racing[1 - winner]).toBeNull();
        await expireAtDatabase(ref);
        const restarted = new DeviceExecutionStore(peerDb);
        expect(await restarted.acknowledge(target, ref, results[winner])).toBe(
          'replayed',
        );
        expect(
          await restarted.acknowledge(target, ref, results[1 - winner]),
        ).toBeNull();
        expect(
          await restarted.acknowledge(target, ref, {
            ...results[winner],
            resultId: randomUUID(),
          }),
        ).toBeNull();
        expect(await store.get(target, ref.executionId)).toMatchObject(
          results[winner],
        );
        await enqueue();
        const { ref: absent } = await claim();
        expect(await store.start(target, absent)).toBe(true);
        expect(
          await store.acknowledge(target, absent, { status: 'failed' }),
        ).toBe('accepted');
        expect(
          await store.acknowledge(target, absent, {
            status: 'failed',
            resultId: null,
          }),
        ).toBe('replayed');
      });

      it('fences the revoked generation without touching work for the replacement', async () => {
        const settled = await enqueue();
        const { ref: completed } = await claim();
        expect(await store.start(target, completed)).toBe(true);
        expect(
          await store.acknowledge(target, completed, { status: 'completed' }),
        ).toBe('accepted');
        const started = await enqueue();
        const { ref: running } = await claim();
        expect(await store.start(target, running)).toBe(true);
        const leased = await enqueue();
        const { ref: unstarted } = await claim();
        const pending = await enqueue();
        const next = otherTargets[3];
        const replacement = await enqueue(next);
        await store.invalidate(target);
        await store.invalidate(target);
        expect(await store.start(target, unstarted)).toBe(false);
        expect(
          await store.acknowledge(target, running, { status: 'completed' }),
        ).toBeNull();
        expect(
          await store.acknowledge(next, running, { status: 'completed' }),
        ).toBeNull();
        expect(
          await store.acknowledge(next, completed, { status: 'completed' }),
        ).toBeNull();
        expect(await store.claim(target, 60_000)).toBeNull();
        expect(await store.get(target, pending)).toMatchObject({
          status: 'cancelled',
        });
        expect(await store.get(target, leased)).toMatchObject({
          status: 'cancelled',
        });
        expect(await store.get(target, started)).toMatchObject({
          status: 'uncertain',
        });
        expect(await store.get(target, settled)).toMatchObject({
          status: 'completed',
        });
        expect((await store.claim(next, 60_000))?.ref.executionId).toBe(
          replacement,
        );
      });

      it('serializes competing starts, cancellation and result writes on the row', async () => {
        await enqueue();
        const { ref: competing } = await claim();
        expect(
          (
            await Promise.all([
              store.start(target, competing),
              peer.start(target, competing),
            ])
          ).sort(),
        ).toEqual([false, true]);
        expect(await store.cancel(target, competing.executionId)).toBe(true);

        const atomicStart = await enqueue();
        const { ref } = await claim();
        const [started, cancelled] = await Promise.all([
          store.start(target, ref),
          peer.cancel(target, atomicStart),
        ]);
        expect(cancelled).toBe(true);
        expect(await store.get(target, atomicStart)).toMatchObject({
          status: started ? 'uncertain' : 'cancelled',
        });
        expect(await peer.start(target, ref)).toBe(false);
        expect(
          await peer.acknowledge(target, ref, { status: 'completed' }),
        ).toBeNull();

        const atomicResult = await enqueue();
        const { ref: running } = await claim();
        expect(await store.start(target, running)).toBe(true);
        const [acked, stopped] = await Promise.all([
          store.acknowledge(target, running, { status: 'completed' }),
          peer.cancel(target, atomicResult),
        ]);
        expect(stopped).toBe(acked === null);
        expect(await store.get(target, atomicResult)).toMatchObject({
          status: stopped ? 'uncertain' : 'completed',
        });
        expect(await store.cancel(target, atomicResult)).toBe(false);
      });

      it('rolls back admission, claim, start, result and invalidation on the caller executor', async () => {
        const durableId = await enqueue();
        let rolledBackId = '';
        const failure = new Error('abort domain write');
        if (!db.transaction) throw new Error('Expected transaction support');
        await expect(
          db.transaction(async (transaction) => {
            rolledBackId = await store.enqueue(
              target,
              { workId: randomUUID() },
              { transaction },
            );
            expect(
              await store.get(target, rolledBackId, { transaction }),
            ).toMatchObject({ status: 'pending' });
            const claimed = await store.claim(target, 60_000, { transaction });
            if (!claimed) throw new Error('Expected a transaction-bound lease');
            expect(
              await store.start(target, claimed.ref, { transaction }),
            ).toBe(true);
            expect(
              await store.acknowledge(
                target,
                claimed.ref,
                { status: 'completed' },
                { transaction },
              ),
            ).toBe('accepted');
            await store.invalidate(target, { transaction });
            expect(
              await store.get(target, durableId, { transaction }),
            ).toMatchObject({
              status:
                durableId === claimed.ref.executionId
                  ? 'completed'
                  : 'cancelled',
            });
            throw failure;
          }),
        ).rejects.toThrow(failure.message);
        expect(await store.get(target, rolledBackId)).toBeNull();
        expect(await store.get(target, durableId)).toMatchObject({
          status: 'pending',
          resultId: null,
        });
        const { ref } = await claim();
        expect(ref.executionId).toBe(durableId);
        expect(await store.start(target, ref)).toBe(true);
      });

      it.runIf(engine === 'postgres')(
        'checks the deadline after a PostgreSQL row lock is released',
        async () => {
          const id = await enqueue();
          const lease = await store.claim(target, 5_000);
          if (!lease) throw new Error('Expected a device execution lease');
          if (!db.transaction) throw new Error('Expected transaction support');
          const pid = (await peerDb.query('SELECT pg_backend_pid() AS pid'))
            .rows[0].pid;
          const state: { start?: Promise<boolean> } = {};
          await db.transaction(async (transaction) => {
            await transaction.query(
              'SELECT id FROM _smrt_device_executions WHERE id = ? FOR UPDATE',
              id,
            );
            state.start = peer.start(target, lease.ref);
            await vi.waitFor(async () => {
              const { rows } = await transaction.query(
                'SELECT cardinality(pg_blocking_pids(?)) AS blockers',
                pid,
              );
              expect(Number(rows[0].blockers)).toBeGreaterThan(0);
            });
            const deadline = () =>
              transaction.query(
                'SELECT lease_expires_at <= clock_timestamp() AS expired FROM _smrt_device_executions WHERE id = ?',
                id,
              );
            expect((await deadline()).rows[0].expired).toBe(false);
            await vi.waitFor(
              async () => expect((await deadline()).rows[0].expired).toBe(true),
              {
                timeout: 7_000,
              },
            );
          });
          expect(await state.start).toBe(false);
          expect((await claim()).ref.executionId).toBe(id);
        },
      );
    },
  );
}
