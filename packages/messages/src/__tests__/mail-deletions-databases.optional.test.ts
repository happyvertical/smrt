/**
 * Mail deletion records (#6675) on DuckDB and, with DATABASE_URL, on
 * PostgreSQL from the manifest migration: native uuid columns, one
 * transaction with the delete, the feed check, and pruning.
 */
import '../index';

import { randomUUID } from 'node:crypto';
import {
  getAuthorizedTenantScopedChangesSince,
  getChangesSince,
  registerChangeFeedWriter,
  type SmrtObject,
} from '@happyvertical/smrt-core';
import { migrateSmrtSchemas } from '@happyvertical/smrt-core/migrations';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { isPostgresAvailable } from '@happyvertical/smrt-vitest';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  resetMailAccess,
  runWithMailAccess,
  runWithMailSystemAccess,
} from '../access.js';
import { pruneMailDeletions } from '../mail-deletions.js';
import { Attachment } from '../models/Attachment';
import { Email } from '../models/Email';
import { EmailAccount } from '../models/EmailAccount';
import { EmailFolder } from '../models/EmailFolder';
import {
  foreignKeyTargets,
  withScratchDatabase,
} from './helpers/postgres-scratch';

type RowClass = new (options: never) => SmrtObject;

function deletionRecords(open: () => Promise<DatabaseInterface>) {
  afterEach(() => {
    resetMailAccess();
    disableTenancy();
  });

  it('stores native uuid columns', async () => {
    const db = await open();
    const { rows } = await db.query(
      `SELECT column_name, data_type FROM information_schema.columns
        WHERE table_name = 'mail_deletions'
          AND column_name IN
            ('tenant_id', 'row_id', 'account_id', 'owner_user_id')`,
    );
    expect(rows).toHaveLength(4);
    for (const row of rows)
      expect(String(row.data_type).toLowerCase()).toBe('uuid');
  });

  it('records with the delete, decides by the record, and prunes', async () => {
    const db = await open();
    registerChangeFeedWriter();
    enableTenancy();
    const tenantId = randomUUID();
    const users = { first: randomUUID(), second: randomUUID() };
    const asSystem = <T>(fn: () => Promise<T>) =>
      withTenant({ tenantId }, () => runWithMailSystemAccess(fn));
    const store = (ctor: RowClass, values: Record<string, unknown>) =>
      asSystem(async () => {
        const row = new ctor({ db, tenantId, ...values } as never);
        await row.initialize();
        await row.save();
        return row;
      });
    const mailbox = async (ownerUserId: string) => {
      const account = await store(EmailAccount, {
        name: ownerUserId,
        email: `${ownerUserId}@example.com`,
        providerType: 'imap',
        ownerUserId,
      });
      const accountId = account.id as string;
      const folder = await store(EmailFolder, {
        accountId,
        name: 'INBOX',
        path: 'INBOX',
      });
      const email = await store(Email, { accountId, subject: 'x' });
      const attachment = await store(Attachment, {
        messageId: email.id as string,
        filename: 'a.pdf',
      });
      return [attachment, email, folder, account];
    };
    const start = (await getChangesSince(db, { since: 0, denyAllTables: true }))
      .cursor;
    const deletes = async (userId: string) =>
      runWithMailAccess(
        {
          options: { db },
          resolvePrincipal: () => ({ id: userId, userId, tenantId }),
        },
        () =>
          withTenant({ tenantId }, async () =>
            (
              await getAuthorizedTenantScopedChangesSince(db, {
                since: start,
                limit: 1000,
                locals: undefined,
              })
            ).changes
              .filter(({ operation }) => operation === 'delete')
              .map(({ rowId }) => rowId)
              .sort(),
          ),
      );

    const first = await mailbox(users.first);
    const second = await mailbox(users.second);
    const [attachment] = first;
    await expect(
      asSystem(() =>
        attachment.withTransaction(async () => {
          await attachment.delete();
          throw new Error('undo');
        }),
      ),
    ).rejects.toThrow('undo');
    expect(await db.list('mail_deletions', {})).toEqual([]);

    for (const row of [...first, ...second]) await asSystem(() => row.delete());
    const idsOf = (rows: SmrtObject[]) =>
      rows.map((row) => row.id as string).sort();
    expect(await deletes(users.first)).toEqual(idsOf(first));
    expect(await deletes(users.second)).toEqual(idsOf(second));
    expect(await deletes(randomUUID())).toEqual([]);

    const later = new Date(Date.now() + 2 * 60 * 60 * 1000);
    expect(await pruneMailDeletions(db, { now: later })).toBe(0);
    const forget = (rows: SmrtObject[]) =>
      Promise.all(
        idsOf(rows).map((id) =>
          db.query('DELETE FROM _smrt_changes WHERE row_id = ?', id),
        ),
      );
    // An account's record stays while the feed keeps deletes under it.
    await forget(first.slice(3));
    expect(await pruneMailDeletions(db, { now: later })).toBe(0);
    await forget(first);
    expect(await pruneMailDeletions(db)).toBe(0);
    expect(await pruneMailDeletions(db, { now: later, dryRun: true })).toBe(4);
    expect(await pruneMailDeletions(db, { now: later })).toBe(4);
    const { rows: kept } = await db.query(
      'SELECT CAST(row_id AS TEXT) AS id FROM mail_deletions',
    );
    expect(kept.map((row) => String(row.id)).sort()).toEqual(idsOf(second));
  });
}

