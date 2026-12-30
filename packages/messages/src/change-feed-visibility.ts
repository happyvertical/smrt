/**
 * Per-account mail access (`access.ts`) on change feed entries.
 *
 * Every entry of a mail table is tied to an account and decided by the read
 * rules of that account: through the stored row, or, for a delete and for the
 * history of a deleted row, through the record its deletion left
 * (`mail-deletions.ts`). An entry with neither is withheld. The account itself
 * is the stored one or, once removed, the one its own record describes. Where
 * an id was deleted more than once, every record must allow the caller; a
 * deleted row whose account id is stored again needs both accounts to.
 *
 * A lookup that fails is thrown, not answered: the feed read then fails and the
 * client asks again, instead of moving on without an answer.
 *
 * A page is decided with one lookup per table and a fixed number for the rest,
 * however many entries and accounts it names (long id lists are chunked).
 *
 * Loaded by every governed model, so a process that can name a mail table has
 * the check; the rules themselves load with the first page that needs them.
 *
 * @packageDocumentation
 */

import {
  type ChangeFeedVisibilityCheckRequest,
  type ChangeFeedVisibilityEntry,
  chunkArray,
  IN_LIST_CHUNK_SIZE,
  ObjectRegistry,
  registerChangeFeedVisibilityCheck,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  decideMailAccessForAll,
  deniedMailAccountIds,
  getEffectiveMailAccessConfig,
  inMailSystemAccess,
  learnMailAccessOptions,
  type MailAccessSubject,
  runWithMailSystemAccess,
} from './access.js';
import type { MailTable } from './access-enforcement.js';
import { withSystemContext } from './host.js';
import {
  accountsOfMessages,
  ensureMailDeletionPruningRegistered,
  type MailDeletionRecord,
  mailDeletionsOf,
} from './mail-deletions.js';

export const MAIL_CHANGE_FEED_CHECK_NAME = 'smrt-messages:account-access';

/**
 * The account of each stored row: null for a row that belongs to none, and
 * undefined for a row that is stored but withheld.
 */
async function accountsOfRows(
  db: DatabaseInterface,
  { kind, model }: MailTable,
  rowIds: string[],
): Promise<Map<string, string | null | undefined>> {
  const accounts = new Map<string, string | null | undefined>();
  /** Attachments stored before their account was recorded, by row. */
  const viaMessage = new Map<string, string>();
  // Attribution only, so both read filters are lifted; the account is decided
  // afterwards in the caller's own context.
  await withSystemContext(() =>
    runWithMailSystemAccess(async () => {
      const collection = await ObjectRegistry.getCollection(model, { db });
      const select = ['id'];
      if (kind !== 'account') select.push('accountId');
      if (kind === 'attachment') select.push('messageId');
      for (const ids of chunkArray(rowIds, IN_LIST_CHUNK_SIZE)) {
        const rows = (await collection.list({
          where: { 'id in': ids },
          select,
          limit: ids.length,
        } as never)) as unknown as Array<{
          id: string;
          accountId?: string | null;
          messageId?: string | null;
        }>;
        for (const row of rows) {
          const accountId = kind === 'account' ? row.id : row.accountId;
          if (!accountId && row.messageId)
            viaMessage.set(row.id, row.messageId);
          else accounts.set(row.id, accountId || null);
        }
      }
    }),
  );
  // As the attachment list decides these: by their message, and not at all for
  // a caller some account of the tenant is closed to.
  if (viaMessage.size > 0) {
    const listed =
      (await deniedMailAccountIds('read', 'throw')).length === 0
        ? await accountsOfMessages(db, [...viaMessage.values()])
        : new Map<string, string | null>();
    for (const [rowId, messageId] of viaMessage)
      accounts.set(rowId, listed.get(messageId));
  }
  return accounts;
}

/** The stored accounts with these ids that the caller's tenant can see. */
async function storedAccounts(ids: string[]): Promise<MailAccessSubject[]> {
  const config = getEffectiveMailAccessConfig();
  if (!config || ids.length === 0) return [];
  const { AccountCollection } = await import(
    './collections/AccountCollection.js'
  );
  return runWithMailSystemAccess(async () => {
    const collection = await AccountCollection.create(config.options);
    const accounts: MailAccessSubject[] = [];
    for (const chunk of chunkArray(ids, IN_LIST_CHUNK_SIZE)) {
      accounts.push(
        ...(await collection.list({
          where: { 'id in': chunk },
          limit: chunk.length,
        })),
      );
    }
    return accounts;
  });
}

