import { createHash, randomUUID } from 'node:crypto';
import { field, SmrtObject, smrt } from '@happyvertical/smrt-core';
import {
  getTenantId,
  TenantScoped,
  tenantId,
} from '@happyvertical/smrt-tenancy';
import {
  type DatabaseInterface,
  isTransactionHandle,
} from '@happyvertical/sql';
import { resolveEngine } from './worker-liveness.js';

const TABLE = '_smrt_device_executions';
const SLOT_TABLE = '_smrt_device_schedule_slots';
const TARGET =
  'tenant_id = ? AND member_id = ? AND device_id = ? AND generation = ?';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_INT32 = 2_147_483_647;

export type DeviceExecutionStatus =
  | 'pending'
  | 'leased'
  | 'started'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'uncertain';

/** Server-verified identity at a single enrolled device generation. */
export interface DeviceExecutionTarget {
  tenantId: string;
  memberId: string;
  deviceId: string;
  generation: number;
}

/** The only execution input is an opaque application work record ID. */
export interface EnqueueDeviceExecutionInput {
  workId: string;
}

export interface DeviceExecutionLeaseRef {
  executionId: string;
  leaseToken: string;
}

export interface DeviceExecutionLease {
  ref: DeviceExecutionLeaseRef;
  workId: string;
  expiresAt: Date;
}

export interface DeviceExecutionAcknowledgement {
  status: 'completed' | 'failed';
  resultId?: string | null;
}

export interface DeviceExecutionState {
  status: DeviceExecutionStatus;
  workId: string;
  resultId: string | null;
}

/** Keep authorization, domain writes and lease transitions on one executor. */
export interface DeviceExecutionOptions {
  transaction?: DatabaseInterface;
}

/** One due occurrence from the host's locked, authorized schedule. */
export interface DeviceScheduleOccurrenceInput {
  scheduleId: string;
  occurrenceAt: string;
  workId: string;
}

/** Admission receipt. The execution ID is also the stable occurrence ID. */
export type DeviceScheduleOccurrenceAdmission =
  | {
      outcome: 'admitted' | 'replayed';
      executionId: string;
      skippedCount: number;
    }
  | { outcome: 'stale' | 'conflict' };

type OccurrenceRow = {
  execution_id: string;
  work_id: string;
  skipped_count: number | string | bigint;
};

/** Per-schedule and per-target serialization row. */
@smrt({
  tableName: '_smrt_device_schedule_slots',
  api: false,
  cli: false,
  mcp: false,
})
@TenantScoped({ mode: 'required' })
export class SmrtDeviceScheduleSlot extends SmrtObject {
  /** Tenant authorized to admit into the slot. */
  @tenantId()
  tenantId: string = '';

  /** Canonical digest of tenant, member, device, generation and schedule. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'identity',
    unique: true,
  })
  slotKey: string = '';

  /** Greatest admitted UTC instant. The fence survives execution retention. */
  @field({ type: 'text', nullable: true })
  newestAt: string | null = null;
}

/** Internal SMRT migration declaration for the dedicated remote execution queue. */
@smrt({
  tableName: '_smrt_device_executions',
  api: false,
  cli: false,
  mcp: false,
  indexes: [
    {
      name: '_smrt_device_executions_target_status_idx',
      columns: ['tenantId', 'memberId', 'deviceId', 'generation', 'status'],
    },
    {
      name: '_smrt_device_executions_occurrence_idx',
      columns: ['occurrenceSlotKey', 'occurrenceAt'],
      unique: true,
    },
  ],
})
@TenantScoped({ mode: 'required' })
export class SmrtDeviceExecution extends SmrtObject {
  /** Tenant captured by the server at admission. */
  @tenantId()
  tenantId: string = '';

  /** Active membership identity at admission. */
  @field({ type: 'text', required: true, requiredFor: 'identity' })
  memberId: string = '';

