/**
 * Relay metadata in the service database: accounts (sequence high-water mark
 * and quota counters), registered device keys, consumed request nonces,
 * snapshot rows, and per-chunk rows. Content is never stored here, only
 * sizes, dates, sequences, and ciphertext SHA-256 digests.
 *
 * Every state change that guards a security property is one conditional
 * statement, so it holds on SQLite and PostgreSQL without an explicit
 * transaction: quota reservation (`used + n <= max`), sequence advance
 * (`high_water <= sequence`), publish (`status = 'pending'`), and nonce
 * consumption (primary-key insert). Counter updates that follow a delete can
 * be lost on a crash; they only ever over-count, which denies rather than
 * grants, and {@link VaultRelayStore.reconcileUsage} repairs them.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/sql';
import { toSafeInteger } from './encoding.js';

export const VAULT_RELAY_TABLES = [
  'vault_relay_accounts',
  'vault_relay_devices',
  'vault_relay_nonces',
  'vault_relay_snapshots',
  'vault_relay_chunks',
  'vault_relay_supersessions',
  'vault_relay_lapses',
  'vault_relay_audit',
] as const;

const SCHEMA_V1 = [
  `CREATE TABLE IF NOT EXISTS vault_relay_accounts (
    account_id TEXT PRIMARY KEY,
    high_water_sequence BIGINT NOT NULL DEFAULT 0,
    used_bytes BIGINT NOT NULL DEFAULT 0,
    used_snapshots BIGINT NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS vault_relay_devices (
    account_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    public_key TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
    registered_at BIGINT NOT NULL,
    revoked_at BIGINT,
    PRIMARY KEY (account_id, device_id)
  )`,
  `CREATE TABLE IF NOT EXISTS vault_relay_nonces (
    account_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    nonce TEXT NOT NULL,
    expires_at BIGINT NOT NULL,
    PRIMARY KEY (account_id, device_id, nonce)
  )`,
  `CREATE INDEX IF NOT EXISTS vault_relay_nonces_expiry
    ON vault_relay_nonces (expires_at)`,
  `CREATE TABLE IF NOT EXISTS vault_relay_snapshots (
    account_id TEXT NOT NULL,
    sequence BIGINT NOT NULL CHECK (sequence > 0),
    upload_id TEXT NOT NULL UNIQUE,
    device_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'committed')),
    byte_size BIGINT NOT NULL CHECK (byte_size > 0),
    chunk_size BIGINT NOT NULL CHECK (chunk_size > 0),
    chunk_count INTEGER NOT NULL CHECK (chunk_count > 0),
    sha256 TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    committed_at BIGINT,
    PRIMARY KEY (account_id, sequence)
  )`,
  `CREATE INDEX IF NOT EXISTS vault_relay_snapshots_pending
    ON vault_relay_snapshots (status, created_at)`,
  `CREATE TABLE IF NOT EXISTS vault_relay_chunks (
    upload_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
    byte_size BIGINT NOT NULL CHECK (byte_size > 0),
    sha256 TEXT NOT NULL,
    object_id TEXT NOT NULL,
    PRIMARY KEY (upload_id, chunk_index)
  )`,
  `CREATE TABLE IF NOT EXISTS vault_relay_supersessions (
    account_id TEXT PRIMARY KEY,
    superseded_by TEXT NOT NULL,
    superseded_at BIGINT NOT NULL
  )`,
  // Lapse bookkeeping (#4819). New tables rather than a new column on
  // vault_relay_accounts, so the migration is a plain CREATE IF NOT EXISTS on
  // SQLite and PostgreSQL and needs no ALTER on a live table.
  `CREATE TABLE IF NOT EXISTS vault_relay_lapses (
    account_id TEXT PRIMARY KEY,
    lapsed_at BIGINT NOT NULL,
    swept_at BIGINT
  )`,
  `CREATE INDEX IF NOT EXISTS vault_relay_lapses_due
    ON vault_relay_lapses (swept_at, lapsed_at)`,
  // Append-only operator audit trail. Code only ever INSERTs into it.
  `CREATE TABLE IF NOT EXISTS vault_relay_audit (
    audit_id TEXT PRIMARY KEY,
    occurred_at BIGINT NOT NULL,
    action TEXT NOT NULL,
    operator TEXT NOT NULL,
    account_handle TEXT NOT NULL,
    snapshots BIGINT NOT NULL DEFAULT 0,
    bytes BIGINT NOT NULL DEFAULT 0,
    detail TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS vault_relay_audit_at
    ON vault_relay_audit (occurred_at)`,
];

/**
 * Create the relay tables. Idempotent (`IF NOT EXISTS`); run it from the
 * deployment's migration step, never from request handling. Works on SQLite
 * and PostgreSQL.
 */
export async function migrateVaultRelayV1(
  db: DatabaseInterface,
): Promise<void> {
  for (const statement of SCHEMA_V1) {
    await db.query(statement);
  }
}

export type DeviceStatus = 'active' | 'revoked';

export interface DeviceRecord {
  accountId: string;
  deviceId: string;
  /** Raw Ed25519 public key, base64url. */
  publicKey: string;
  status: DeviceStatus;
  registeredAt: number;
  revokedAt: number | null;
}

