import type { DatabaseInterface } from '@happyvertical/sql';
import type { NativeWorkbookPreview } from './workbook.js';

const table = '_smrt_cookbook_workbook_imports';

export interface WorkbookPlan {
  preview: NativeWorkbookPreview;
  contractFingerprint?: string;
  counterpartyReview?: 2;
  filename: string;
  openingOn: string | null;
  /** Products, stock and imports this review was compared with; none at first. */
  against?: string;
  salesTotals: { currency: string; amountMinor: number }[];
}

export interface WorkbookReceipt {
  appliedAt: string;
  products: {
    key: string;
    productId: string;
    skuId: string;
    skuCode: string;
  }[];
  openings: { sourceRowId: string; movementId: string; effectiveAt: string }[];
  /** New counts of stock the app already held. Absent when there were none. */
  corrections?: {
    sourceRowId: string;
    movementId: string;
    effectiveAt: string;
  }[];
  sales: {
    id: string;
    groupKey: string;
    currency: string;
    amountMinor: number;
    rowCount: number;
  }[];
}

export interface StoredWorkbook {
  proposalId: string;
  digest: string;
  authority: string;
  plan: WorkbookPlan;
  receipt: WorkbookReceipt | null;
}

function read(row: Record<string, unknown>): StoredWorkbook {
  return {
    proposalId: String(row.id),
    digest: String(row.digest),
    authority: String(row.authority),
    plan: JSON.parse(String(row.plan)),
    receipt: row.receipt === null ? null : JSON.parse(String(row.receipt)),
  };
}

/** A review in a list: a full plan can hold tens of thousands of rows. */
export interface ListedWorkbook {
  proposalId: string;
  filename: string;
  applied: boolean;
}

const listed = `id, filename, receipt IS NOT NULL AS applied,
  CASE WHEN filename IS NULL THEN plan END AS plan`;

const readListed = (row: Record<string, unknown>): ListedWorkbook => ({
  proposalId: String(row.id),
  // Saved by an earlier version, the name is only in the plan.
  filename: String(row.filename ?? JSON.parse(String(row.plan)).filename),
  applied: !!row.applied,
});

/** Host-only review and receipt storage. Business tables are managed by their packages. */
export async function initializeWorkbookApplyStore(db: DatabaseInterface) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS ${table} (
      tenant_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      id TEXT NOT NULL,
      source_key TEXT NOT NULL,
      source_digest TEXT NOT NULL,
      digest TEXT NOT NULL,
      authority TEXT NOT NULL,
      plan TEXT NOT NULL,
      receipt TEXT,
      created_at TEXT NOT NULL,
      filename TEXT,
      PRIMARY KEY (tenant_id, id)
    )
  `);
  // Tables from before lists stopped reading whole plans for a name.
  await db
    .query(`SELECT filename FROM ${table} LIMIT 0`)
    .catch(() => db.query(`ALTER TABLE ${table} ADD COLUMN filename TEXT`));
  await db.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS ${table}_applied_lineage
    ON ${table} (tenant_id, source_key) WHERE receipt IS NOT NULL
  `);
  // One file can be imported again for a sheet that was skipped before. Its
  // rows are compared one by one, so the file itself no longer has to be unique.
  await db.query(`DROP INDEX IF EXISTS ${table}_applied_content`);
}