  /** Enrolled recipient device identity. */
  @field({ type: 'text', required: true, requiredFor: 'identity' })
  deviceId: string = '';

  /** Enrollment generation at admission. */
  @field({ type: 'integer', required: true, requiredFor: 'integrity' })
  generation: number = 0;

  /** Opaque application record for the approved execution. */
  @field({ type: 'text', required: true, requiredFor: 'identity' })
  workId: string = '';

  /** Dedicated remote execution lifecycle. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'workflow-state',
    default: 'pending',
  })
  status: DeviceExecutionStatus = 'pending';

  /** Fresh fencing token for a single claim. */
  @field({ type: 'text', nullable: true })
  leaseToken: string | null = null;

  /** Database-clock deadline for starting and reporting execution. */
  @field({ type: 'datetime', nullable: true })
  leaseExpiresAt: Date | null = null;

  /** Opaque application result record for a terminal acknowledgement. */
  @field({ type: 'text', nullable: true })
  resultId: string | null = null;

  /** Schedule slot identity, absent for ad hoc work. */
  @field({ type: 'text', nullable: true })
  occurrenceSlotKey: string | null = null;

  /** Canonical UTC ISO instant, also used for lexical occurrence ordering. */
  @field({ type: 'text', nullable: true })
  occurrenceAt: string | null = null;

  /** Unstarted admissions subsumed by this execution. */
  @field({ type: 'integer', nullable: true })
  skippedCount: number | null = null;
}

/**
 * SQLite/PostgreSQL store for device-addressed work approved by a trusted server.
 *
 * The caller authorizes each operation before invoking the store. If authority
 * may be changed concurrently, resolve and lock it in the same transaction that
 * is passed to the store, and invalidate the old generation in the revocation
 * transaction. Keep that lock order for admission, device calls and revocation.
 * Return a successful start to the executor only after its transaction commits.
 */
export class DeviceExecutionStore {
  private readonly postgres: boolean;
  private readonly now: string;

  constructor(private readonly db: DatabaseInterface) {
    const engine = db.engine ?? resolveEngine(db);
    if (
      engine !== 'postgres' &&
      engine !== 'sqlite' &&
      engine !== 'libsql' &&
      engine !== 'node-sqlite'
    ) {
      throw new Error('Device execution leases require SQLite or PostgreSQL');
    }
    this.postgres = engine === 'postgres';
    this.now = this.postgres
      ? 'clock_timestamp()'
      : "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
  }

  /** Admit a server-approved application work reference for an enrolled device. */
  async enqueue(
    target: DeviceExecutionTarget,
    input: EnqueueDeviceExecutionInput,
    { transaction = this.db }: DeviceExecutionOptions = {},
  ): Promise<string> {
    const scope = targetParams(target);
    assertRequest(input, ['workId']);
    assertUuid(input.workId, 'workId');
    return this.insertExecution(transaction, scope, input.workId);
  }