export type SnapshotStatus = 'pending' | 'committed';

export interface SnapshotRecord {
  accountId: string;
  sequence: number;
  uploadId: string;
  deviceId: string;
  status: SnapshotStatus;
  byteSize: number;
  /** Size of every chunk but the last, which holds the remainder. */
  chunkSize: number;
  chunkCount: number;
  sha256: string;
  createdAt: number;
  committedAt: number | null;
}

export interface ChunkRecord {
  index: number;
  byteSize: number;
  sha256: string;
  /** Random id of the stored object attempt this row points at. */
  objectId: string;
}

export interface AccountUsage {
  accountId: string;
  highWaterSequence: number;
  usedBytes: number;
  usedSnapshots: number;
}

export type RegisterDeviceResult = 'registered' | 'unchanged' | 'conflict';

/** An account the account layer replaced with a new one (#4817). */
export interface SupersessionRecord {
  accountId: string;
  supersededBy: string;
  supersededAt: number;
}

/**
 * When the relay first observed an account's `backup.vault` entitlement as
 * lapsed (#4819); `sweptAt` is set once the operator sweep deleted its data.
 */
export interface LapseRecord {
  accountId: string;
  lapsedAt: number;
  sweptAt: number | null;
}

/** One append-only operator audit record. */
export interface AuditEntry {
  id: string;
  at: number;
  action: string;
  operator: string;
  /** Hashed account handle, never the account id. */
  accountHandle: string;
  snapshots: number;
  bytes: number;
  detail: string | null;
}

type Row = Record<string, unknown>;

function lapseFromRow(row: Row): LapseRecord {
  return {
    accountId: String(row.account_id),
    lapsedAt: toSafeInteger(row.lapsed_at, 'lapsed_at'),
    sweptAt:
      row.swept_at === null || row.swept_at === undefined
        ? null
        : toSafeInteger(row.swept_at, 'swept_at'),
  };
}

function deviceFromRow(row: Row): DeviceRecord {
  return {
    accountId: String(row.account_id),
    deviceId: String(row.device_id),
    publicKey: String(row.public_key),
    status: row.status === 'active' ? 'active' : 'revoked',
    registeredAt: toSafeInteger(row.registered_at, 'registered_at'),
    revokedAt:
      row.revoked_at === null || row.revoked_at === undefined
        ? null
        : toSafeInteger(row.revoked_at, 'revoked_at'),
  };
}

function snapshotFromRow(row: Row): SnapshotRecord {
  return {
    accountId: String(row.account_id),
    sequence: toSafeInteger(row.sequence, 'sequence'),
    uploadId: String(row.upload_id),
    deviceId: String(row.device_id),
    status: row.status === 'committed' ? 'committed' : 'pending',
    byteSize: toSafeInteger(row.byte_size, 'byte_size'),
    chunkSize: toSafeInteger(row.chunk_size, 'chunk_size'),
    chunkCount: toSafeInteger(row.chunk_count, 'chunk_count'),
    sha256: String(row.sha256),
    createdAt: toSafeInteger(row.created_at, 'created_at'),
    committedAt:
      row.committed_at === null || row.committed_at === undefined
        ? null
        : toSafeInteger(row.committed_at, 'committed_at'),
  };
}

function chunkFromRow(row: Row): ChunkRecord {
  return {
    index: toSafeInteger(row.chunk_index, 'chunk_index'),
    byteSize: toSafeInteger(row.byte_size, 'byte_size'),
    sha256: String(row.sha256),
    objectId: String(row.object_id),
  };
}

const SNAPSHOT_COLUMNS =
  'account_id, sequence, upload_id, device_id, status, byte_size, chunk_size, chunk_count, sha256, created_at, committed_at';

/**
 * A fence row `f` whose snapshot row is gone while chunk rows remain. Chunk
 * rows carry no account id, so the fence row is what names their account.
 */
const LEFTOVER_UPLOAD = `NOT EXISTS (SELECT 1 FROM vault_relay_snapshots AS s
                           WHERE s.upload_id = f.upload_id)
          AND EXISTS (SELECT 1 FROM vault_relay_chunks AS c
                       WHERE c.upload_id = f.upload_id)`;

/** Result of {@link VaultRelayStore.supersede}. */
export type SupersedeResult =
  | 'superseded'
  | 'unchanged'
  | 'already_superseded'
  | 'account_is_target'
  | 'target_not_ready'
  | 'target_superseded';

/** Who changed a supersession, and the hashed handles to audit it under. */
export interface SupersessionAudit {
  operator: string;
  accountHandle: string;
  /** Handle of the replacement; only needed when setting. */
  targetHandle?: (targetAccountId: string) => string;
}

/** Typed access to the relay tables. */
export class VaultRelayStore {
  readonly db: DatabaseInterface;

  constructor(db: DatabaseInterface) {
    this.db = db;
  }

  /** Names of relay tables that do not exist (empty when migrated). */
  async missingTables(): Promise<string[]> {
    const missing: string[] = [];
    for (const table of VAULT_RELAY_TABLES) {
      if (!(await this.db.tableExists(table))) missing.push(table);
    }
    return missing;
  }