export function workbookApplyStore(
  db: DatabaseInterface,
  tenantId: string,
  actorId: string,
) {
  const columns = 'id, digest, authority, plan, receipt';
  return {
    async get(id: string) {
      const { rows } = await db.query(
        `SELECT ${columns} FROM ${table} WHERE tenant_id = ? AND owner_id = ? AND id = ?`,
        tenantId,
        actorId,
        id,
      );
      return rows[0] ? read(rows[0]) : null;
    },
    /** One newest-first page; `before` is the `created_at`/`id` keyset of the last row seen. */
    async list(before?: { createdAt: string; id: string }, limit = 20) {
      const { rows } = await db.query(
        `SELECT ${listed}, created_at FROM ${table} AS review
         WHERE tenant_id = ? AND owner_id = ?
           ${before ? 'AND (created_at < ? OR (created_at = ? AND id < ?))' : ''}
           AND (receipt IS NOT NULL OR NOT EXISTS (
             SELECT 1 FROM ${table} AS applied
             WHERE applied.tenant_id = review.tenant_id
               AND applied.owner_id = review.owner_id
               AND applied.source_digest = review.source_digest
               AND applied.source_key = review.source_key
               AND applied.digest = review.digest
               AND applied.receipt IS NOT NULL
           ))
         ORDER BY created_at DESC, id DESC LIMIT ?`,
        tenantId,
        actorId,
        ...(before ? [before.createdAt, before.createdAt, before.id] : []),
        limit + 1,
      );
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return {
        entries: page.map(readListed),
        next:
          rows.length > limit && last
            ? { createdAt: String(last.created_at), id: String(last.id) }
            : null,
      };
    },
    /**
     * Reviews still waiting for Apply, newest first: `receipt IS NULL`, minus a
     * review whose content was since applied through a sibling (the same
     * exclusion `list` applies), so a finished import never asks for attention.
     */
    async listPending(limit = 50) {
      const { rows } = await db.query(
        `SELECT ${listed} FROM ${table} AS review
         WHERE tenant_id = ? AND owner_id = ? AND receipt IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM ${table} AS applied
             WHERE applied.tenant_id = review.tenant_id
               AND applied.owner_id = review.owner_id
               AND applied.source_digest = review.source_digest
               AND applied.source_key = review.source_key
               AND applied.digest = review.digest
               AND applied.receipt IS NOT NULL
           )
         ORDER BY created_at DESC, id DESC LIMIT ?`,
        tenantId,
        actorId,
        limit,
      );
      return rows.map(readListed);
    },
    async pending(digest: string, authority: string) {
      const { rows } = await db.query(
        `SELECT ${columns} FROM ${table} WHERE tenant_id = ? AND owner_id = ?
         AND digest = ? AND authority = ? AND receipt IS NULL
         ORDER BY created_at DESC LIMIT 1`,
        tenantId,
        actorId,
        digest,
        authority,
      );
      return rows[0] ? read(rows[0]) : null;
    },
    /** Every applied import of the tenant, to compare new rows with. */
    async *appliedEvidence() {
      const pageSize = 16;
      let after = '';
      while (true) {
        const { rows } = await db.query(
          `SELECT id, owner_id, plan, receipt FROM ${table}
           WHERE tenant_id = ? AND id > ? AND receipt IS NOT NULL
           ORDER BY id LIMIT ?`,
          tenantId,
          after,
          pageSize,
        );
        for (const row of rows) {
          const plan = JSON.parse(String(row.plan)) as WorkbookPlan;
          yield {
            proposalId: String(row.id),
            preview: plan.preview,
            receipt: JSON.parse(String(row.receipt)) as WorkbookReceipt,
            ...(row.owner_id === actorId ? { filename: plan.filename } : {}),
          };
        }
        if (rows.length < pageSize) return;
        after = String(rows[rows.length - 1].id);
      }
    },
    /** This owner's imports of one exact file, newest first. */
    async appliedByContent(sourceDigest: string) {
      const { rows } = await db.query(
        `SELECT ${columns} FROM ${table} WHERE tenant_id = ? AND owner_id = ?
         AND source_digest = ? AND receipt IS NOT NULL
         ORDER BY created_at DESC, id DESC`,
        tenantId,
        actorId,
        sourceDigest,
      );
      return rows.map(read);
    },
    /** Applied under this identity already, by anyone in the tenant. */
    async keyApplied(sourceKey: string) {
      const { rows } = await db.query(
        `SELECT id FROM ${table} WHERE tenant_id = ? AND source_key = ? AND receipt IS NOT NULL LIMIT 1`,
        tenantId,
        sourceKey,
      );
      return rows.length > 0;
    },
    async appliedFor(plan: WorkbookPlan) {
      const { rows } = await db.query(
        `SELECT ${columns}, owner_id FROM ${table} WHERE tenant_id = ? AND receipt IS NOT NULL AND source_key = ? LIMIT 2`,
        tenantId,
        plan.preview.sourceKey,
      );
      return rows.map((row) => ({
        ...read(row),
        owned: row.owner_id === actorId,
      }));
    },
    async save(workbook: StoredWorkbook) {
      const { proposalId, plan, digest, authority } = workbook;
      await db.query(
        `INSERT INTO ${table}
         (tenant_id, owner_id, id, source_key, source_digest, digest, authority, plan, created_at, filename)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        tenantId,
        actorId,
        proposalId,
        plan.preview.sourceKey,
        plan.preview.sourceDigest,
        digest,
        authority,
        JSON.stringify(plan),
        new Date().toISOString(),
        plan.filename,
      );
    },
    async complete(proposalId: string, receipt: WorkbookReceipt) {
      const { rows } = await db.query(
        `UPDATE ${table} SET receipt = ? WHERE tenant_id = ? AND owner_id = ? AND id = ? AND receipt IS NULL RETURNING id`,
        JSON.stringify(receipt),
        tenantId,
        actorId,
        proposalId,
      );
      if (rows.length !== 1)
        throw new Error('Workbook review is no longer writable.');
    },
  };
}