  /**
   * Admit one due occurrence on the host's locked schedule transaction.
   * A newer occurrence replaces only the latest unstarted execution.
   */
  async admitOccurrence(
    target: DeviceExecutionTarget,
    input: DeviceScheduleOccurrenceInput,
    { transaction }: Required<DeviceExecutionOptions>,
  ): Promise<DeviceScheduleOccurrenceAdmission> {
    assertOccurrenceTransaction(transaction);
    const scope = targetParams(target);
    assertRequest(input, ['scheduleId', 'occurrenceAt', 'workId']);
    const { scheduleId, occurrenceAt, workId } = input;
    const slotKey = occurrenceSlotKey(scope, scheduleId);
    assertOccurrenceAt(occurrenceAt);
    assertUuid(workId, 'workId');

    const newestAt = await this.lockOccurrenceSlot(
      transaction,
      scope[0],
      slotKey,
    );
    const exact = await this.findOccurrence(
      transaction,
      scope,
      slotKey,
      occurrenceAt,
    );
    if (exact) {
      return exact.work_id === workId
        ? {
            outcome: 'replayed',
            executionId: exact.execution_id,
            skippedCount: Number(exact.skipped_count),
          }
        : { outcome: 'conflict' };
    }
    if (newestAt && newestAt >= occurrenceAt) return { outcome: 'stale' };
    const latest = newestAt
      ? await this.findOccurrence(transaction, scope, slotKey, newestAt)
      : undefined;
    const skippedCount =
      latest &&
      (await this.cancelUnstarted(transaction, scope, latest.execution_id))
        ? Number(latest.skipped_count) + 1
        : 0;
    if (
      !Number.isSafeInteger(skippedCount) ||
      skippedCount < 0 ||
      skippedCount > MAX_INT32
    ) {
      throw new Error(
        'Device schedule skipped count exceeds the supported range',
      );
    }
    const executionId = await this.insertExecution(transaction, scope, workId, {
      slotKey,
      occurrenceAt,
      skippedCount,
    });
    await transaction.query(
      `UPDATE ${SLOT_TABLE} SET newest_at = ?, updated_at = ${this.now}
       WHERE slot_key = ? AND tenant_id = ?`,
      occurrenceAt,
      slotKey,
      scope[0],
    );
    return { outcome: 'admitted', executionId, skippedCount };
  }

  /**
   * Fence the latest unstarted execution in the same transaction that pauses
   * or cancels its authorized schedule. The host owns the admission policy.
   */
  async cancelPendingOccurrence(
    target: DeviceExecutionTarget,
    scheduleId: string,
    { transaction }: Required<DeviceExecutionOptions>,
  ): Promise<boolean> {
    assertOccurrenceTransaction(transaction);
    const scope = targetParams(target);
    const slotKey = occurrenceSlotKey(scope, scheduleId);
    const newestAt = await this.lockOccurrenceSlot(
      transaction,
      scope[0],
      slotKey,
    );
    const latest = newestAt
      ? await this.findOccurrence(transaction, scope, slotKey, newestAt)
      : undefined;
    return latest
      ? this.cancelUnstarted(transaction, scope, latest.execution_id)
      : false;
  }