  async ensureAccount(accountId: string, now: number): Promise<void> {
    await this.db.query(
      `INSERT INTO vault_relay_accounts
         (account_id, high_water_sequence, used_bytes, used_snapshots, created_at)
       VALUES (?, 0, 0, 0, ?)
       ON CONFLICT (account_id) DO NOTHING`,
      accountId,
      now,
    );
  }

  async getUsage(accountId: string): Promise<AccountUsage | null> {
    const found = await this.db.query(
      `SELECT account_id, high_water_sequence, used_bytes, used_snapshots
         FROM vault_relay_accounts WHERE account_id = ?`,
      accountId,
    );
    const row = found.rows[0];
    if (!row) return null;
    return {
      accountId: String(row.account_id),
      highWaterSequence: toSafeInteger(
        row.high_water_sequence,
        'high_water_sequence',
      ),
      usedBytes: toSafeInteger(row.used_bytes, 'used_bytes'),
      usedSnapshots: toSafeInteger(row.used_snapshots, 'used_snapshots'),
    };
  }

  // Devices -------------------------------------------------------------

  async registerDevice(
    accountId: string,
    deviceId: string,
    publicKey: string,
    now: number,
  ): Promise<RegisterDeviceResult> {
    const inserted = await this.db.query(
      `INSERT INTO vault_relay_devices
         (account_id, device_id, public_key, status, registered_at, revoked_at)
       VALUES (?, ?, ?, 'active', ?, NULL)
       ON CONFLICT (account_id, device_id) DO NOTHING
       RETURNING device_id`,
      accountId,
      deviceId,
      publicKey,
      now,
    );
    if (inserted.rows.length === 1) return 'registered';
    const existing = await this.getDevice(accountId, deviceId);
    // A device id is never reused: a revoked id, or the same id with a
    // different key, is a conflict, not a silent re-activation.
    return existing?.status === 'active' && existing.publicKey === publicKey
      ? 'unchanged'
      : 'conflict';
  }

  async revokeDevice(
    accountId: string,
    deviceId: string,
    now: number,
  ): Promise<boolean> {
    const updated = await this.db.query(
      `UPDATE vault_relay_devices SET status = 'revoked', revoked_at = ?
        WHERE account_id = ? AND device_id = ? AND status = 'active'
        RETURNING device_id`,
      now,
      accountId,
      deviceId,
    );
    return updated.rows.length === 1;
  }

  async getDevice(
    accountId: string,
    deviceId: string,
  ): Promise<DeviceRecord | null> {
    const found = await this.db.query(
      `SELECT account_id, device_id, public_key, status, registered_at, revoked_at
         FROM vault_relay_devices WHERE account_id = ? AND device_id = ?`,
      accountId,
      deviceId,
    );
    return found.rows[0] ? deviceFromRow(found.rows[0]) : null;
  }

  async listDevices(accountId: string): Promise<DeviceRecord[]> {
    const found = await this.db.query(
      `SELECT account_id, device_id, public_key, status, registered_at, revoked_at
         FROM vault_relay_devices WHERE account_id = ? ORDER BY registered_at, device_id`,
      accountId,
    );
    return found.rows.map(deviceFromRow);
  }

  // Supersession -----------------------------------------------------------

  async getSupersession(accountId: string): Promise<SupersessionRecord | null> {
    const found = await this.db.query(
      `SELECT account_id, superseded_by, superseded_at
         FROM vault_relay_supersessions WHERE account_id = ?`,
      accountId,
    );
    const row = found.rows[0];
    return row
      ? {
          accountId: String(row.account_id),
          supersededBy: String(row.superseded_by),
          supersededAt: toSafeInteger(row.superseded_at, 'superseded_at'),
        }
      : null;
  }

  /** True when some account was replaced by `accountId`. */
  async isSupersessionTarget(accountId: string): Promise<boolean> {
    const found = await this.db.query(
      `SELECT account_id FROM vault_relay_supersessions
        WHERE superseded_by = ? LIMIT 1`,
      accountId,
    );
    return found.rows.length > 0;
  }

  async countActiveDevices(accountId: string): Promise<number> {
    const found = await this.db.query(
      `SELECT COUNT(*) AS active FROM vault_relay_devices
        WHERE account_id = ? AND status = 'active'`,
      accountId,
    );
    return toSafeInteger(found.rows[0]?.active ?? 0, 'active');
  }

  /**
   * Record that `accountId` is replaced by `supersededBy`, and audit it, in
   * one transaction. There are no chains or loops: the check and the insert
   * run while both account rows are locked (in id order, so two opposite
   * calls cannot deadlock), so a concurrent call sees the other's record.
   * An existing record is never overwritten.
   */
  async supersede(
    accountId: string,
    supersededBy: string,
    now: number,
    audit: SupersessionAudit,
  ): Promise<SupersedeResult> {
    return this.transaction(async (tx) => {
      const store = new VaultRelayStore(tx);
      await store.lockAccounts([accountId, supersededBy]);
      const existing = await store.getSupersession(accountId);
      if (existing) {
        return existing.supersededBy === supersededBy
          ? 'unchanged'
          : 'already_superseded';
      }
      if (await store.isSupersessionTarget(accountId)) {
        return 'account_is_target';
      }
      if ((await store.countActiveDevices(supersededBy)) < 1) {
        return 'target_not_ready';
      }
      if (await store.getSupersession(supersededBy)) return 'target_superseded';
      await tx.query(
        `INSERT INTO vault_relay_supersessions
           (account_id, superseded_by, superseded_at)
         VALUES (?, ?, ?)`,
        accountId,
        supersededBy,
        now,
      );
      await store.appendSupersessionAudit('supersession_set', now, audit, {
        supersededAt: now,
        supersededBy: audit.targetHandle?.(supersededBy),
      });
      return 'superseded';
    });
  }

