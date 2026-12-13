import {
  assertTenantReadAllowed,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const UTC_TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/;
const SNAPSHOT = /^\d+:\d+:(?:\d+(?:,\d+)*)?$/;
const HALF_XID_RANGE = 2_147_483_648n;
const MAX_XID8 = 0xffff_ffff_ffff_ffffn;
const MAX_SNAPSHOT_LENGTH = 16_384;
const MAX_PAGE_SIZE = 100;
const DIRECT_PARTICIPANT_TYPES = ['bug', 'feature', 'task'] as const;

/** Project and immutable selection for one committed participant submission feed. */
export interface ParticipantSubmissionScope {
  /** The explicit tenant owning the development request. */
  tenantId: string;
  /** The project identity used by the canonical participant writer. */
  projectId: string;
  /** Optional nonempty subset of current direct participant request types. */
  types?: readonly (typeof DIRECT_PARTICIPANT_TYPES)[number][];
}

/** The last emitted history row in one partially drained snapshot. */
export interface ParticipantSubmissionPosition {
  /** The frozen active PostgreSQL snapshot. */
  snap: string;
  /** Canonical UTC microseconds, preserving the SQL sort key. */
  t: string;
  /** Immutable history UUID at that sort key. */
  id: string;
}

/** Trusted server state. Encrypt, authenticate and bind scope before external transport. */
export interface ParticipantSubmissionCheckpoint {
  /** Last fully drained PostgreSQL snapshot. */
  completed: string;
  /** Canonical UTC time recorded when the completed checkpoint was created. */
  time: string;
  /** Position within an active snapshot when it has further history to drain. */
  position?: ParticipantSubmissionPosition;
}

/** Immutable, refs-only metadata identifying one committed direct participant submission. */
export interface CommittedParticipantSubmission {
  /** History UUID, stable across idempotent submissions and consumer retries. */
  id: string;
  /** Tenant that owns the request and the history. */
  tenantId: string;
  /** Project owning the request at observation. */
  projectId: string;
  /** The canonical development request UUID. */
  requestId: string;
  /** Initial history timestamp in canonical UTC microseconds. */
  occurredAt: string;
}

/** A bounded page with checkpoints after each row and at the end of the page. */
export interface CommittedParticipantSubmissionPage {
  /** Ordered observations and their individual acknowledgement checkpoints. */
  rows: (CommittedParticipantSubmission & {
    checkpoint: ParticipantSubmissionCheckpoint;
  })[];
  /** The checkpoint after consuming this entire page. */
  checkpoint: ParticipantSubmissionCheckpoint;
  /** Whether the frozen active snapshot still has rows to read. */
  hasMore: boolean;
}

/** The supplied checkpoint could not safely resume against the current database snapshots. */
export class InvalidParticipantSubmissionCheckpointError extends Error {
  /** Create an error without revealing snapshot or request contents. */
  constructor() {
    super('Invalid or unrecoverable participant submission checkpoint.');
    this.name = 'InvalidParticipantSubmissionCheckpointError';
  }
}

type SubmissionDatabase = Pick<DatabaseInterface, 'query' | 'engine'>;

interface Snapshot {
  literal: string;
  xmin: bigint;
  xmax: bigint;
  xip: Set<bigint>;
}

function parseSnapshot(value: unknown): Snapshot {
  if (
    typeof value !== 'string' ||
    value.length > MAX_SNAPSHOT_LENGTH ||
    !SNAPSHOT.test(value)
  ) {
    throw new InvalidParticipantSubmissionCheckpointError();
  }
  const [xminText, xmaxText, xipText] = value.split(':');
  const xmin = BigInt(xminText);
  const xmax = BigInt(xmaxText);
  if (xmin < 1n || xmin > xmax || xmax > MAX_XID8) {
    throw new InvalidParticipantSubmissionCheckpointError();
  }
  const xip = new Set<bigint>();
  let preceding = xmin - 1n;
  for (const text of xipText ? xipText.split(',') : []) {
    const xid = BigInt(text);
    if (xid <= preceding || xid >= xmax) {
      throw new InvalidParticipantSubmissionCheckpointError();
    }
    xip.add(xid);
    preceding = xid;
  }
  return { literal: value, xmin, xmax, xip };
}

/** An already-visible top-level XID cannot become invisible in a later snapshot. */
function assertSnapshotPrecedes(earlier: Snapshot, later: Snapshot): void {
  if (
    earlier.xmax > later.xmax ||
    later.xmax - earlier.xmin >= HALF_XID_RANGE
  ) {
    throw new InvalidParticipantSubmissionCheckpointError();
  }
  for (const xid of later.xip) {
    if (xid < earlier.xmax && !earlier.xip.has(xid)) {
      throw new InvalidParticipantSubmissionCheckpointError();
    }
  }
}

function canonicalTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !UTC_TIMESTAMP.test(value)) return false;
  const date = new Date(value);
  return (
    Number.isFinite(date.valueOf()) &&
    date.toISOString() === `${value.slice(0, 23)}Z`
  );
}

