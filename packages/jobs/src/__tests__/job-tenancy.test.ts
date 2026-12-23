import {
  getTestDatabase,
  ObjectRegistry,
  SMRT_SCHEMA_VERSION,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { getTenantId, withTenant } from '@happyvertical/smrt-tenancy';
import { getDatabase } from '@happyvertical/sql';
import { afterEach, describe, expect, it } from 'vitest';
import { withBackgroundJobs } from '../object-extension.js';
import { createTaskRunner } from '../runner.js';
import { createScheduleRunner } from '../schedule-runner.js';
import { SmrtJobCollection } from '../smrt-job.js';
import { SmrtJobEventCollection } from '../smrt-job-event.js';
import { SmrtWorkerCollection } from '../smrt-worker.js';

@smrt()
class JobTenantProbe extends SmrtObject {
  static backgroundEligibleMethods = ['captureTenantId'];

  async captureTenantId(): Promise<string | null> {
    return getTenantId() ?? null;
  }
}

afterEach(() => {
  ObjectRegistry.configureCollectionCache(100);
});

describe('job tenancy propagation', () => {
  it('registers SmrtJob persistence fields with explicit runtime types', async () => {
    const fields = await ObjectRegistry.getAllFields('SmrtJob');

    expect(fields.get('tenantId')?.type).toBe('foreignKey');
    expect(fields.get('queue')?.type).toBe('text');
    expect(fields.get('queue')?._meta?.required).toBe(true);
    expect(fields.get('queue')?._meta?.default).toBe('default');
    expect(fields.get('objectType')?.type).toBe('text');
    expect(fields.get('args')?.type).toBe('json');
    expect(fields.get('runAt')?.type).toBe('datetime');
    expect(fields.get('runAt')?._meta?.required).toBe(true);
    expect(fields.get('priority')?.type).toBe('integer');
    expect(fields.get('priority')?._meta?.default).toBe(50);
    expect(fields.get('retryStrategy')?.type).toBe('json');
    expect(fields.get('workerHeartbeat')?.type).toBe('datetime');
  });

  it('keeps the retained job-event relationship app-side only', async () => {
    const fields = await ObjectRegistry.getAllFields('SmrtJobEvent');
    const schema = ObjectRegistry.getAllSchemasAsDefinitions()._smrt_job_events;

    expect(fields.get('jobId')?.type).toBe('foreignKey');
    expect(fields.get('jobId')?._meta?.constraint).toBe(false);
    expect(schema.columns.job_id.referenceKind).toBe('foreignKey');
    expect(schema.columns.job_id.foreignKey).toBeUndefined();
    expect(schema.foreignKeys).toEqual([]);
    expect(schema.dependencies).not.toContain('_smrt_jobs');
    expect(schema.indexes.some((index) => index.columns[0] === 'job_id')).toBe(
      true,
    );
  });

  it('persists core job fields to the _smrt_jobs row', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    const collection = await SmrtJobCollection.create({ db });
    const runAt = new Date('2026-03-29T21:54:43.000Z');

    const job = await collection.create({
      tenantId: 'tenant-row',
      queue: 'agents',
      objectType: 'JobTenantProbe',
      objectId: 'probe-1',
      method: 'captureTenantId',
      args: { hello: 'world' },
      runAt,
      priority: 75,
      maxAttempts: 5,
      timeout: 60000,
    });

    const persisted = await db.query(
      `SELECT queue, object_type, object_id, method, status, tenant_id, run_at, args
         FROM _smrt_jobs
        WHERE id = ?`,
      job.id,
    );

    expect(persisted.rows.length).toBe(1);

    const row = persisted.rows[0] as {
      queue: string;
      object_type: string;
      object_id: string | null;
      method: string;
      status: string;
      tenant_id: string | null;
      run_at: string | null;
      args: string | Record<string, unknown> | null;
    };

    const persistedArgs =
      typeof row.args === 'string' ? JSON.parse(row.args) : row.args;

    expect(row.queue).toBe('agents');
    expect(row.object_type).toBe('JobTenantProbe');
    expect(row.object_id).toBe('probe-1');
    expect(row.method).toBe('captureTenantId');
    expect(row.status).toBe('pending');
    expect(row.tenant_id).toBe('tenant-row');
    expect(row.run_at).toContain('2026-03-29');
    expect(persistedArgs).toEqual({ hello: 'world' });
  });

  it('persists implicit global jobs with NULL tenant_id outside tenant context', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    const collection = await SmrtJobCollection.create({ db });

    const job = await collection.create({
      objectType: 'JobTenantProbe',
      method: 'captureTenantId',
      args: {},
    });

    const persisted = await db.query(
      `SELECT tenant_id
         FROM _smrt_jobs
        WHERE id = ?`,
      job.id,
    );

    expect(persisted.rows.length).toBe(1);
    expect(
      (persisted.rows[0] as { tenant_id: string | null }).tenant_id,
    ).toBeNull();
  });

  it('captures tenantId when jobs are created inside a tenant context', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    const collection = await SmrtJobCollection.create({ db });

    let savedJobId = '';

    await withTenant({ tenantId: 'tenant-create' }, async () => {
      const job = await collection.create({
        objectType: 'JobTenantProbe',
        method: 'captureTenantId',
        args: {},
      });
      savedJobId = job.id ?? '';
      expect(job.tenantId).toBe('tenant-create');
    });

    const savedJob = await collection.get({ id: savedJobId });
    expect(savedJob?.tenantId).toBe('tenant-create');
  });

  it('preserves explicit null tenantId for global jobs inside a tenant context', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    const collection = await SmrtJobCollection.create({ db });

    const job = await withTenant({ tenantId: 'tenant-create' }, async () =>
      collection.create({
        tenantId: null,
        objectType: 'JobTenantProbe',
        method: 'captureTenantId',
        args: {},
      }),
    );

    expect(job.tenantId).toBeNull();

    const savedJob = await collection.get({ id: job.id ?? '' });
    expect(savedJob?.tenantId).toBeNull();
  });

  it('restores tenant context while TaskRunner executes a job', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    const collection = await SmrtJobCollection.create({ db });
    const job = await collection.create({
      tenantId: 'tenant-runner',
      objectType: 'JobTenantProbe',
      method: 'captureTenantId',
      args: {},
    });
    await job.save();

    const runner = createTaskRunner({ concurrency: 1, pollInterval: 10 });
    await runner.initialize(db);

    const completion = new Promise<{ result?: unknown }>((resolve, reject) => {
      runner.once('job:completed', (_completedJob, result) =>
        resolve(result as { result?: unknown }),
      );
      runner.once('job:failed', (_failedJob, error) => reject(error));
      runner.once('runner:error', reject);
    });

    await runner.start();

    try {
      const { result } = await completion;
      expect(result).toBe('tenant-runner');
    } finally {
      await runner.stop();
    }
  });

  it('copies tenantId from schedules onto created jobs', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    const canonicalAgentType =
      ObjectRegistry.getClass('JobTenantProbe')?.qualifiedName ||
      'JobTenantProbe';

    await db.query(`
      CREATE TABLE _smrt_agent_schedules (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        agent_type TEXT NOT NULL,
        agent_id TEXT,
        agent_config TEXT,
        cron TEXT NOT NULL,
        method TEXT,
        method_args TEXT,
        timeout INTEGER,
        enabled BOOLEAN NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'active',
        next_run TIMESTAMP,
        running_count INTEGER NOT NULL DEFAULT 0,
        max_concurrent INTEGER NOT NULL DEFAULT 1
      )
    `);

    await db.query(
      `INSERT INTO _smrt_agent_schedules (
        id, tenant_id, agent_type, agent_id, agent_config, cron, method,
        method_args, timeout, enabled, status, next_run, running_count, max_concurrent
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      'schedule-1',
      'tenant-schedule',
      'JobTenantProbe',
      null,
      '{}',
      '* * * * *',
      'captureTenantId',
      '{}',
      60000,
      1,
      'active',
      new Date(Date.now() - 60_000).toISOString(),
      0,
      1,
    );

    const runner = createScheduleRunner({ pollInterval: 60_000 });
    await runner.initialize(db);
    await (runner as unknown as { poll(): Promise<void> }).poll();

    const collection = await SmrtJobCollection.create({ db });
    const jobs = await collection.list({});
    const schedules = await db.query(
      `SELECT agent_type FROM _smrt_agent_schedules WHERE id = ?`,
      'schedule-1',
    );

    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.tenantId).toBe('tenant-schedule');
    expect(jobs[0]?.objectType).toBe(canonicalAgentType);
    expect((schedules.rows[0] as { agent_type: string }).agent_type).toBe(
      canonicalAgentType,
    );
  });

  it('recovers stale running jobs during task polling', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    const collection = await SmrtJobCollection.create({ db });

    const job = await collection.create({
      tenantId: 'tenant-stale-job',
      objectType: 'JobTenantProbe',
      method: 'captureTenantId',
      args: {},
    });
    job.status = 'running';
    job.workerId = 'runner-old';
    job.startedAt = new Date('2026-04-02T08:30:00.000Z');
    job.workerHeartbeat = new Date('2026-04-02T08:30:00.000Z');
    await job.save();

    const runner = createTaskRunner({
      concurrency: 1,
      pollInterval: 10,
      heartbeatInterval: 1,
      staleJobThresholdMs: 1,
    });
    await runner.initialize(db);
    await (runner as unknown as { poll(): Promise<void> }).poll();

    const recovered = await collection.get({ id: job.id ?? '' });
    expect(recovered?.status).toBe('failed');
    expect(recovered?.workerId).toBeNull();
    expect(recovered?.workerHeartbeat).toBeNull();
    expect(recovered?.lastError).toContain('owning worker is no longer alive');
  });

  it('recovers legacy running jobs with no worker id', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    const collection = await SmrtJobCollection.create({ db });
    const events = await SmrtJobEventCollection.create({ db });
    const job = await collection.create({
      tenantId: 'tenant-ownerless-job',
      objectType: 'JobTenantProbe',
      method: 'captureTenantId',
      args: {},
    });
    await db.query(
      `UPDATE _smrt_jobs
          SET status = 'running', worker_id = NULL
        WHERE id = ?`,
      job.id,
    );

    const runner = createTaskRunner({ concurrency: 1, leaseTickMs: 1 });
    await runner.initialize(db);
    await (
      runner as unknown as { recoverStaleJobs(): Promise<void> }
    ).recoverStaleJobs();

    expect((await collection.get({ id: job.id ?? '' }))?.status).toBe('failed');
    expect(
      (
        await events.listTerminalOutcomes({
          tenantId: 'tenant-ownerless-job',
        })
      ).outcomes,
    ).toMatchObject([{ status: 'failed', failureKind: 'stale-recovery' }]);
  });

  it('lets TaskRunner recover stale jobs before reconciling schedule slots', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    const collection = await SmrtJobCollection.create({ db });

    await db.query(`
      CREATE TABLE _smrt_agent_schedules (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        agent_type TEXT NOT NULL,
        agent_id TEXT,
        agent_config TEXT,
        cron TEXT NOT NULL,
        method TEXT,
        method_args TEXT,
        timeout INTEGER,
        enabled BOOLEAN NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'active',
        next_run TIMESTAMP,
        last_run TIMESTAMP,
        last_status TEXT,
        last_error TEXT,
        run_count INTEGER NOT NULL DEFAULT 0,
        success_count INTEGER NOT NULL DEFAULT 0,
        failure_count INTEGER NOT NULL DEFAULT 0,
        running_count INTEGER NOT NULL DEFAULT 0,
        max_concurrent INTEGER NOT NULL DEFAULT 1
      )
    `);

    await db.query(
      `INSERT INTO _smrt_agent_schedules (
        id, tenant_id, agent_type, agent_id, agent_config, cron, method,
        method_args, timeout, enabled, status, next_run, last_run,
        last_status, last_error, run_count, success_count, failure_count,
        running_count, max_concurrent
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      'schedule-stale',
      'tenant-schedule',
      'JobTenantProbe',
      null,
      '{}',
      '* * * * *',
      'captureTenantId',
      '{}',
      60000,
      1,
      'active',
      new Date(Date.now() - 60_000).toISOString(),
      null,
      'success',
      null,
      3,
      2,
      0,
      1,
      1,
    );

    const job = await collection.create({
      tenantId: 'tenant-schedule',
      objectType: 'JobTenantProbe',
      method: 'captureTenantId',
      args: { _scheduleId: 'schedule-stale' },
    });
    job.status = 'running';
    job.workerId = 'runner-old';
    job.startedAt = new Date('2026-04-02T08:30:00.000Z');
    job.workerHeartbeat = new Date('2026-04-02T08:30:00.000Z');
    await job.save();

    const runner = createScheduleRunner({
      pollInterval: 60_000,
      taskHeartbeatInterval: 1,
      staleJobThresholdMs: 1,
    });
    await runner.initialize(db);
    // ScheduleRunner never overrides worker retry/recovery ownership.
    const taskRunner = createTaskRunner();
    await taskRunner.initialize(db);
    await (
      taskRunner as unknown as { recoverStaleJobs(): Promise<void> }
    ).recoverStaleJobs();
    await (
      runner as unknown as {
        recoverStaleScheduleState(): Promise<void>;
      }
    ).recoverStaleScheduleState();

    const recoveredJob = await collection.get({ id: job.id ?? '' });
    const schedules = await db.query(
      `SELECT running_count, last_status, last_error, failure_count
         FROM _smrt_agent_schedules
        WHERE id = ?`,
      'schedule-stale',
    );

    expect(recoveredJob?.status).toBe('failed');
    expect(recoveredJob?.workerId).toBeNull();
    expect(recoveredJob?.workerHeartbeat).toBeNull();
    expect(
      (
        schedules.rows[0] as {
          running_count: number;
          last_status: string | null;
          last_error: string | null;
          failure_count: number;
        }
      ).running_count,
    ).toBe(0);
    expect(
      (schedules.rows[0] as { last_status: string | null }).last_status,
    ).toBe('success');
    expect(
      (schedules.rows[0] as { last_error: string | null }).last_error,
    ).toBeNull();
    expect((schedules.rows[0] as { failure_count: number }).failure_count).toBe(
      0,
    );
  });

  it('does not recover a job whose owning worker holds a fresh lease', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    const collection = await SmrtJobCollection.create({ db });
    const workers = await SmrtWorkerCollection.create({ db });

    // A live worker keeps a fresh lease in _smrt_workers.
    await workers.registerWorker({
      workerKey: 'runner-live',
      leaseTtlMs: 60_000,
    });

    const job = await collection.create({
      tenantId: 'tenant-healthy-job',
      objectType: 'JobTenantProbe',
      method: 'captureTenantId',
      args: {},
    });
    job.status = 'running';
    job.workerId = 'runner-live';
    job.startedAt = new Date();
    job.workerHeartbeat = new Date();
    await job.save();

    const runner = createTaskRunner({
      concurrency: 1,
      pollInterval: 10,
    });
    await runner.initialize(db);
    await (runner as unknown as { poll(): Promise<void> }).poll();

    const recovered = await collection.get({ id: job.id ?? '' });
    expect(recovered?.status).toBe('running');
    expect(recovered?.workerId).toBe('runner-live');
  });

  it('reconciles schedule slot drift without recording a stale-job failure', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });

    await db.query(`
      CREATE TABLE _smrt_agent_schedules (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        agent_type TEXT NOT NULL,
        agent_id TEXT,
        agent_config TEXT,
        cron TEXT NOT NULL,
        method TEXT,
        method_args TEXT,
        timeout INTEGER,
        enabled BOOLEAN NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'active',
        next_run TIMESTAMP,
        last_run TIMESTAMP,
        last_status TEXT,
        last_error TEXT,
        run_count INTEGER NOT NULL DEFAULT 0,
        success_count INTEGER NOT NULL DEFAULT 0,
        failure_count INTEGER NOT NULL DEFAULT 0,
        running_count INTEGER NOT NULL DEFAULT 0,
        max_concurrent INTEGER NOT NULL DEFAULT 1
      )
    `);

    await db.query(
      `INSERT INTO _smrt_agent_schedules (
        id, tenant_id, agent_type, agent_id, agent_config, cron, method,
        method_args, timeout, enabled, status, next_run, last_run,
        last_status, last_error, run_count, success_count, failure_count,
        running_count, max_concurrent
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      'schedule-drift',
      'tenant-schedule',
      'JobTenantProbe',
      null,
      '{}',
      '* * * * *',
      'captureTenantId',
      '{}',
      60000,
      1,
      'active',
      new Date(Date.now() - 60_000).toISOString(),
      null,
      'success',
      null,
      5,
      4,
      1,
      1,
      1,
    );

    const runner = createScheduleRunner({
      pollInterval: 60_000,
      taskHeartbeatInterval: 60_000,
      staleJobThresholdMs: 1,
    });
    await runner.initialize(db);
    await (
      runner as unknown as {
        recoverStaleScheduleState(): Promise<void>;
      }
    ).recoverStaleScheduleState();

    const schedules = await db.query(
      `SELECT running_count, last_status, last_error, run_count, failure_count
         FROM _smrt_agent_schedules
        WHERE id = ?`,
      'schedule-drift',
    );

    expect((schedules.rows[0] as { running_count: number }).running_count).toBe(
      0,
    );
    expect(
      (schedules.rows[0] as { last_status: string | null }).last_status,
    ).toBe('success');
    expect(
      (schedules.rows[0] as { last_error: string | null }).last_error,
    ).toBe(null);
    expect((schedules.rows[0] as { run_count: number }).run_count).toBe(5);
    expect((schedules.rows[0] as { failure_count: number }).failure_count).toBe(
      1,
    );
  });

  it('does not free scheduled jobs whose owning worker holds a fresh lease', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    const collection = await SmrtJobCollection.create({ db });
    const workers = await SmrtWorkerCollection.create({ db });
    await workers.registerWorker({
      workerKey: 'runner-live',
      leaseTtlMs: 60_000,
    });

    await db.query(`
      CREATE TABLE _smrt_agent_schedules (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        agent_type TEXT NOT NULL,
        agent_id TEXT,
        agent_config TEXT,
        cron TEXT NOT NULL,
        method TEXT,
        method_args TEXT,
        timeout INTEGER,
        enabled BOOLEAN NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'active',
        next_run TIMESTAMP,
        last_run TIMESTAMP,
        last_status TEXT,
        last_error TEXT,
        run_count INTEGER NOT NULL DEFAULT 0,
        success_count INTEGER NOT NULL DEFAULT 0,
        failure_count INTEGER NOT NULL DEFAULT 0,
        running_count INTEGER NOT NULL DEFAULT 0,
        max_concurrent INTEGER NOT NULL DEFAULT 1
      )
    `);

    await db.query(
      `INSERT INTO _smrt_agent_schedules (
        id, tenant_id, agent_type, agent_id, agent_config, cron, method,
        method_args, timeout, enabled, status, next_run, last_run,
        last_status, last_error, run_count, success_count, failure_count,
        running_count, max_concurrent
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      'schedule-healthy',
      'tenant-schedule',
      'JobTenantProbe',
      null,
      '{}',
      '* * * * *',
      'captureTenantId',
      '{}',
      60000,
      1,
      'active',
      new Date(Date.now() - 60_000).toISOString(),
      null,
      'success',
      null,
      3,
      2,
      1,
      1,
      1,
    );

    const job = await collection.create({
      tenantId: 'tenant-schedule',
      objectType: 'JobTenantProbe',
      method: 'captureTenantId',
      args: { _scheduleId: 'schedule-healthy' },
    });
    job.status = 'running';
    job.workerId = 'runner-live';
    job.startedAt = new Date();
    job.workerHeartbeat = new Date();
    await job.save();

    const runner = createScheduleRunner({
      pollInterval: 60_000,
      taskHeartbeatInterval: 60_000,
      staleJobThresholdMs: 1,
    });
    await runner.initialize(db);
    await (
      runner as unknown as {
        recoverStaleScheduleState(): Promise<void>;
      }
    ).recoverStaleScheduleState();

    const recoveredJob = await collection.get({ id: job.id ?? '' });
    const schedules = await db.query(
      `SELECT running_count, last_status, failure_count
         FROM _smrt_agent_schedules
        WHERE id = ?`,
      'schedule-healthy',
    );

    expect(recoveredJob?.status).toBe('running');
    expect((schedules.rows[0] as { running_count: number }).running_count).toBe(
      1,
    );
    expect(
      (schedules.rows[0] as { last_status: string | null }).last_status,
    ).toBe('success');
    expect((schedules.rows[0] as { failure_count: number }).failure_count).toBe(
      1,
    );
  });

  it('uses canonical object types for background jobs created from object instances', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    const canonicalObjectType =
      ObjectRegistry.getClass('JobTenantProbe')?.qualifiedName ||
      'JobTenantProbe';
    const BackgroundProbe = withBackgroundJobs(JobTenantProbe);
    const probe = new BackgroundProbe({ db });

    await probe.initialize();

    const handle = await probe.bg('captureTenantId');
    const job = await handle.getJob();

    expect(job.objectType).toBe(canonicalObjectType);
  });

  it('upgrades legacy jobs tables even when system tables are already current', async () => {
    const db = await getDatabase({ type: 'sqlite', url: ':memory:' });

    await db.query(`DROP TABLE IF EXISTS _smrt_jobs`);
    await db.query(`DROP TABLE IF EXISTS _smrt_migrations`);

    await db.query(`
      CREATE TABLE _smrt_jobs (
        id TEXT PRIMARY KEY,
        queue TEXT NOT NULL DEFAULT 'default',
        object_type TEXT NOT NULL,
        object_id TEXT,
        method TEXT NOT NULL,
        args TEXT,
        run_at TIMESTAMP NOT NULL,
        priority INTEGER NOT NULL DEFAULT 50,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        timeout INTEGER NOT NULL DEFAULT 300000,
        timeout_behavior TEXT NOT NULL DEFAULT 'fail',
        started_at TIMESTAMP,
        completed_at TIMESTAMP,
        last_error TEXT,
        result_pointer TEXT,
        retry_strategy TEXT,
        worker_id TEXT,
        worker_heartbeat TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await db.query(`
      CREATE TABLE _smrt_migrations (
        id TEXT PRIMARY KEY,
        version TEXT NOT NULL UNIQUE,
        description TEXT,
        applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await db.query(`
      INSERT INTO _smrt_migrations (id, version, description)
      VALUES ('migration-1', '${SMRT_SCHEMA_VERSION}', 'current system schema')
    `);

    await SmrtJobCollection.create({ db });

    const columns = await db.query(`PRAGMA table_info(_smrt_jobs)`);
    // DatabaseInterface rows are untyped; SQLite's name columns are strings.
    const columnNames = columns.rows.map((row) => row.name as string);
    expect(columnNames).toContain('tenant_id');

    const indexes = await db.query(`
      SELECT name FROM sqlite_master
      WHERE type = 'index'
        AND name = 'idx_smrt_jobs_tenant_id'
    `);
    const indexNames = indexes.rows.map((row) => row.name as string);
    expect(indexNames).toContain('idx_smrt_jobs_tenant_id');
  });
});