  /**
   * Remove a supersession and audit it in the same transaction. The audit
   * record keeps the original `superseded_at`.
   */
  async clearSupersession(
    accountId: string,
    now: number,
    audit: SupersessionAudit,
  ): Promise<boolean> {
    return this.transaction(async (tx) => {
      const store = new VaultRelayStore(tx);
      await store.lockAccounts([accountId]);
      const removed = await tx.query(
        `DELETE FROM vault_relay_supersessions WHERE account_id = ?
          RETURNING superseded_by, superseded_at`,
        accountId,
      );
      const row = removed.rows[0];
      if (!row) return false;
      await store.appendSupersessionAudit('supersession_cleared', now, audit, {
        supersededAt: toSafeInteger(row.superseded_at, 'superseded_at'),
        supersededBy: audit.targetHandle?.(String(row.superseded_by)),
      });
      return true;
    });
  }

  private transaction<T>(
    work: (tx: DatabaseInterface) => Promise<T>,
  ): Promise<T> {
    if (!this.db.transaction) {
      throw new Error('vault relay: the database has no transaction support');
    }
    return this.db.transaction(work);
  }

  /** Row-lock the accounts that exist, in id order, until the transaction ends. */
  private async lockAccounts(accountIds: string[]): Promise<void> {
    for (const accountId of [...accountIds].sort()) {
      await this.db.query(
        `UPDATE vault_relay_accounts SET created_at = created_at
          WHERE account_id = ?`,
        accountId,
      );
    }
  }

  private async appendSupersessionAudit(
    action: string,
    at: number,
    audit: SupersessionAudit,
    detail: { supersededAt: number; supersededBy: string | undefined },
  ): Promise<void> {
    await this.appendAudit({
      id: randomUUID(),
      at,
      action,
      operator: audit.operator,
      accountHandle: audit.accountHandle,
      snapshots: 0,
      bytes: 0,
      detail: JSON.stringify(detail),
    });
  }

  // Lapse and audit (#4819) -------------------------------------------------

  async getLapse(accountId: string): Promise<LapseRecord | null> {
    const found = await this.db.query(
      `SELECT account_id, lapsed_at, swept_at
         FROM vault_relay_lapses WHERE account_id = ?`,
      accountId,
    );
    return found.rows[0] ? lapseFromRow(found.rows[0]) : null;
  }

  /**
   * Record the first observation of a lapse. One conditional insert: a lapse
   * already recorded keeps its original time, so the window never slides.
   */
  async recordLapse(accountId: string, now: number): Promise<LapseRecord> {
    await this.db.query(
      `INSERT INTO vault_relay_lapses (account_id, lapsed_at, swept_at)
       VALUES (?, ?, NULL)
       ON CONFLICT (account_id) DO NOTHING`,
      accountId,
      now,
    );
    return (
      (await this.getLapse(accountId)) ?? {
        accountId,
        lapsedAt: now,
        sweptAt: null,
      }
    );
  }

  /** Forget a lapse (the entitlement is active again); `true` if one existed. */
  async clearLapse(accountId: string): Promise<boolean> {
    const removed = await this.db.query(
      `DELETE FROM vault_relay_lapses WHERE account_id = ?
        RETURNING account_id`,
      accountId,
    );
    return removed.rows.length === 1;
  }

  /**
   * Mark a lapse swept, once; `false` when it was swept or cleared, or while
   * a snapshot or an object still to be deleted remains.
   */
  async markLapseSwept(accountId: string, now: number): Promise<boolean> {
    const updated = await this.db.query(
      `UPDATE vault_relay_lapses SET swept_at = ?
        WHERE account_id = ? AND swept_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM vault_relay_snapshots AS s
                           WHERE s.account_id = vault_relay_lapses.account_id)
          AND NOT EXISTS (SELECT 1 FROM vault_relay_upload_fences AS f
                           WHERE f.account_id = vault_relay_lapses.account_id
                             AND ${LEFTOVER_UPLOAD})
        RETURNING account_id`,
      now,
      accountId,
    );
    return updated.rows.length === 1;
  }

