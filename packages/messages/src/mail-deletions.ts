/**
 * Records of deleted mail rows (`MailDeletion`): written with the delete, read
 * by the change feed check, pruned with the feed.
 *
 * @packageDocumentation
 */

import {
  CHANGE_FEED_TABLE,
  chunkArray,
  IN_LIST_CHUNK_SIZE,
  ObjectRegistry,
  registerRetentionTask,
  type SmrtObject,
  usesPostgresDialect,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { MailRowKind } from './access-enforcement.js';
// Also registers the model wherever a mail model that writes to it is loaded.
import { MailDeletionCollection } from './collections/MailDeletionCollection.js';
import { MAIL_DELETIONS_TABLE } from './models/MailDeletion.js';

export const MAIL_DELETIONS_RETENTION_TASK = 'messages-mail-deletions';

const MESSAGE = '@happyvertical/smrt-messages:Message';

/**
 * A feed entry can follow its record by a moment (it is written after the
 * delete commits, or sequenced later), so a new record is never pruned.
 */
const PRUNE_GRACE = 60 * 60 * 1000;

/** What a record is made from, by kind of row. */
const COLUMNS: Record<MailRowKind, readonly string[]> = {
  account: ['id', 'tenant_id', 'owner_user_id'],
  attachment: ['id', 'tenant_id', 'account_id', 'message_id'],
  folder: ['id', 'tenant_id', 'account_id'],
  message: ['id', 'tenant_id', 'account_id'],
};

const text = (value: unknown): string | null =>
  value === null || value === undefined || value === '' ? null : String(value);

/**
 * These columns as text, of the rows that match a condition. Cast in SQL because
 * the DuckDB binding does not return a native UUID as its canonical string.
 */
async function readText(
  db: DatabaseInterface,
  table: string,
  columns: readonly string[],
  condition: string,
  values: readonly unknown[],
): Promise<Array<Record<string, string | null>>> {
  const { rows } = await db.query(
    `SELECT ${columns.map((name) => `CAST(${name} AS TEXT) AS ${name}`).join(', ')}
       FROM ${table} WHERE ${condition}`,
    ...values,
  );
  return rows.map((row) =>
    Object.fromEntries(columns.map((name) => [name, text(row[name])])),
  );
}

/**
 * Record the account of a mail row about to be deleted, from the stored row.
 * `db` is the transaction that deletes it; the row is locked first, so a
 * concurrent move to another account is either seen or waits for the delete.
 * An attachment whose message is no longer stored has no known account and
 * gets no record.
 */
export async function recordMailDeletion(
  { id, tableName }: SmrtObject,
  kind: MailRowKind,
  db: DatabaseInterface,
): Promise<void> {
  if (!id) return;
  const [stored] = await readText(
    db,
    tableName,
    COLUMNS[kind],
    `id = ?${usesPostgresDialect(db) ? ' FOR UPDATE' : ''}`,
    [id],
  );
  if (!stored) return;
  let accountId = kind === 'account' ? stored.id : stored.account_id;
  if (kind === 'attachment' && !accountId && stored.message_id) {
    const accounts = await accountsOfMessages(db, [stored.message_id]);
    if (!accounts.has(stored.message_id)) return;
    accountId = accounts.get(stored.message_id) ?? null;
  }
  // Refuses the delete with the table's name and the migration command when
  // the database was not migrated.
  await (await MailDeletionCollection.create({ db })).ensureStorageReady();
  const recordId = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.insert(MAIL_DELETIONS_TABLE, {
    id: recordId,
    slug: recordId,
    context: '',
    created_at: now,
    updated_at: now,
    tenant_id: stored.tenant_id,
    deleted_table: tableName,
    row_id: stored.id,
    account_id: accountId,
    owner_user_id: stored.owner_user_id ?? null,
  });
}

/** The account (null: none) of each of these messages that is stored. */
export async function accountsOfMessages(
  db: DatabaseInterface,
  messageIds: readonly string[],
): Promise<Map<string, string | null>> {
  const accounts = new Map<string, string | null>();
  for (const ids of chunkArray([...new Set(messageIds)], IN_LIST_CHUNK_SIZE)) {
    const rows = await readText(
      db,
      ObjectRegistry.getTableName(MESSAGE) as string,
      ['id', 'account_id'],
      `id IN (${ids.map(() => '?').join(', ')})`,
      ids,
    );
    for (const row of rows) accounts.set(row.id as string, row.account_id);
  }
  return accounts;
}

/** A stored record. */
export interface MailDeletionRecord {
  table: string;
  rowId: string;
  tenantId: string | null;
  /** The row's account; null when it belonged to none. */
  accountId: string | null;
  /** For a deleted account, its owner. */
  ownerUserId: string | null;
}

/** The records of rows with these ids, in any table. */
export async function mailDeletionsOf(
  db: DatabaseInterface,
  rowIds: readonly string[],
): Promise<MailDeletionRecord[]> {
  const records: MailDeletionRecord[] = [];
  for (const ids of chunkArray([...new Set(rowIds)], IN_LIST_CHUNK_SIZE)) {
    const rows = await readText(
      db,
      MAIL_DELETIONS_TABLE,
      ['deleted_table', 'row_id', 'tenant_id', 'account_id', 'owner_user_id'],
      `row_id IN (${ids.map(() => '?').join(', ')})`,
      ids,
    );
    for (const row of rows) {
      records.push({
        table: row.deleted_table as string,
        rowId: row.row_id as string,
        tenantId: row.tenant_id,
        accountId: row.account_id,
        ownerUserId: row.owner_user_id,
      });
    }
  }
  return records;
}

/**
 * Delete the records whose row has no change feed entry left, so they last as
 * long as the feed keeps the entries they decide. The record of an account also
 * decides the deletes under it, so it stays until their records can go.
 */
export async function pruneMailDeletions(
  db: DatabaseInterface,
  options: { dryRun?: boolean; now?: Date } = {},
): Promise<number> {
  const cutoff = new Date(
    (options.now?.getTime() ?? Date.now()) - PRUNE_GRACE,
  ).toISOString();
  // Whether a record is new or has an entry of its own.
  const used = (record: string) => `(${record}.created_at >= ? OR EXISTS (
    SELECT 1 FROM ${CHANGE_FEED_TABLE} entry
     WHERE entry.table_name = ${record}.deleted_table
       AND entry.row_id = CAST(${record}.row_id AS TEXT)))`;
  const unused = `id NOT IN (
    SELECT own.id FROM ${MAIL_DELETIONS_TABLE} own WHERE ${used('own')}
    UNION
    SELECT account.id FROM ${MAIL_DELETIONS_TABLE} account
      JOIN ${MAIL_DELETIONS_TABLE} under
        ON under.account_id = account.row_id AND under.row_id <> account.row_id
     WHERE ${used('under')})`;
  const { rows } = await db.query(
    `SELECT COUNT(*) AS total FROM ${MAIL_DELETIONS_TABLE} WHERE ${unused}`,
    cutoff,
    cutoff,
  );
  const total = Number(rows[0]?.total ?? 0);
  if (total > 0 && !options.dryRun) {
    await db.query(
      `DELETE FROM ${MAIL_DELETIONS_TABLE} WHERE ${unused}`,
      cutoff,
      cutoff,
    );
  }
  return total;
}

/** Idempotent; called by every module that defines a governed model. */
export function ensureMailDeletionPruningRegistered(): void {
  registerRetentionTask({
    name: MAIL_DELETIONS_RETENTION_TASK,
    description: 'Delete mail deletion records the change feed no longer needs',
    run: (db, { dryRun, now }) => pruneMailDeletions(db, { dryRun, now }),
  });
}