  private async insertExecution(
    transaction: DatabaseInterface,
    scope: TargetParams,
    workId: string,
    occurrence?: {
      slotKey: string;
      occurrenceAt: string;
      skippedCount: number;
    },
  ): Promise<string> {
    const id = randomUUID();
    await transaction.query(
      `INSERT INTO ${TABLE}
        (id, slug, context, created_at, updated_at, tenant_id, member_id,
         device_id, generation, work_id, status, occurrence_slot_key, occurrence_at, skipped_count)
        VALUES (?, ?, '', ${this.now}, ${this.now}, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
      id,
      id,
      ...scope,
      workId,
      occurrence?.slotKey ?? null,
      occurrence?.occurrenceAt ?? null,
      occurrence?.skippedCount ?? null,
    );
    return id;
  }

  private async lockOccurrenceSlot(
    transaction: DatabaseInterface,
    tenantId: string,
    slotKey: string,
  ): Promise<string | null> {
    const id = randomUUID();
    await transaction.query(
      `INSERT INTO ${SLOT_TABLE}
        (id, slug, context, created_at, updated_at, tenant_id, slot_key)
        VALUES (?, ?, '', ${this.now}, ${this.now}, ?, ?)
        ON CONFLICT (slot_key) DO NOTHING`,
      id,
      id,
      tenantId,
      slotKey,
    );
    // The no-op write acquires the row lock in PostgreSQL and serializes
    // SQLite writers. Keep the lock through receipt lookup and admission.
    const locked = await transaction.query(
      `UPDATE ${SLOT_TABLE} SET updated_at = updated_at
       WHERE slot_key = ? AND tenant_id = ? RETURNING newest_at`,
      slotKey,
      tenantId,
    );
    if (locked.rows.length !== 1)
      throw new Error('Device schedule slot unavailable');
    return locked.rows[0].newest_at as string | null;
  }

  private async findOccurrence(
    transaction: DatabaseInterface,
    scope: TargetParams,
    slotKey: string,
    occurrenceAt: string,
  ): Promise<OccurrenceRow | undefined> {
    const { rows } = await transaction.query(
      `SELECT CAST(id AS VARCHAR) AS execution_id, work_id, skipped_count
       FROM ${TABLE} WHERE ${TARGET} AND occurrence_slot_key = ? AND occurrence_at = ?`,
      ...scope,
      slotKey,
      occurrenceAt,
    );
    return rows[0] as OccurrenceRow | undefined;
  }

  private async cancelUnstarted(
    transaction: DatabaseInterface,
    scope: TargetParams,
    executionId: string,
  ): Promise<boolean> {
    const result = await transaction.query(
      `UPDATE ${TABLE} SET ${this.cancelFields()}
       WHERE ${TARGET} AND id = ? AND status IN ('pending', 'leased')
       RETURNING id`,
      ...scope,
      executionId,
    );
    return result.rows.length === 1;
  }

  /** Lease one available record, including expired claims that never started. */
  async claim(
    target: DeviceExecutionTarget,
    leaseMs: number,
    { transaction = this.db }: DeviceExecutionOptions = {},
  ): Promise<DeviceExecutionLease | null> {
    const scope = targetParams(target);
    if (!Number.isInteger(leaseMs) || leaseMs < 1 || leaseMs > MAX_INT32) {
      throw new TypeError('leaseMs must be a positive 32-bit integer');
    }
    const leaseToken = randomUUID();
    const deadline = this.postgres
      ? "clock_timestamp() + CAST(? AS INTEGER) * INTERVAL '1 millisecond'"
      : "strftime('%Y-%m-%dT%H:%M:%fZ', 'now', (? / 1000.0) || ' seconds')";
    const claimable = `(status = 'pending' OR
      (status = 'leased' AND lease_expires_at <= ${this.now}))`;
    const candidate = `SELECT id AS claim_id FROM ${TABLE}
      WHERE ${TARGET} AND ${claimable}
      ORDER BY created_at, id LIMIT 1`;
    const set = `SET status = 'leased', lease_token = ?, lease_expires_at = ${deadline},
      updated_at = ${this.now}`;
    const returning = `RETURNING CAST(id AS VARCHAR) AS execution_id, work_id, lease_expires_at`;
    // TaskRunner's PG claim materializes the locked candidate to avoid
    // rescanning a limited SKIP LOCKED subquery once per UPDATE row (#3145).
    const result = this.postgres
      ? await transaction.query(
          `WITH candidate AS MATERIALIZED (${candidate} FOR UPDATE SKIP LOCKED)
           UPDATE ${TABLE} ${set} FROM candidate
           WHERE ${TABLE}.id = candidate.claim_id AND ${claimable} ${returning}`,
          ...scope,
          leaseToken,
          leaseMs,
        )
      : await transaction.query(
          `UPDATE ${TABLE} ${set} WHERE id IN (${candidate}) AND ${claimable} ${returning}`,
          leaseToken,
          leaseMs,
          ...scope,
        );
    const row = result.rows[0] as
      | {
          execution_id: string;
          work_id: string;
          lease_expires_at: string | Date;
        }
      | undefined;
    return row
      ? {
          ref: { executionId: row.execution_id, leaseToken },
          workId: row.work_id,
          expiresAt: new Date(row.lease_expires_at),
        }
      : null;
  }

  /** The single successful caller may dispatch execution after commit. */
  async start(
    target: DeviceExecutionTarget,
    lease: DeviceExecutionLeaseRef,
    { transaction = this.db }: DeviceExecutionOptions = {},
  ): Promise<boolean> {
    const params = leaseParams(target, lease);
    return this.transitionLiveLease(
      transaction,
      params,
      'leased',
      "status = 'started'",
      [],
    );
  }

  /**
   * Commit a result once. An identical acknowledgement may be retried after
   * the lease deadline. A first acknowledgement always requires a live lease.
   */
  async acknowledge(
    target: DeviceExecutionTarget,
    lease: DeviceExecutionLeaseRef,
    acknowledgement: DeviceExecutionAcknowledgement,
    { transaction = this.db }: DeviceExecutionOptions = {},
  ): Promise<'accepted' | 'replayed' | null> {
    const params = leaseParams(target, lease);
    assertRequest(acknowledgement, ['status', 'resultId']);
    const { status, resultId = null } = acknowledgement;
    if (status !== 'completed' && status !== 'failed') {
      throw new TypeError('Invalid device execution acknowledgement status');
    }
    if (resultId !== null) assertUuid(resultId, 'resultId');
    if (
      await this.transitionLiveLease(
        transaction,
        params,
        'started',
        'status = ?, result_id = ?',
        [status, resultId],
      )
    ) {
      return 'accepted';
    }
    // Terminal rows are immutable. Never refresh their deadline or rewrite
    // their result just to answer a retry.
    const result = await transaction.query(
      `SELECT id FROM ${TABLE} WHERE ${TARGET} AND id = ? AND lease_token = ?
         AND status = ? AND result_id IS NOT DISTINCT FROM ?`,
      ...params,
      status,
      resultId,
    );
    return result.rows.length === 1 ? 'replayed' : null;
  }

  /** Read one execution in the authorized scope without exposing its token. */
  async get(
    target: DeviceExecutionTarget,
    executionId: string,
    { transaction = this.db }: DeviceExecutionOptions = {},
  ): Promise<DeviceExecutionState | null> {
    const params = targetParams(target);
    assertUuid(executionId, 'executionId');
    const result = await transaction.query(
      `SELECT work_id, status, result_id FROM ${TABLE} WHERE ${TARGET} AND id = ?`,
      ...params,
      executionId,
    );
    const row = result.rows[0] as
      | {
          work_id: string;
          status: DeviceExecutionStatus;
          result_id: string | null;
        }
      | undefined;
    return row
      ? { workId: row.work_id, status: row.status, resultId: row.result_id }
      : null;
  }

  /** Cancel an execution. A durable start means completion is now uncertain. */
  async cancel(
    target: DeviceExecutionTarget,
    executionId: string,
    { transaction = this.db }: DeviceExecutionOptions = {},
  ): Promise<boolean> {
    const params = targetParams(target);
    assertUuid(executionId, 'executionId');
    const result = await transaction.query(
      `UPDATE ${TABLE} SET ${this.cancelFields()}
       WHERE ${TARGET} AND id = ? AND status IN ('pending', 'leased', 'started')
       RETURNING id`,
      ...params,
      executionId,
    );
    return result.rows.length === 1;
  }

  /** Invalidate all outstanding work for one revoked enrollment generation. */
  async invalidate(
    target: DeviceExecutionTarget,
    { transaction = this.db }: DeviceExecutionOptions = {},
  ): Promise<void> {
    await transaction.query(
      `UPDATE ${TABLE} SET ${this.cancelFields()}
       WHERE ${TARGET} AND status IN ('pending', 'leased', 'started')`,
      ...targetParams(target),
    );
  }

  /** Return expired unstarted work to pending and settle expired starts. */
  async expire(
    target: DeviceExecutionTarget,
    { transaction = this.db }: DeviceExecutionOptions = {},
  ): Promise<void> {
    await transaction.query(
      `UPDATE ${TABLE}
       SET status = CASE WHEN status = 'started' THEN 'uncertain' ELSE 'pending' END,
           lease_token = NULL, lease_expires_at = NULL, updated_at = ${this.now}
       WHERE ${TARGET} AND status IN ('leased', 'started') AND lease_expires_at <= ${this.now}`,
      ...targetParams(target),
    );
  }

  private cancelFields(): string {
    return `status = CASE WHEN status = 'started' THEN 'uncertain' ELSE 'cancelled' END,
            lease_token = NULL, lease_expires_at = NULL, updated_at = ${this.now}`;
  }

  private async transitionLiveLease(
    executor: DatabaseInterface,
    params: (string | number)[],
    expectedStatus: 'leased' | 'started',
    fields: string,
    values: (string | null)[],
  ): Promise<boolean> {
    const predicate = `${TARGET} AND id = ? AND lease_token = ? AND status = ?`;
    const set = `SET ${fields}, updated_at = ${this.now}`;
    // Lock first on PostgreSQL so that expiry is checked after a contender
    // releases the row, even when it held a lock without updating the row.
    const result = this.postgres
      ? await executor.query(
          `WITH locked AS MATERIALIZED (
             SELECT id, lease_expires_at FROM ${TABLE} WHERE ${predicate} FOR UPDATE
           ), live AS MATERIALIZED (
             SELECT id AS live_id FROM locked WHERE lease_expires_at > ${this.now}
           )
           UPDATE ${TABLE} ${set} FROM live WHERE ${TABLE}.id = live.live_id RETURNING id`,
          ...params,
          expectedStatus,
          ...values,
        )
      : await executor.query(
          `UPDATE ${TABLE} ${set}
           WHERE ${predicate} AND lease_expires_at > ${this.now} RETURNING id`,
          ...values,
          ...params,
          expectedStatus,
        );
    return result.rows.length === 1;
  }
}

type TargetParams = [string, string, string, number];

function targetParams(target: DeviceExecutionTarget): TargetParams {
  const { tenantId, memberId, deviceId, generation } = target;
  assertUuid(tenantId, 'tenantId');
  assertUuid(memberId, 'memberId');
  assertUuid(deviceId, 'deviceId');
  if (
    !Number.isInteger(generation) ||
    generation < 1 ||
    generation > MAX_INT32
  ) {
    throw new TypeError('generation must be a positive 32-bit integer');
  }
  const ambientTenant = getTenantId();
  if (ambientTenant && ambientTenant !== tenantId) {
    throw new Error('Device execution target must match the active tenant');
  }
  return [tenantId, memberId, deviceId, generation];
}

function occurrenceSlotKey(scope: TargetParams, scheduleId: string): string {
  assertUuid(scheduleId, 'scheduleId');
  return createHash('sha256')
    .update(JSON.stringify([...scope, scheduleId]))
    .digest('hex');
}

function assertOccurrenceAt(value: string): void {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  ) {
    throw new TypeError(
      'occurrenceAt must be an ISO UTC instant with milliseconds',
    );
  }
  const instant = new Date(value);
  if (!Number.isFinite(instant.valueOf()) || instant.toISOString() !== value) {
    throw new TypeError(
      'occurrenceAt must be an ISO UTC instant with milliseconds',
    );
  }
}

function assertOccurrenceTransaction(transaction: DatabaseInterface): void {
  if (!transaction || !isTransactionHandle(transaction)) {
    throw new TypeError(
      'Device schedule occurrences require a caller-owned transaction',
    );
  }
}

function leaseParams(
  target: DeviceExecutionTarget,
  lease: DeviceExecutionLeaseRef,
): [string, string, string, number, string, string] {
  const scope = targetParams(target);
  assertRequest(lease, ['executionId', 'leaseToken']);
  assertUuid(lease.executionId, 'executionId');
  assertUuid(lease.leaseToken, 'leaseToken');
  return [...scope, lease.executionId, lease.leaseToken];
}

function assertUuid(value: string, name: string): void {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new TypeError(`${name} must be a canonical UUID`);
  }
}

function assertRequest(input: object, fields: readonly string[]): void {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !fields.includes(key))
  ) {
    throw new TypeError('Invalid device execution input');
  }
}