  /**
   * Remove every snapshot of a lapsed account, in one transaction that holds
   * only while `lapse` still stands: it locks the lapse row first, so a
   * `clearLapse` either comes before (`null`, nothing removed) or waits until
   * the removal is complete. The chunk rows stay, with a fence row that names
   * their account, until the store has deleted their objects, so no object is
   * ever left without a record: see {@link listLeftoverUploads}.
   */
  async removeLapsedSnapshots(
    lapse: Pick<LapseRecord, 'accountId' | 'lapsedAt'>,
  ): Promise<SnapshotRecord[] | null> {
    return this.transaction(async (tx) => {
      const store = new VaultRelayStore(tx);
      const standing = await tx.query(
        `UPDATE vault_relay_lapses SET lapsed_at = lapsed_at
          WHERE account_id = ? AND lapsed_at = ? AND swept_at IS NULL
          RETURNING account_id`,
        lapse.accountId,
        lapse.lapsedAt,
      );
      if (standing.rows.length !== 1) return null;
      const deleted = await tx.query(
        `DELETE FROM vault_relay_snapshots
          WHERE account_id = ?
            AND EXISTS (SELECT 1 FROM vault_relay_lapses
                         WHERE account_id = ? AND lapsed_at = ?
                           AND swept_at IS NULL)
          RETURNING ${SNAPSHOT_COLUMNS}`,
        lapse.accountId,
        lapse.accountId,
        lapse.lapsedAt,
      );
      const removed = deleted.rows.map(snapshotFromRow);
      // On SQLite the lock does not hold back a request on this connection,
      // so the delete carries the condition too.
      if (removed.length === 0) {
        const now = await store.getLapse(lapse.accountId);
        if (now?.lapsedAt !== lapse.lapsedAt) return null;
      }
      for (const record of removed) {
        await store.release(record.accountId, record.byteSize);
        // Commit drops the fence row, so a published upload has none.
        await tx.query(
          `INSERT INTO vault_relay_upload_fences (upload_id, account_id, fencing_token)
           VALUES (?, ?, 0)
           ON CONFLICT (upload_id) DO NOTHING`,
          record.uploadId,
          record.accountId,
        );
      }
      return removed;
    });
  }

  /** Accounts with objects an earlier lapse sweep could not delete. */
  async listAccountsWithLeftoverUploads(limit: number): Promise<string[]> {
    const found = await this.db.query(
      `SELECT f.account_id FROM vault_relay_upload_fences AS f
        WHERE ${LEFTOVER_UPLOAD}
        GROUP BY f.account_id ORDER BY f.account_id LIMIT ?`,
      limit,
    );
    return found.rows.map((row) => String(row.account_id));
  }

  /**
   * Uploads of the account whose snapshot row is gone while chunk rows remain:
   * each chunk row is an object that still has to be deleted.
   */
  async listLeftoverUploads(accountId: string): Promise<string[]> {
    const found = await this.db.query(
      `SELECT f.upload_id FROM vault_relay_upload_fences AS f
        WHERE f.account_id = ? AND ${LEFTOVER_UPLOAD}
        ORDER BY f.upload_id`,
      accountId,
    );
    return found.rows.map((row) => String(row.upload_id));
  }

  /**
   * Unswept lapses recorded at or before `cutoff`, oldest first. An account
   * whose objects are still being deleted is not listed: its snapshots are
   * gone, and it must not hold up the accounts after it.
   */
  async listDueLapses(cutoff: number, limit: number): Promise<LapseRecord[]> {
    const found = await this.db.query(
      `SELECT account_id, lapsed_at, swept_at FROM vault_relay_lapses
        WHERE swept_at IS NULL AND lapsed_at <= ?
          AND NOT EXISTS (SELECT 1 FROM vault_relay_upload_fences AS f
                           WHERE f.account_id = vault_relay_lapses.account_id
                             AND ${LEFTOVER_UPLOAD})
        ORDER BY lapsed_at, account_id LIMIT ?`,
      cutoff,
      limit,
    );
    return found.rows.map(lapseFromRow);
  }

  /** True when the account holds at least one committed snapshot. */
  async hasCommitted(accountId: string): Promise<boolean> {
    const found = await this.db.query(
      `SELECT 1 AS present FROM vault_relay_snapshots
        WHERE account_id = ? AND status = 'committed' LIMIT 1`,
      accountId,
    );
    return found.rows.length > 0;
  }

  /**
   * Accounts above `afterAccountId` (ordered) that hold a committed snapshot
   * and have no lapse record. For hosts that record lapses themselves; the
   * sweep uses {@link listAccountsToCheck}.
   */
  async listUnrecordedAccounts(
    afterAccountId: string,
    limit: number,
  ): Promise<string[]> {
    const found = await this.db.query(
      `SELECT s.account_id FROM vault_relay_snapshots AS s
        WHERE s.status = 'committed' AND s.account_id > ?
          AND NOT EXISTS (
            SELECT 1 FROM vault_relay_lapses AS l
             WHERE l.account_id = s.account_id)
        GROUP BY s.account_id
        ORDER BY s.account_id LIMIT ?`,
      afterAccountId,
      limit,
    );
    return found.rows.map((row) => String(row.account_id));
  }