async function visibleMailEntries(
  request: ChangeFeedVisibilityCheckRequest,
  tables: Map<string, MailTable>,
): Promise<Set<ChangeFeedVisibilityEntry>> {
  const db = (request.db ?? getEffectiveMailAccessConfig()?.options.db) as
    | DatabaseInterface
    | undefined;
  if (!db) throw new Error('No database to read mail accounts from');
  learnMailAccessOptions({ db });

  const byTable = new Map<string, ChangeFeedVisibilityEntry[]>();
  for (const entry of request.entries) {
    if (!tables.has(entry.table)) continue;
    const group = byTable.get(entry.table) ?? [];
    group.push(entry);
    byTable.set(entry.table, group);
  }
  /** The accounts that must be readable, where known; null: no account. */
  const accountsOf = new Map<ChangeFeedVisibilityEntry, (string | null)[]>();
  const unstored: ChangeFeedVisibilityEntry[] = [];
  for (const [table, entries] of byTable) {
    const rowIds = new Set(
      entries.flatMap(({ operation, rowId }) =>
        operation === 'delete' ? [] : rowId || [],
      ),
    );
    const accounts = rowIds.size
      ? await accountsOfRows(db, tables.get(table) as MailTable, [...rowIds])
      : new Map<string, string | null | undefined>();
    for (const entry of entries) {
      if (!entry.rowId) continue;
      // A delete is about the row that was removed, even if its id is back.
      if (entry.operation === 'delete' || !accounts.has(entry.rowId)) {
        unstored.push(entry);
        continue;
      }
      const accountId = accounts.get(entry.rowId);
      if (accountId !== undefined) accountsOf.set(entry, [accountId]);
    }
  }

  const recordsOf = await deletionsByRow(
    db,
    unstored.map(({ rowId }) => rowId as string),
  );
  for (const entry of unstored) {
    const records = (recordsOf.get(entry.rowId as string) ?? []).filter(
      ({ table, tenantId }) =>
        table === entry.table && tenantId === (entry.tenantId ?? null),
    );
    if (records.length)
      accountsOf.set(
        entry,
        records.map(({ accountId }) => accountId),
      );
  }

  const accountsIn = (entries: Iterable<ChangeFeedVisibilityEntry>) =>
    new Set(
      [...entries].flatMap((entry) =>
        (accountsOf.get(entry) ?? []).filter((id) => id !== null),
      ),
    );
  const accountIds = [...accountsIn(accountsOf.keys())];
  const ofDeleted = accountsIn(unstored);
  const stored = await storedAccounts(accountIds);
  const storedIds = new Set(stored.map(({ id }) => id));
  // An account that was removed, whether or not its id is stored again.
  const removed = [
    ...(await deletionsByRow(
      db,
      accountIds.filter((id) => ofDeleted.has(id) || !storedIds.has(id)),
    )),
  ].flatMap(([id, records]) =>
    records
      .filter(({ table }) => tables.get(table)?.kind === 'account')
      .map((record) => ({ ...record, id })),
  );
  const decisions = await decideMailAccessForAll(
    [...stored, ...removed].map(({ id, tenantId, ownerUserId }) => ({
      id,
      tenantId,
      ownerUserId,
    })),
    'read',
    undefined,
    'throw',
  );
  const closed = new Set(
    stored.flatMap(({ id }, index) => (decisions[index].allowed ? [] : id)),
  );
  const removals = new Map<
    string,
    { tenantId: string | null; allowed: boolean }[]
  >();
  removed.forEach(({ id, tenantId }, index) => {
    const { allowed } = decisions[stored.length + index];
    removals.set(id, [...(removals.get(id) ?? []), { tenantId, allowed }]);
  });
  const deleted = new Set(unstored);
  const visible = new Set<ChangeFeedVisibilityEntry>();
  for (const [entry, accounts] of accountsOf) {
    const readable = accounts.every((id) => {
      if (id === null) return true;
      if (closed.has(id)) return false;
      const records = removals.get(id) ?? [];
      if (storedIds.has(id)) {
        // A stored row belongs to the account stored now.
        if (!deleted.has(entry)) return true;
      } else if (records.length === 0) return false;
      // A removed account speaks for its own tenant only, as a stored one.
      return records.every(
        ({ tenantId, allowed }) =>
          allowed && (!tenantId || tenantId === entry.tenantId),
      );
    });
    if (readable) visible.add(entry);
  }
  return visible;
}

/** The deletion records of these ids, by id. */
async function deletionsByRow(
  db: DatabaseInterface,
  ids: string[],
): Promise<Map<string, MailDeletionRecord[]>> {
  const byRow = new Map<string, MailDeletionRecord[]>();
  for (const record of await mailDeletionsOf(db, ids))
    byRow.set(record.rowId, [...(byRow.get(record.rowId) ?? []), record]);
  return byRow;
}

/** The {@link registerChangeFeedVisibilityCheck} check of this package. */
export async function checkMailChangeFeedEntries(
  request: ChangeFeedVisibilityCheckRequest,
): Promise<boolean[]> {
  const { entries } = request;
  if (inMailSystemAccess()) return entries.map(() => true);
  const { governedMailTables } = await import('./access-enforcement.js');
  const tables = governedMailTables();
  if (!entries.some(({ table }) => tables.has(table))) {
    return entries.map(() => true);
  }
  const visible = await visibleMailEntries(request, tables);
  return entries.map((entry) => !tables.has(entry.table) || visible.has(entry));
}

/** Idempotent; called by every module that defines a governed model. */
export function ensureMailChangeFeedCheckRegistered(): void {
  registerChangeFeedVisibilityCheck(
    MAIL_CHANGE_FEED_CHECK_NAME,
    checkMailChangeFeedEntries,
  );
  ensureMailDeletionPruningRegistered();
}