function validateScope(scope: ParticipantSubmissionScope) {
  if (
    typeof scope.tenantId !== 'string' ||
    !UUID.test(scope.tenantId) ||
    typeof scope.projectId !== 'string' ||
    !scope.projectId.trim() ||
    scope.projectId.length > 200
  ) {
    throw new TypeError(
      'Specify an explicit participant submission tenant and project.',
    );
  }
  const types = scope.types ?? DIRECT_PARTICIPANT_TYPES;
  if (
    !Array.isArray(types) ||
    types.length === 0 ||
    types.length > DIRECT_PARTICIPANT_TYPES.length ||
    types.some((type) => !DIRECT_PARTICIPANT_TYPES.includes(type))
  ) {
    throw new TypeError(
      'Specify a valid participant submission type selection.',
    );
  }
  assertTenantReadAllowed(scope.tenantId, 'committed participant submissions');
  return [...new Set(types)];
}

const UTC_MICROSECOND_SQL = 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"';
// Recover the full xid8 relative to the frozen snapshot's xmax. PostgreSQL
// stores 32-bit xmin, so forward distance at most half an epoch maps to an
// in-flight or newly committed transaction beyond the supplied snapshot.
const XID_DISTANCE = `MOD(MOD(snap_ctx.xmax, 4294967296) - CAST(CAST(h.xmin AS TEXT) AS BIGINT) + 4294967296, 4294967296)`;
const HISTORY_XID8 = `(CASE
  WHEN h.xmin IN ('1'::xid, '2'::xid) THEN CAST(CAST(h.xmin AS TEXT) AS xid8)
  WHEN ${XID_DISTANCE} >= 2147483648
    THEN CAST(CAST(snap_ctx.xmax + (4294967296 - ${XID_DISTANCE}) AS TEXT) AS xid8)
  ELSE CAST(CAST(GREATEST(3, snap_ctx.xmax - ${XID_DISTANCE}) AS TEXT) AS xid8)
END)`;

async function readHead(db: SubmissionDatabase): Promise<{
  snapshot: Snapshot;
  checkpoint: ParticipantSubmissionCheckpoint;
}> {
  if (db.engine !== 'postgres' && db.engine !== 'pglite') {
    throw new Error(
      'Committed participant submissions require PostgreSQL snapshots.',
    );
  }
  const { rows } = await db.query(
    `SELECT CAST(pg_current_snapshot() AS TEXT) AS snapshot,
            pg_current_xact_id_if_assigned() IS NOT NULL AS has_assigned_xid,
            to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', '${UTC_MICROSECOND_SQL}') AS observed_at`,
  );
  const row = rows[0];
  if (!canonicalTimestamp(row?.observed_at)) {
    throw new Error('Participant submission snapshot is unavailable.');
  }
  // PostgreSQL can see its own uncommitted rows and omits its own XID from
  // the snapshot's in-progress list. A snapshot from that executor is unsafe.
  if (row.has_assigned_xid !== false) {
    throw new Error(
      'Committed participant submissions require a read-only executor without an assigned transaction ID.',
    );
  }
  let snapshot: Snapshot;
  try {
    snapshot = parseSnapshot(row.snapshot);
    assertSnapshotPrecedes(snapshot, snapshot);
  } catch {
    throw new Error('Participant submission snapshot is unavailable.');
  }
  return {
    snapshot,
    checkpoint: { completed: snapshot.literal, time: row.observed_at },
  };
}

/**
 * Capture an opt-in future-only checkpoint; this queries no participant history.
 * Establish and authorize the exact scope before calling. Keep it fixed during resume.
 *
 * @param db - PostgreSQL or in-process PGlite read-only executor without an assigned transaction ID.
 * @param scope - Tenant, project, and optional type selection.
 * @returns The currently visible commit boundary with no replayed history.
 */
export async function captureCommittedParticipantSubmissionHead(
  db: SubmissionDatabase,
  scope: ParticipantSubmissionScope,
): Promise<ParticipantSubmissionCheckpoint> {
  validateScope(scope);
  return withTenant({ tenantId: scope.tenantId }, async () => {
    const head = await readHead(db);
    return head.checkpoint;
  });
}