/** A stored message of a new account, and what its delete needs. */
async function storedMessage(db: DatabaseInterface) {
  registerChangeFeedWriter();
  enableTenancy();
  const tenantId = randomUUID();
  const asSystem = <T>(fn: () => Promise<T>) =>
    withTenant({ tenantId }, () => runWithMailSystemAccess(fn));
  const store = (ctor: RowClass, values: Record<string, unknown>) =>
    asSystem(async () => {
      const row = new ctor({ db, tenantId, ...values } as never);
      await row.initialize();
      await row.save();
      return row;
    });
  const account = () => {
    const name = randomUUID();
    return store(EmailAccount, {
      name,
      email: `${name}@example.com`,
      providerType: 'imap',
      ownerUserId: randomUUID(),
    });
  };
  const from = await account();
  const email = await store(Email, { accountId: from.id, subject: 'x' });
  return { account, email, from, remove: () => asSystem(() => email.delete()) };
}

/** The delete names the missing table and what creates it, and keeps the row. */
async function refusesWithoutTheTable(db: DatabaseInterface) {
  const { email, remove } = await storedMessage(db);
  await db.query('DROP TABLE mail_deletions');
  await expect(remove()).rejects.toThrow(/mail_deletions.*smrt db:migrate/);
  expect(await db.get('messages', { id: email.id })).toBeTruthy();
}

describe('mail deletion records on DuckDB', { timeout: 120_000 }, () => {
  let db: DatabaseInterface | undefined;
  afterEach(async () => {
    await db?.close?.();
    db = undefined;
  });
  deletionRecords(async () => {
    db = await getTestDatabase({
      type: 'duckdb',
      url: ':memory:',
      omitForeignKeyConstraints: true,
    });
    return db;
  });

  it('refuses a delete without the records table', async () => {
    db = await getTestDatabase({
      type: 'duckdb',
      url: ':memory:',
      omitForeignKeyConstraints: true,
    });
    await refusesWithoutTheTable(db);
  });
});

(isPostgresAvailable() ? describe : describe.skip)(
  'mail deletion records on PostgreSQL',
  { timeout: 120_000 },
  () => {
    const scratch = withScratchDatabase(beforeEach, afterEach);
    const open = async () => {
      const db = scratch.track(
        await getTestDatabase({
          type: 'postgres',
          url: scratch.url(),
          classes: [],
        }),
      );
      await migrateSmrtSchemas({
        db,
        packageName: 'mail-deletions-test',
        name: `mail_deletions_${randomUUID().replace(/-/g, '')}`,
        postgresSafe: false,
      });
      // The ids outlive the rows they name.
      for (const column of ['row_id', 'account_id', 'owner_user_id'])
        expect(await foreignKeyTargets(db, 'mail_deletions', column)).toEqual(
          [],
        );
      return db;
    };
    deletionRecords(open);

    it('refuses a delete without the records table', async () => {
      await refusesWithoutTheTable(await open());
    });

    it('records the account a message was moved to while it was being deleted', async () => {
      const db = await open();
      const { account, email, from, remove } = await storedMessage(db);
      const to = await account();
      const other = scratch.track(
        await getTestDatabase({
          type: 'postgres',
          url: scratch.url(),
          classes: [],
        }),
      );
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let moved = () => {};
      const isMoved = new Promise<void>((resolve) => {
        moved = resolve;
      });
      const move = other.transaction?.(async (tx) => {
        await tx.query(
          'UPDATE messages SET account_id = ? WHERE id = ?',
          to.id,
          email.id,
        );
        moved();
        await held;
      });
      await isMoved;
      const removal = remove();
      // The delete waits for the uncommitted move.
      await expect
        .poll(
          async () =>
            Number(
              (
                await db.query(
                  `SELECT COUNT(*) AS waiting FROM pg_stat_activity
                    WHERE datname = current_database()
                      AND wait_event_type = 'Lock'`,
                )
              ).rows[0]?.waiting,
            ),
          { timeout: 20_000 },
        )
        .toBe(1);
      release();
      await Promise.all([move, removal]);
      expect(await db.get('messages', { id: email.id })).toBeFalsy();
      const { rows } = await db.query(
        'SELECT account_id FROM mail_deletions WHERE row_id = ?',
        email.id,
      );
      expect(rows.map((row) => row.account_id)).toEqual([to.id]);
      expect(to.id).not.toBe(from.id);
    });
  },
);