  /**
   * Accounts above `afterAccountId` (ordered) that hold a committed snapshot
   * and whose entitlement the sweep should look at: those with no lapse
   * record (`lapsed: false`), and those with an unswept one recorded after
   * `cutoff` (`lapsed: true`), which may have been renewed since.
   */
  async listAccountsToCheck(
    afterAccountId: string,
    cutoff: number,
    limit: number,
  ): Promise<Array<{ accountId: string; lapsed: boolean }>> {
    const found = await this.db.query(
      `SELECT s.account_id, MAX(l.lapsed_at) AS lapsed_at
         FROM vault_relay_snapshots AS s
         LEFT JOIN vault_relay_lapses AS l ON l.account_id = s.account_id
        WHERE s.status = 'committed' AND s.account_id > ?
          AND (l.account_id IS NULL
               OR (l.swept_at IS NULL AND l.lapsed_at > ?))
        GROUP BY s.account_id
        ORDER BY s.account_id LIMIT ?`,
      afterAccountId,
      cutoff,
      limit,
    );
    return found.rows.map((row) => ({
      accountId: String(row.account_id),
      lapsed: row.lapsed_at !== null && row.lapsed_at !== undefined,
    }));
  }

  /** Append an audit record. The audit table is never updated or deleted. */
  async appendAudit(entry: AuditEntry): Promise<void> {
    await this.db.query(
      `INSERT INTO vault_relay_audit
         (audit_id, occurred_at, action, operator, account_handle, snapshots, bytes, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.id,
      entry.at,
      entry.action,
      entry.operator,
      entry.accountHandle,
      entry.snapshots,
      entry.bytes,
      entry.detail,
    );
  }

  /** Newest audit records first. */
  async listAudit(limit: number): Promise<AuditEntry[]> {
    const found = await this.db.query(
      `SELECT audit_id, occurred_at, action, operator, account_handle, snapshots, bytes, detail
         FROM vault_relay_audit ORDER BY occurred_at DESC, audit_id LIMIT ?`,
      limit,
    );
    return found.rows.map((row) => ({
      id: String(row.audit_id),
      at: toSafeInteger(row.occurred_at, 'occurred_at'),
      action: String(row.action),
      operator: String(row.operator),
      accountHandle: String(row.account_handle),
      snapshots: toSafeInteger(row.snapshots, 'snapshots'),
      bytes: toSafeInteger(row.bytes, 'bytes'),
      detail:
        row.detail === null || row.detail === undefined
          ? null
          : String(row.detail),
    }));
  }

  // Nonces --------------------------------------------------------------

  /** Record a nonce; `false` when it was already used (a replay). */
  async consumeNonce(
    accountId: string,
    deviceId: string,
    nonce: string,
    expiresAt: number,
  ): Promise<boolean> {
    const inserted = await this.db.query(
      `INSERT INTO vault_relay_nonces (account_id, device_id, nonce, expires_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (account_id, device_id, nonce) DO NOTHING
       RETURNING nonce`,
      accountId,
      deviceId,
      nonce,
      expiresAt,
    );
    return inserted.rows.length === 1;
  }

  async pruneNonces(now: number): Promise<void> {
    await this.db.query(
      'DELETE FROM vault_relay_nonces WHERE expires_at < ?',
      now,
    );
  }

  // Quota counters ---------------------------------------------------------

  /**
   * Reserve bytes and one snapshot slot; `false` when it would exceed quota.
   * The byte bound credits the committed snapshots retention will prune once
   * this upload is published: those outside the newest `keepLast - 1` and
   * committed before `committedBefore`. So a snapshot larger than half the
   * quota fits when the old one is due to go, without removing anything
   * first, and an account can briefly hold up to twice `maxBytes`. One
   * statement, so concurrent reservations cannot claim the credit twice.
   */
  async reserve(
    accountId: string,
    bytes: number,
    maxBytes: number,
    maxSnapshots: number,
    prunable: { keepLast: number; committedBefore: number },
  ): Promise<boolean> {
    const updated = await this.db.query(
      `UPDATE vault_relay_accounts
          SET used_bytes = used_bytes + ?, used_snapshots = used_snapshots + 1
        WHERE account_id = ?
          AND used_bytes + ? - (
                SELECT COALESCE(SUM(byte_size), 0) FROM vault_relay_snapshots
                 WHERE account_id = ? AND status = 'committed'
                   AND COALESCE(committed_at, created_at) < ?
                   AND sequence NOT IN (
                         SELECT sequence FROM vault_relay_snapshots
                          WHERE account_id = ? AND status = 'committed'
                          ORDER BY sequence DESC LIMIT ?)
              ) <= ?
          AND used_snapshots + 1 <= ?
        RETURNING account_id`,
      bytes,
      accountId,
      bytes,
      accountId,
      prunable.committedBefore,
      accountId,
      prunable.keepLast - 1,
      maxBytes,
      maxSnapshots,
    );
    return updated.rows.length === 1;
  }

  async release(accountId: string, bytes: number): Promise<void> {
    await this.db.query(
      `UPDATE vault_relay_accounts
          SET used_bytes = CASE WHEN used_bytes >= ? THEN used_bytes - ? ELSE 0 END,
              used_snapshots = CASE WHEN used_snapshots >= 1 THEN used_snapshots - 1 ELSE 0 END
        WHERE account_id = ?`,
      bytes,
      bytes,
      accountId,
    );
  }

  /** Recompute the quota counters from the snapshot rows, in one statement. */
  async reconcileUsage(accountId: string): Promise<void> {
    await this.db.query(
      `UPDATE vault_relay_accounts SET
         used_bytes = (SELECT COALESCE(SUM(byte_size), 0)
                         FROM vault_relay_snapshots WHERE account_id = ?),
         used_snapshots = (SELECT COUNT(*)
                             FROM vault_relay_snapshots WHERE account_id = ?)
        WHERE account_id = ?`,
      accountId,
      accountId,
      accountId,
    );
  }

  // Snapshots --------------------------------------------------------------

  /**
   * Insert a pending snapshot. `false` when the sequence already exists or is
   * at or below the account's high-water mark (it was published before, even
   * if since deleted).
   */
  async createPending(record: {
    accountId: string;
    sequence: number;
    uploadId: string;
    deviceId: string;
    byteSize: number;
    chunkSize: number;
    chunkCount: number;
    sha256: string;
    createdAt: number;
  }): Promise<boolean> {
    const inserted = await this.db.query(
      `INSERT INTO vault_relay_snapshots
         (${SNAPSHOT_COLUMNS})
       SELECT ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, NULL
        WHERE NOT EXISTS (
          SELECT 1 FROM vault_relay_accounts
           WHERE account_id = ? AND high_water_sequence >= ?)
       ON CONFLICT DO NOTHING
       RETURNING upload_id`,
      record.accountId,
      record.sequence,
      record.uploadId,
      record.deviceId,
      record.byteSize,
      record.chunkSize,
      record.chunkCount,
      record.sha256,
      record.createdAt,
      record.accountId,
      record.sequence,
    );
    return inserted.rows.length === 1;
  }

  async getByUpload(
    accountId: string,
    uploadId: string,
  ): Promise<SnapshotRecord | null> {
    const found = await this.db.query(
      `SELECT ${SNAPSHOT_COLUMNS} FROM vault_relay_snapshots
        WHERE account_id = ? AND upload_id = ?`,
      accountId,
      uploadId,
    );
    return found.rows[0] ? snapshotFromRow(found.rows[0]) : null;
  }

  async getCommitted(
    accountId: string,
    sequence: number,
  ): Promise<SnapshotRecord | null> {
    const found = await this.db.query(
      `SELECT ${SNAPSHOT_COLUMNS} FROM vault_relay_snapshots
        WHERE account_id = ? AND sequence = ? AND status = 'committed'`,
      accountId,
      sequence,
    );
    return found.rows[0] ? snapshotFromRow(found.rows[0]) : null;
  }

  async latestCommitted(accountId: string): Promise<SnapshotRecord | null> {
    const found = await this.db.query(
      `SELECT ${SNAPSHOT_COLUMNS} FROM vault_relay_snapshots
        WHERE account_id = ? AND status = 'committed'
        ORDER BY sequence DESC LIMIT 1`,
      accountId,
    );
    return found.rows[0] ? snapshotFromRow(found.rows[0]) : null;
  }

  /** Every snapshot of the account, newest sequence first. */
  async listSnapshots(
    accountId: string,
    status?: SnapshotStatus,
  ): Promise<SnapshotRecord[]> {
    const found = status
      ? await this.db.query(
          `SELECT ${SNAPSHOT_COLUMNS} FROM vault_relay_snapshots
            WHERE account_id = ? AND status = ? ORDER BY sequence DESC`,
          accountId,
          status,
        )
      : await this.db.query(
          `SELECT ${SNAPSHOT_COLUMNS} FROM vault_relay_snapshots
            WHERE account_id = ? ORDER BY sequence DESC`,
          accountId,
        );
    return found.rows.map(snapshotFromRow);
  }

  /** Pending uploads created before `cutoff`, across accounts. */
  async stalePending(cutoff: number, limit: number): Promise<SnapshotRecord[]> {
    const found = await this.db.query(
      `SELECT ${SNAPSHOT_COLUMNS} FROM vault_relay_snapshots
        WHERE status = 'pending' AND created_at < ?
        ORDER BY created_at LIMIT ?`,
      cutoff,
      limit,
    );
    return found.rows.map(snapshotFromRow);
  }

  /**
   * Raise the account's sequence high-water mark to `sequence`. Fails when a
   * higher sequence is already published, so a stale upload can never become
   * latest and an old sequence can never be republished, and when `sequence`
   * is more than `maxJump` above the mark, so one commit can never push the
   * mark out of reach of every later upload.
   */
  async advanceHighWater(
    accountId: string,
    sequence: number,
    maxJump: number,
  ): Promise<boolean> {
    const updated = await this.db.query(
      `UPDATE vault_relay_accounts SET high_water_sequence = ?
        WHERE account_id = ? AND high_water_sequence <= ?
          AND ? - high_water_sequence <= ?
        RETURNING account_id`,
      sequence,
      accountId,
      sequence,
      sequence,
      maxJump,
    );
    return updated.rows.length === 1;
  }

  /**
   * Operator reset: lower the high-water mark to `sequence`, only while the
   * mark is not already below it and no snapshot row (pending or committed)
   * sits above it, so the mark never ends up beneath a stored sequence.
   */
  async resetHighWater(accountId: string, sequence: number): Promise<boolean> {
    const updated = await this.db.query(
      `UPDATE vault_relay_accounts SET high_water_sequence = ?
        WHERE account_id = ? AND high_water_sequence >= ?
          AND NOT EXISTS (
            SELECT 1 FROM vault_relay_snapshots
             WHERE account_id = ? AND sequence > ?)
        RETURNING account_id`,
      sequence,
      accountId,
      sequence,
      accountId,
      sequence,
    );
    return updated.rows.length === 1;
  }

  /** Publish a pending upload; `false` when it is not pending any more. */
  async markCommitted(
    accountId: string,
    uploadId: string,
    now: number,
  ): Promise<boolean> {
    const updated = await this.db.query(
      `UPDATE vault_relay_snapshots SET status = 'committed', committed_at = ?
        WHERE account_id = ? AND upload_id = ? AND status = 'pending'
        RETURNING upload_id`,
      now,
      accountId,
      uploadId,
    );
    return updated.rows.length === 1;
  }

  /**
   * Delete the snapshot row only while it still has `status`, so removing a
   * pending upload can never delete a snapshot that was published meanwhile.
   * Returns the row when this call removed it.
   */
  async deleteSnapshotRow(
    accountId: string,
    uploadId: string,
    status: SnapshotStatus,
  ): Promise<SnapshotRecord | null> {
    const deleted = await this.db.query(
      `DELETE FROM vault_relay_snapshots
        WHERE account_id = ? AND upload_id = ? AND status = ?
        RETURNING ${SNAPSHOT_COLUMNS}`,
      accountId,
      uploadId,
      status,
    );
    return deleted.rows[0] ? snapshotFromRow(deleted.rows[0]) : null;
  }

  /**
   * Delete a committed snapshot row only while another committed snapshot of
   * the account remains, in one statement. Returns the row when this call
   * removed it. The device API does not use this: it deletes through
   * `VaultRelayLeaseStore.deleteCommittedBelowHead`, which never removes the
   * newest snapshot.
   */
  async deleteCommittedUnlessLast(
    accountId: string,
    uploadId: string,
  ): Promise<SnapshotRecord | null> {
    const deleted = await this.db.query(
      `DELETE FROM vault_relay_snapshots
        WHERE account_id = ? AND upload_id = ? AND status = 'committed'
          AND EXISTS (
            SELECT 1 FROM vault_relay_snapshots AS other
             WHERE other.account_id = ? AND other.status = 'committed'
               AND other.upload_id <> ?)
        RETURNING ${SNAPSHOT_COLUMNS}`,
      accountId,
      uploadId,
      accountId,
      uploadId,
    );
    return deleted.rows[0] ? snapshotFromRow(deleted.rows[0]) : null;
  }

  // Chunks -----------------------------------------------------------------

  /**
   * Record a stored chunk object, only while its upload is still pending for
   * the account and only if the index has no object yet. Returns `false`
   * otherwise; the caller then removes the object it wrote, so a late write
   * after an abort, expiry, or commit leaves nothing behind.
   */
  async addChunk(
    accountId: string,
    uploadId: string,
    chunk: ChunkRecord,
  ): Promise<boolean> {
    const inserted = await this.db.query(
      `INSERT INTO vault_relay_chunks
         (upload_id, chunk_index, byte_size, sha256, object_id)
       SELECT ?, ?, ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM vault_relay_snapshots
           WHERE account_id = ? AND upload_id = ? AND status = 'pending')
       ON CONFLICT (upload_id, chunk_index) DO NOTHING
       RETURNING chunk_index`,
      uploadId,
      chunk.index,
      chunk.byteSize,
      chunk.sha256,
      chunk.objectId,
      accountId,
      uploadId,
    );
    return inserted.rows.length === 1;
  }

  async listChunks(uploadId: string): Promise<ChunkRecord[]> {
    const found = await this.db.query(
      `SELECT chunk_index, byte_size, sha256, object_id FROM vault_relay_chunks
        WHERE upload_id = ? ORDER BY chunk_index`,
      uploadId,
    );
    return found.rows.map(chunkFromRow);
  }

  async getChunk(uploadId: string, index: number): Promise<ChunkRecord | null> {
    const found = await this.db.query(
      `SELECT chunk_index, byte_size, sha256, object_id FROM vault_relay_chunks
        WHERE upload_id = ? AND chunk_index = ?`,
      uploadId,
      index,
    );
    return found.rows[0] ? chunkFromRow(found.rows[0]) : null;
  }

  /** Delete one recorded chunk attempt; `true` when this call removed it. */
  async deleteChunkAttempt(
    uploadId: string,
    index: number,
    objectId: string,
  ): Promise<boolean> {
    const deleted = await this.db.query(
      `DELETE FROM vault_relay_chunks
        WHERE upload_id = ? AND chunk_index = ? AND object_id = ?
        RETURNING chunk_index`,
      uploadId,
      index,
      objectId,
    );
    return deleted.rows.length === 1;
  }

  /** Delete every chunk row of an upload; returns the removed rows. */
  async deleteChunks(uploadId: string): Promise<ChunkRecord[]> {
    const deleted = await this.db.query(
      `DELETE FROM vault_relay_chunks WHERE upload_id = ?
        RETURNING chunk_index, byte_size, sha256, object_id`,
      uploadId,
    );
    return deleted.rows.map(chunkFromRow);
  }
}