/**
 * Drain commits after the completed snapshot using a pinned active window.
 * Keep the previous checkpoint on failure. Encrypt and authenticate any
 * externally transported checkpoint and bind its exact tenant, project and types.
 *
 * @param db - PostgreSQL or in-process PGlite read-only executor without an assigned transaction ID.
 * @param input - Authorized fixed scope, trusted checkpoint, and page limit (1–100).
 * @returns Refs-only metadata, checkpoints, and whether the active window has more rows.
 */
export async function readCommittedParticipantSubmissions(
  db: SubmissionDatabase,
  input: {
    scope: ParticipantSubmissionScope;
    checkpoint: ParticipantSubmissionCheckpoint;
    limit: number;
  },
): Promise<CommittedParticipantSubmissionPage> {
  const { checkpoint, limit } = input;
  const scope = { ...input.scope };
  const types = validateScope(scope);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new RangeError('Invalid participant submission page limit.');
  }
  if (!checkpoint || !canonicalTimestamp(checkpoint.time)) {
    throw new InvalidParticipantSubmissionCheckpointError();
  }
  const completed = parseSnapshot(checkpoint.completed);
  const position = checkpoint.position;
  if (
    position !== undefined &&
    (!position || !UUID.test(position.id) || !canonicalTimestamp(position.t))
  ) {
    throw new InvalidParticipantSubmissionCheckpointError();
  }
  const pinned = position ? parseSnapshot(position.snap) : undefined;

  return withTenant({ tenantId: scope.tenantId }, async () => {
    const { snapshot, checkpoint: head } = await readHead(db);
    const active = pinned ?? snapshot;
    assertSnapshotPrecedes(completed, snapshot);
    if (pinned) {
      assertSnapshotPrecedes(completed, pinned);
      assertSnapshotPrecedes(pinned, snapshot);
    }
    if (!position && completed.literal === active.literal) {
      return { rows: [], checkpoint, hasMore: false };
    }

    const { rows } = await db.query(
      `SELECT h.id AS history_id, h.tenant_id, h.request_id, r.project_id,
              to_char(h.created_at AT TIME ZONE 'UTC', '${UTC_MICROSECOND_SQL}') AS occurred_at
         FROM development_request_histories h
         JOIN development_requests r ON r.id = h.request_id AND r.tenant_id = h.tenant_id
         CROSS JOIN (SELECT CAST(? AS NUMERIC) AS xmax, CAST(? AS pg_snapshot) AS active,
                            CAST(? AS pg_snapshot) AS completed) AS snap_ctx
        WHERE h.tenant_id = ? AND r.project_id = ?
          AND h.from_status = '' AND h.to_status = 'submitted' AND h.actor_type = 'participant'
          AND r.origin = 'participant' AND r.integration_id IS NULL
          AND r.type IN (${types.map(() => '?').join(', ')})
          AND pg_visible_in_snapshot(${HISTORY_XID8}, snap_ctx.active)
          AND NOT pg_visible_in_snapshot(${HISTORY_XID8}, snap_ctx.completed)
          ${position ? 'AND (h.created_at, h.id) > (CAST(? AS TIMESTAMPTZ), CAST(? AS UUID))' : ''}
        ORDER BY h.created_at, h.id
        LIMIT ?`,
      active.xmax.toString(),
      active.literal,
      completed.literal,
      scope.tenantId,
      scope.projectId,
      ...types,
      ...(position ? [position.t, position.id] : []),
      limit + 1,
    );

    const hasMore = rows.length > limit;
    const drained = {
      completed: active.literal,
      time: head.time,
    };
    const page = rows.slice(0, limit).map((row, index, entries) => {
      const id = row.history_id;
      const occurredAt = row.occurred_at;
      if (
        typeof id !== 'string' ||
        !UUID.test(id) ||
        typeof row.request_id !== 'string' ||
        !UUID.test(row.request_id) ||
        typeof row.tenant_id !== 'string' ||
        !UUID.test(row.tenant_id) ||
        row.project_id !== scope.projectId ||
        !canonicalTimestamp(occurredAt)
      ) {
        throw new Error('Participant submission history is unavailable.');
      }
      return {
        id,
        tenantId: row.tenant_id,
        projectId: row.project_id,
        requestId: row.request_id,
        occurredAt,
        checkpoint:
          index === entries.length - 1 && !hasMore
            ? drained
            : {
                ...checkpoint,
                position: { snap: active.literal, t: occurredAt, id },
              },
      };
    });
    return {
      rows: page,
      checkpoint: hasMore ? page[page.length - 1].checkpoint : drained,
      hasMore,
    };
  });
}
