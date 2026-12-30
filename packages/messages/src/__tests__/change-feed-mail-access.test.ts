/**
 * Mail account rules on change feed entries (#6675): `_changes` and `_events`
 * serve an entry of a mail table to the callers the account rules allow.
 *
 * Every read goes through the generated REST handler inside the smrt-users
 * principal context a host opens per request, and `resolvePrincipal` takes the
 * caller from that context, so no caller is held outside its own request.
 */

import { randomUUID } from 'node:crypto';
import {
  APIGenerator,
  appendChange,
  type ChangeFeedEntry,
  getAuthorizedTenantScopedChangesSince,
  getChangesSince,
  ObjectRegistry,
  registerChangeFeedVisibilityCheck,
  registerChangeFeedWriter,
  runRetentionSweep,
  type SmrtObject,
  setChangeFeedEntryVisibility,
  smrt,
} from '@happyvertical/smrt-core';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  disableTenancy,
  enableTenancy,
  isSuperAdminBypass,
  withSuperAdminBypass,
  withSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import {
  getCurrentSessionPermissionContext,
  MembershipCollection,
  PermissionCollection,
  PermissionResolver,
  ResourceGrantCollection,
  RoleCollection,
  RolePermissionCollection,
  syncPermissionCatalog,
  TenantCollection,
  UserCollection,
  withPrincipalPermissionContext,
} from '@happyvertical/smrt-users';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  configureMailAccess,
  type MailPrincipal,
  resetMailAccess,
  runWithMailSystemAccess,
} from '../access.js';
import { governedMailTables } from '../access-enforcement.js';
import {
  ensureMailChangeFeedCheckRegistered,
  MAIL_CHANGE_FEED_CHECK_NAME,
} from '../change-feed-visibility.js';
import { AttachmentCollection } from '../collections/AttachmentCollection';
import { EmailCollection } from '../collections/EmailCollection';
import { MessageCollection } from '../index.js';
import { pruneMailDeletions } from '../mail-deletions.js';
import { Attachment } from '../models/Attachment';
import { Email } from '../models/Email';
import { EmailAccount } from '../models/EmailAccount';
import { EmailAttachment } from '../models/EmailAttachment';
import { EmailFolder } from '../models/EmailFolder';
import { SlackAccount } from '../models/SlackAccount';
import { SlackMessage } from '../models/SlackMessage';
import { Tweet } from '../models/Tweet';
import {
  MANAGE_MESSAGE_CREDENTIALS_PERMISSION,
  messagingPrincipalFromPermissions,
} from '../permissions.js';
import { MessagingSettingsService } from '../services/MessagingSettingsService.js';
import { prepareMessageParents } from './fk-fixtures.js';

@smrt({ tableStrategy: 'sti' })
class FeedAppEmail extends Email {}

const OTHER_TABLE = 'feed_other_rows';

type RowClass = new (options: never) => SmrtObject;

describe('mail account rules on change feed entries (#6675)', () => {
  let db: DatabaseInterface;
  let options: { db: DatabaseInterface };
  let tenantId: string;
  let owner: string;
  let sharedUser: string;
  let member: string;
  let handler: (request: Request) => Promise<Response>;
  /** What the host adds to a user's principal, by user. */
  const ceilings = new Map<string, Partial<MailPrincipal>>();
  /** The feed head after the shared setup, so a page holds only the case. */
  let start = 0;

  /** The caller of the running request, from its smrt-users context. */
  function requestPrincipal(): MailPrincipal | null {
    const session = getCurrentSessionPermissionContext();
    if (!session?.userId || !session.tenantId) return null;
    return {
      id: `user:${session.userId}`,
      userId: session.userId,
      tenantId: session.tenantId,
      ...ceilings.get(session.userId),
    };
  }

  /** One request, in the context the host opens for its user. */
  const request = (userId: string | null, path: string, init?: RequestInit) => {
    const call = () =>
      handler(new Request(`http://localhost/api/${path}`, init));
    return userId
      ? withPrincipalPermissionContext(
          { ...options, tenantId, userId, enterTenantContext: true },
          call,
        )
      : withTenant({ tenantId }, call);
  };

  async function newUser(roleId: string): Promise<string> {
    const users = await UserCollection.create(options);
    const user = await users.create({ email: `${randomUUID()}@example.com` });
    await user.save();
    const memberships = await MembershipCollection.create(options);
    await (
      await memberships.create({ roleId, tenantId, userId: user.id as string })
    ).save();
    return user.id as string;
  }

  async function store(
    ctor: RowClass,
    values: Record<string, unknown>,
  ): Promise<SmrtObject> {
    return withTenant({ tenantId }, () =>
      runWithMailSystemAccess(async () => {
        const row = new ctor({ ...options, tenantId, ...values } as never);
        await row.initialize();
        await row.save();
        return row;
      }),
    );
  }

  const remove = (row: SmrtObject) =>
    withTenant({ tenantId }, () =>
      runWithMailSystemAccess(async () => row.delete()),
    );

  async function seed(ownerUserId: string | null) {
    const name = randomUUID();
    const account = await store(EmailAccount, {
      name,
      email: `${name}@example.com`,
      providerType: 'imap',
      ownerUserId,
    });
    const accountId = account.id as string;
    const folder = await store(EmailFolder, {
      accountId,
      name: 'INBOX',
      path: 'INBOX',
    });
    const email = await store(Email, { accountId, subject: name });
    const attachment = await store(Attachment, {
      messageId: email.id as string,
      filename: 'a.pdf',
    });
    return { account, folder, email, attachment };
  }

  const ids = (rows: Record<string, SmrtObject>) =>
    Object.values(rows)
      .map((row) => row.id as string)
      .sort();

  /** Entries a user (null: no user) is served by `_changes`. */
  async function changes(userId: string | null): Promise<ChangeFeedEntry[]> {
    const response = await request(
      userId,
      `_changes?limit=1000&since=${start}`,
    );
    expect(response.status).toBe(200);
    return ((await response.json()) as { changes: ChangeFeedEntry[] }).changes;
  }

  const seen = async (
    userId: string | null,
    among: string[],
  ): Promise<string[]> =>
    [
      ...new Set(
        (await changes(userId))
          .map((entry) => entry.rowId as string)
          .filter((id) => among.includes(id)),
      ),
    ].sort();

  /** What each user receives on `_events` while `write` runs. */
  async function streams(
    userIds: string[],
    cursor: number | null,
    until: string,
    write?: () => Promise<void>,
  ): Promise<string[]> {
    const open = await Promise.all(
      userIds.map(async (userId) => {
        const response = await request(userId, '_events', {
          headers: cursor === null ? {} : { 'last-event-id': String(cursor) },
        });
        expect(response.status).toBe(200);
        const reader = (
          response.body as ReadableStream<Uint8Array>
        ).getReader();
        const received = { text: '' };
        const decoder = new TextDecoder();
        const pump = (async () => {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            received.text += decoder.decode(value, { stream: true });
          }
        })();
        return { reader, received, pump };
      }),
    );
    for (const { received } of open)
      await vi.waitFor(() => expect(received.text).toContain('retry:'));
    await write?.();
    // Entries are framed in feed order, so everything before the marker has
    // been decided once the marker arrives.
    await appendChangeAndWake(until);
    for (const { reader, received, pump } of open) {
      await vi.waitFor(() => expect(received.text).toContain(until), {
        timeout: 5000,
      });
      await reader.cancel();
      await pump;
    }
    return open.map(({ received }) => received.text);
  }

  async function appendChangeAndWake(rowId: string): Promise<void> {
    await appendChange(db, { table: OTHER_TABLE, rowId, tenantId });
    // Any framework write wakes the stream.
    await store(Tweet, { body: 'wake' });
  }

  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    options = { db };
    registerChangeFeedWriter();
    await prepareMessageParents(db);
    enableTenancy();
    await withSystemContext(async () => {
      await syncPermissionCatalog(options);
      const tenants = await TenantCollection.create(options);
      const tenant = await tenants.create({ name: 'Tenant' });
      await tenant.save();
      tenantId = tenant.id as string;
      const role = await (await RoleCollection.create(options)).create({
        name: 'mail',
        slug: `mail-${randomUUID()}`,
      });
      await role.save();
      const read = await (
        await PermissionCollection.create(options)
      ).findBySlug('messages.read');
      await (await RolePermissionCollection.create(options)).addPermission(
        role.id as string,
        read?.id as string,
      );
      owner = await newUser(role.id as string);
      sharedUser = await newUser(role.id as string);
      member = await newUser(role.id as string);
    });
    ceilings.clear();
    configureMailAccess({ options, resolvePrincipal: requestPrincipal });
    handler = new APIGenerator(
      { basePath: '/api', authMiddleware: () => async (req) => req },
      { db },
    ).generateHandler();
    start = (await getChangesSince(db, { since: 0, denyAllTables: true }))
      .cursor;
  });

  afterEach(async () => {
    setChangeFeedEntryVisibility(undefined);
    resetMailAccess();
    disableTenancy();
    await db.close?.();
  });

  async function share(accountId: string, userId: string) {
    return withTenant({ tenantId }, async () => {
      const grant = await (
        await ResourceGrantCollection.create(options)
      ).create({
        tenantId,
        userId,
        resourceType: 'messages:account',
        resourceId: accountId,
        permission: 'messages.read',
      });
      await grant.save();
      return grant;
    });
  }

  it('serves messages, folders, attachments and accounts by the account rules', async () => {
    const owned = await seed(owner);
    const open = await seed(null);
    await share(owned.account.id as string, sharedUser);
    const all = [...ids(owned), ...ids(open)];

    expect(await seen(owner, all)).toEqual(all.sort());
    expect(await seen(sharedUser, all)).toEqual(all);
    expect(await seen(member, all)).toEqual(ids(open));
    expect(await seen(null, all)).toEqual(ids(open));
  });

  it('applies the host ceilings of the acting principal', async () => {
    const owned = await seed(owner);
    for (const ceiling of [{ accountIds: [] }, { scopes: ['send' as const] }]) {
      ceilings.set(owner, ceiling);
      expect(await seen(owner, ids(owned))).toEqual([]);
    }
    ceilings.clear();
    expect(await seen(owner, ids(owned))).toEqual(ids(owned));
  });

  it('applies in an ambient super-admin context', async () => {
    const owned = await seed(owner);
    const page = await withPrincipalPermissionContext(
      { ...options, tenantId, userId: member, enterTenantContext: true },
      () =>
        withSuperAdminBypass(async () => {
          expect(isSuperAdminBypass()).toBe(true);
          return getAuthorizedTenantScopedChangesSince(db, {
            since: start,
            limit: 1000,
            locals: undefined,
          });
        }),
    );
    const served = page.changes.map((entry) => entry.rowId);
    for (const id of ids(owned)) expect(served).not.toContain(id);
  });

  it('covers every message subtype by the account it belongs to', async () => {
    const mail = await seed(owner);
    const accountId = mail.account.id as string;
    const appEmail = await store(FeedAppEmail, { accountId, subject: 'app' });
    const slack = await store(SlackAccount, {
      name: 'slack',
      ownerUserId: owner,
    });
    const openSlack = await store(SlackAccount, { name: 'open slack' });
    const closed = [
      appEmail,
      await store(SlackMessage, { accountId: slack.id, body: 'x' }),
      await store(Tweet, { accountId: slack.id, body: 'x' }),
    ].map((row) => row.id as string);
    const open = [
      await store(SlackMessage, { accountId: openSlack.id, body: 'x' }),
      await store(Tweet, { body: 'no account' }),
    ].map((row) => row.id as string);
    const all = [...closed, ...open];

    expect(await seen(owner, all)).toEqual([...all].sort());
    const forMember = await seen(member, all);
    expect(forMember).toEqual([...open].sort());
    // The same rows the message collection lists for this caller.
    const listed = await withPrincipalPermissionContext(
      { ...options, tenantId, userId: member, enterTenantContext: true },
      async () => (await MessageCollection.create(options)).list({}),
    );
    expect(
      listed
        .map((row) => row.id as string)
        .filter((id) => all.includes(id))
        .sort(),
    ).toEqual(forMember);
  });

  describe('deletes', () => {
    /** Ids among `among` whose delete entry the user is served. */
    const deletesSeen = async (userId: string | null, among: string[]) =>
      (await changes(userId))
        .filter(
          ({ operation, rowId }) =>
            operation === 'delete' && among.includes(rowId as string),
        )
        .map(({ rowId }) => rowId as string)
        .sort();

    const settings = (userId: string) =>
      new MessagingSettingsService({
        db,
        tenantId,
        principal: messagingPrincipalFromPermissions(
          [MANAGE_MESSAGE_CREDENTIALS_PERMISSION],
          { id: userId, tenantId },
        ),
        resolvePersonaTenantId: async () => null,
      });

    it('serves each owner the deletes of their own mailbox', async () => {
      const mine = await seed(owner);
      const theirs = await seed(member);
      const open = await seed(null);
      await share(mine.account.id as string, sharedUser);
      for (const mail of [mine, theirs, open]) {
        await remove(mail.attachment);
        await remove(mail.email);
        await remove(mail.folder);
      }
      const gone = (mail: typeof mine) =>
        ids({ a: mail.attachment, b: mail.email, c: mail.folder });
      const all = [...gone(mine), ...gone(theirs), ...gone(open)];
      const both = (...lists: string[][]) => lists.flat().sort();

      expect(await deletesSeen(owner, all)).toEqual(
        both(gone(mine), gone(open)),
      );
      expect(await deletesSeen(member, all)).toEqual(
        both(gone(theirs), gone(open)),
      );
      expect(await deletesSeen(sharedUser, all)).toEqual(
        both(gone(mine), gone(open)),
      );
      expect(await deletesSeen(null, all)).toEqual(gone(open));
      // The history of the deleted rows follows the same accounts.
      expect(await seen(member, all)).toEqual(both(gone(theirs), gone(open)));
    });

    it('covers every message subtype and the legacy attachment class', async () => {
      const mail = await seed(owner);
      const accountId = mail.account.id as string;
      const slack = await store(SlackAccount, {
        name: 'slack',
        ownerUserId: owner,
      });
      const closed = [
        await store(FeedAppEmail, { accountId, subject: 'app' }),
        await store(SlackMessage, { accountId: slack.id, body: 'x' }),
        await store(Tweet, { accountId: slack.id, body: 'x' }),
        await store(EmailAttachment, {
          messageId: mail.email.id as string,
          filename: 'b.pdf',
        }),
      ];
      const open = [await store(Tweet, { body: 'no account' })];
      for (const row of [...closed, ...open]) await remove(row);
      const idsOf = (rows: SmrtObject[]) =>
        rows.map((row) => row.id as string).sort();
      const all = idsOf([...closed, ...open]);
      expect(await deletesSeen(owner, all)).toEqual(all);
      expect(await deletesSeen(member, all)).toEqual(idsOf(open));
    });

    it('covers bulk deletes', async () => {
      const mail = await seed(owner);
      const accountId = mail.account.id as string;
      const folderId = mail.folder.id as string;
      const inFolder = [
        await store(Email, { accountId, folderId, subject: '1' }),
        await store(Email, { accountId, folderId, subject: '2' }),
      ].map((row) => row.id as string);
      await withTenant({ tenantId }, () =>
        runWithMailSystemAccess(async () => {
          await (await AttachmentCollection.create(options)).deleteByMessage(
            mail.email.id as string,
          );
          await (await EmailCollection.create(options)).deleteByFolder(
            folderId,
          );
        }),
      );
      const all = [...inFolder, mail.attachment.id as string].sort();
      expect(await deletesSeen(owner, all)).toEqual(all);
      expect(await deletesSeen(member, all)).toEqual([]);
    });

    it('keeps the rules of an account that was removed with its mail', async () => {
      const owned = await seed(owner);
      const open = await seed(null);
      await share(owned.account.id as string, sharedUser);
      await settings(owner).removeAccount(owned.account.id as string);
      await settings(owner).removeAccount(open.account.id as string);
      const all = [...ids(owned), ...ids(open)].sort();
      expect(await deletesSeen(owner, all)).toEqual(all);
      expect(await deletesSeen(sharedUser, all)).toEqual(all);
      expect(await deletesSeen(member, all)).toEqual(ids(open));
      expect(await seen(null, all)).toEqual(ids(open));
    });

    it('withholds a delete that left no record', async () => {
      const owned = await seed(owner);
      const open = await seed(null);
      for (const { email, account } of [owned, open]) {
        await appendChange(db, {
          table: 'messages',
          rowId: randomUUID(),
          tenantId,
          operation: 'delete',
        } as never);
        // Removed by a statement of the app, not by the model.
        await db.query(
          'DELETE FROM attachments WHERE message_id = ?',
          email.id,
        );
        await db.query('DELETE FROM messages WHERE id = ?', email.id);
        expect(await seen(owner, [email.id as string])).toEqual([]);
        expect(await seen(owner, [account.id as string])).toHaveLength(1);
      }
    });

    it('leaves a record only when the row is deleted', async () => {
      const { email, attachment } = await seed(owner);
      await remove(attachment);
      const records = async () =>
        (await db.list('mail_deletions', { row_id: email.id })).length;
      await expect(
        withTenant({ tenantId }, () =>
          runWithMailSystemAccess(() =>
            email.withTransaction(async () => {
              await email.delete();
              throw new Error('undo');
            }),
          ),
        ),
      ).rejects.toThrow('undo');
      expect(await records()).toBe(0);
      expect(await db.get('messages', { id: email.id })).toBeTruthy();
      await remove(email);
      expect(await records()).toBe(1);
    });

    it('decides a delete by the row it removed when the id is used again', async () => {
      const mine = await seed(owner);
      const theirs = await seed(member);
      const id = randomUUID();
      await remove(
        await store(Email, { id, accountId: mine.account.id, subject: 'old' }),
      );
      await store(Email, { id, accountId: theirs.account.id, subject: 'new' });
      expect(await deletesSeen(owner, [id])).toEqual([id]);
      expect(await deletesSeen(member, [id])).toEqual([]);
      expect(await seen(member, [id])).toEqual([id]);
    });

    it('asks the rules of every row an id was deleted from', async () => {
      const mine = await seed(owner);
      const theirs = await seed(member);
      const [shared, own] = [randomUUID(), randomUUID()];
      for (const [id, accountId] of [
        [shared, mine.account.id],
        [shared, theirs.account.id],
        [own, mine.account.id],
        [own, mine.account.id],
      ])
        await remove(await store(Email, { id, accountId, subject: 'x' }));
      const deletes = async (userId: string) =>
        (await changes(userId)).flatMap(({ operation, rowId }) =>
          operation === 'delete' ? rowId : [],
        );
      expect(await deletes(owner)).toEqual([own, own]);
      expect(await deletes(member)).toEqual([]);
      expect(await seen(member, [shared, own])).toEqual([]);
    });

    // Who is served the deletes of a mailbox whose account id was used again:
    // the removed account and the stored one must both allow the caller.
    it.each([
      { removed: 'X', stored: 'Y', x: false, y: false },
      { removed: 'X', stored: 'X', x: true, y: false },
      { removed: 'X', stored: null, x: true, y: false },
      { removed: null, stored: 'Y', x: false, y: true },
      { removed: null, stored: null, x: true, y: true },
    ])('decides deletes under an account of $removed whose id is stored again for $stored', async ({
      removed,
      stored,
      x,
      y,
    }) => {
      const users: Record<string, string> = { X: owner, Y: member };
      const old = await seed(removed && users[removed]);
      const accountId = old.account.id as string;
      for (const row of [old.attachment, old.email, old.folder, old.account])
        await remove(row);
      const name = randomUUID();
      await store(EmailAccount, {
        id: accountId,
        name,
        email: `${name}@example.com`,
        providerType: 'imap',
        ownerUserId: stored && users[stored],
      });
      const live = await store(Email, { accountId, subject: 'new' });

      const gone = ids(old);
      expect(gone).toHaveLength(4);
      expect(await deletesSeen(owner, gone)).toEqual(x ? gone : []);
      expect(await deletesSeen(member, gone)).toEqual(y ? gone : []);
      // The earlier history of the deleted rows follows the same accounts.
      const rows = gone.filter((id) => id !== accountId);
      expect(await seen(owner, rows)).toEqual(x ? rows : []);
      expect(await seen(member, rows)).toEqual(y ? rows : []);
      // What is stored now is decided by the stored account alone.
      const now = [accountId, live.id as string].sort();
      expect(await seen(owner, now)).toEqual(stored === 'Y' ? [] : now);
      expect(await seen(member, now)).toEqual(stored === 'X' ? [] : now);
    });

    it('refuses a delete without the records table, naming the migration', async () => {
      const { attachment, account } = await seed(owner);
      const email = await store(Email, { accountId: account.id, subject: 'x' });
      await db.query('DROP TABLE mail_deletions');
      for (const row of [attachment, email]) {
        await expect(remove(row)).rejects.toThrow(
          /mail_deletions.*smrt db:migrate/,
        );
        expect(await db.get(row.tableName, { id: row.id })).toBeTruthy();
      }
    });

    it('withholds an entry that names no row or no tenant', async () => {
      const rowId = randomUUID();
      await appendChange(db, { table: 'messages', rowId: null, tenantId });
      await appendChange(db, { table: 'messages', rowId, tenantId: null });
      const served = await changes(member);
      expect(served.filter((entry) => entry.rowId === null)).toEqual([]);
      expect(served.filter((entry) => entry.rowId === rowId)).toEqual([]);
    });

    it('prunes a record once the feed keeps no entry of its row', async () => {
      const gone = await seed(owner);
      const kept = await seed(owner);
      await remove(gone.attachment);
      await remove(kept.attachment);
      const goneId = gone.attachment.id as string;
      const keptId = kept.attachment.id as string;
      await db.query('DELETE FROM _smrt_changes WHERE row_id = ?', goneId);
      const later = new Date(Date.now() + 2 * 60 * 60 * 1000);
      const stored = async () =>
        (await db.list('mail_deletions', {})).map((row) => row.row_id).sort();
      const all = [goneId, keptId].sort();

      // A new record may be waiting for its feed entry.
      expect(await pruneMailDeletions(db)).toBe(0);
      expect(await pruneMailDeletions(db, { now: later, dryRun: true })).toBe(
        1,
      );
      expect(await stored()).toEqual(all);
      await db.query(
        'UPDATE mail_deletions SET created_at = ?',
        new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      );
      const sweep = await runRetentionSweep(db);
      expect(
        sweep.tasks.find(({ task }) => task === 'messages-mail-deletions'),
      ).toMatchObject({ pruned: 1 });
      expect(await stored()).toEqual([keptId]);
      expect(await deletesSeen(owner, all)).toEqual([keptId]);
    });

    it('keeps the record of an account as long as deletes under it', async () => {
      const old = await seed(owner);
      const accountId = old.account.id as string;
      const under = [old.attachment, old.email, old.folder];
      for (const row of [...under, old.account]) await remove(row);
      const name = randomUUID();
      await store(EmailAccount, {
        id: accountId,
        name,
        email: `${name}@example.com`,
        providerType: 'imap',
        ownerUserId: member,
      });
      const gone = under.map((row) => row.id as string).sort();
      const later = new Date(Date.now() + 2 * 60 * 60 * 1000);

      // The feed keeps the later entries, not those of the account.
      await db.query('DELETE FROM _smrt_changes WHERE row_id = ?', accountId);
      expect(await pruneMailDeletions(db, { now: later })).toBe(0);
      expect(await deletesSeen(member, gone)).toEqual([]);

      for (const id of gone)
        await db.query('DELETE FROM _smrt_changes WHERE row_id = ?', id);
      expect(await pruneMailDeletions(db, { now: later })).toBe(4);
    });

    it('lets the former owner of a removed account be deleted', async () => {
      const user = await withSystemContext(async () => {
        const users = await UserCollection.create(options);
        const created = await users.create({
          email: `${randomUUID()}@example.com`,
        });
        await created.save();
        return created;
      });
      const mailbox = await seed(user.id as string);
      const { attachment, email, folder, account } = mailbox;
      for (const row of [attachment, email, folder, account]) await remove(row);
      expect(await db.list('mail_deletions', {})).not.toEqual([]);
      await withSystemContext(() => user.delete());
      expect(await db.get('users', { id: user.id })).toBeFalsy();
    });

    it('keeps the records out of the feed', async () => {
      const { attachment } = await seed(owner);
      await remove(attachment);
      const all = await getChangesSince(db, { since: start, limit: 1000 });
      expect(all.changes.map(({ table }) => table)).not.toContain(
        'mail_deletions',
      );
    });
  });

  it('applies on a feed read that is the first use of the database', async () => {
    const owned = await seed(owner);
    const open = await seed(null);
    resetMailAccess();
    const all = [...ids(owned), ...ids(open)];
    expect(await seen(null, all)).toEqual(ids(open));
  });

  it('covers the legacy attachment class', async () => {
    const owned = await seed(owner);
    const legacy = await store(EmailAttachment, {
      messageId: owned.email.id as string,
      filename: 'b.pdf',
    });
    const id = legacy.id as string;
    expect(await seen(owner, [id])).toEqual([id]);
    expect(await seen(member, [id])).toEqual([]);
  });

  it('decides an attachment without a recorded account as the list does', async () => {
    const owned = await seed(owner);
    const open = await seed(null);
    const loose = await store(Email, { subject: 'no account' });
    const rows: SmrtObject[] = [];
    for (const { id: messageId } of [owned.email, open.email, loose])
      rows.push(await store(Attachment, { messageId, filename: 'a.pdf' }));
    await db.query('UPDATE attachments SET account_id = NULL');
    const among = rows.map((row) => row.id as string);
    const listed = (userId: string) =>
      withPrincipalPermissionContext(
        { ...options, tenantId, userId, enterTenantContext: true },
        async () =>
          (await (await AttachmentCollection.create(options)).list({}))
            .map((row) => row.id as string)
            .filter((id) => among.includes(id))
            .sort(),
      );
    // No account is closed to the owner; one is to the member.
    expect(await listed(owner)).toEqual([...among].sort());
    expect(await listed(member)).toEqual([]);
    for (const user of [owner, member])
      expect(await seen(user, among)).toEqual(await listed(user));
  });

  describe('when a lookup fails', () => {
    /** Every database call that names `table` fails while `run` runs. */
    async function withoutTable<T>(
      table: string,
      run: () => Promise<T>,
    ): Promise<T> {
      const names = new RegExp(`(^|[^a-z_])${table}([^a-z_]|$)`);
      const target = db as unknown as Record<
        string,
        (...args: unknown[]) => unknown
      >;
      let failed = 0;
      const spies = ['query', 'get', 'list', 'single', 'many', 'pluck']
        .filter((name) => typeof target[name] === 'function')
        .map((name) => {
          const original = target[name];
          return vi.spyOn(target, name).mockImplementation((...args) => {
            if (typeof args[0] === 'string' && names.test(args[0])) {
              failed += 1;
              return Promise.reject(new Error(`lost ${table}`));
            }
            return original.apply(target, args);
          });
        });
      try {
        return await run();
      } finally {
        for (const spy of spies) spy.mockRestore();
        expect(failed, table).toBeGreaterThan(0);
      }
    }

    const expectRefused = async () => {
      const response = await request(
        sharedUser,
        `_changes?limit=1000&since=${start}`,
      );
      expect(response.status).toBe(500);
      const body = await response.text();
      expect(body).not.toMatch(/lost|messages|account|cursor|changes/);
    };

    it.each([
      'messages',
      'attachments',
      'email_folders',
      'accounts',
      'mail_deletions',
      'resource_grants',
    ])('fails the read, not the entry, for %s', async (table) => {
      const owned = await seed(owner);
      await share(owned.account.id as string, sharedUser);
      const gone = await store(Email, {
        accountId: owned.account.id,
        subject: 'gone',
      });
      await remove(gone);
      const all = [...ids(owned), gone.id as string].sort();
      expect(await seen(sharedUser, all)).toEqual(all);
      await withoutTable(table, expectRefused);
      expect(await seen(sharedUser, all)).toEqual(all);
    });

    it('fails the read when the permissions of the caller do', async () => {
      const owned = await seed(owner);
      await share(owned.account.id as string, sharedUser);
      const resolve = vi
        .spyOn(PermissionResolver.prototype, 'hasPermission')
        .mockRejectedValue(new Error('lost'));
      try {
        await expectRefused();
      } finally {
        resolve.mockRestore();
      }
      expect(await seen(sharedUser, ids(owned))).toEqual(ids(owned));
    });

    it('fails no read for entries of other tables', async () => {
      await appendChange(db, { table: OTHER_TABLE, rowId: 'other', tenantId });
      const since = (await getChangesSince(db, { since: 0 })).cursor;
      start = since - 1;
      await expect(
        withoutTable('messages', () => seen(member, ['other'])),
      ).rejects.toThrow();
      expect(await seen(member, ['other'])).toEqual(['other']);
    });
  });

  it('governs every table a mail class is stored in', () => {
    const governed = governedMailTables();
    for (const model of [
      'Account',
      'Message',
      'EmailFolder',
      'Attachment',
      'EmailAttachment',
    ]) {
      const key = `@happyvertical/smrt-messages:${model}`;
      const table = ObjectRegistry.getTableName(key) as string;
      expect([...governed.keys()], model).toContain(table);
    }
    expect(governed.has('ledger_accounts')).toBe(false);
  });

  it('serves no mail table while the check is not registered', async () => {
    const tables = [...governedMailTables().keys()];
    for (const table of [...tables, OTHER_TABLE])
      await appendChange(db, { table, rowId: table, tenantId });
    // Registering a name again and disposing of it removes the check.
    registerChangeFeedVisibilityCheck(
      MAIL_CHANGE_FEED_CHECK_NAME,
      ({ entries }) => entries.map(() => true),
    )();
    try {
      expect(await seen(member, [...tables, OTHER_TABLE])).toEqual([
        OTHER_TABLE,
      ]);
    } finally {
      ensureMailChangeFeedCheckRegistered();
    }
  });

  it('keeps entries of other tables and advances the cursor', async () => {
    const owned = await seed(owner);
    await appendChange(db, { table: OTHER_TABLE, rowId: 'other', tenantId });
    expect(await seen(member, [...ids(owned), 'other'])).toEqual(['other']);
    const response = await request(member, `_changes?since=${start}`);
    const page = (await response.json()) as { cursor: number };
    const head = await getChangesSince(db, { since: 0, denyAllTables: true });
    expect(page.cursor).toBe(head.cursor);
  });

  it('applies together with the hook of the app', async () => {
    const owned = await seed(owner);
    const open = await seed(null);
    const all = [...ids(owned), ...ids(open)];
    const dropped = open.email.id as string;
    setChangeFeedEntryVisibility(({ entry }) => entry.rowId !== dropped);
    expect(await seen(member, all)).toEqual(
      ids(open).filter((id) => id !== dropped),
    );
    // The hook alone cannot open an entry the account rules close.
    setChangeFeedEntryVisibility(() => true);
    expect(await seen(member, all)).toEqual(ids(open));
  });

  it('decides each of several concurrent requests for its own caller', async () => {
    const mine = await seed(owner);
    const theirs = await seed(member);
    await remove(mine.attachment);
    await remove(theirs.attachment);
    const all = [...ids(mine), ...ids(theirs)];
    const callers = Array.from({ length: 12 }, (_, i) =>
      i % 3 === 0 ? owner : i % 3 === 1 ? member : sharedUser,
    );
    const served = await Promise.all(callers.map((user) => seen(user, all)));
    callers.forEach((user, index) => {
      expect(served[index]).toEqual(
        user === owner ? ids(mine) : user === member ? ids(theirs) : [],
      );
    });
  });

  it('applies on both routes when the host names the caller to the handler', async () => {
    const owned = await seed(owner);
    const open = await seed(null);
    const messagesOnly = new APIGenerator(
      {
        basePath: '/api',
        resolvePrincipal: () => {
          const session = getCurrentSessionPermissionContext();
          return {
            tenantId: session?.tenantId ?? null,
            allowCrossTenant: false,
            authenticated: Boolean(session?.userId),
            userId: session?.userId ?? undefined,
            permissions: session?.permissions,
          };
        },
      },
      { db },
    ).generateHandler();
    handler = messagesOnly;
    const all = [owned.email.id as string, open.email.id as string].sort();
    expect(await seen(owner, all)).toEqual(all);
    expect(await seen(member, all)).toEqual([open.email.id]);
  });

  describe('_events', () => {
    it('applies to catch-up, for streams open at the same time', async () => {
      const mine = await seed(owner);
      const theirs = await seed(member);
      const open = await seed(null);
      await remove(mine.attachment);
      const [forOwner, forMember] = await streams(
        [owner, member],
        start,
        'marker-1',
      );
      for (const id of ids(open)) {
        expect(forOwner).toContain(id);
        expect(forMember).toContain(id);
      }
      for (const id of ids(mine)) {
        expect(forOwner).toContain(id);
        expect(forMember).not.toContain(id);
      }
      for (const id of ids(theirs)) {
        expect(forOwner).not.toContain(id);
        expect(forMember).toContain(id);
      }
    });

    it('applies to live writes and deletes, and follows a revoked grant', async () => {
      const owned = await seed(owner);
      const accountId = owned.account.id as string;
      const grant = await share(accountId, sharedUser);
      const gone = owned.attachment.id as string;
      let before = '';
      let after = '';
      const [shared, other] = await streams(
        [sharedUser, member],
        null,
        'marker-2',
        async () => {
          before = (await store(Email, { accountId, subject: 'before' }))
            .id as string;
          await remove(owned.attachment);
          // Let the stream decide the first writes under the grant.
          await new Promise((resolve) => setTimeout(resolve, 200));
          await withTenant({ tenantId }, () => grant.delete());
          after = (await store(Email, { accountId, subject: 'after' }))
            .id as string;
        },
      );
      expect(shared).toContain(before);
      expect(shared).toContain(gone);
      expect(shared).not.toContain(after);
      for (const id of [before, gone, after]) expect(other).not.toContain(id);
    });
  });

  it('decides a page in a number of calls that follows neither entries nor accounts', async () => {
    /** Database calls of one page of `sharedUser`. */
    const calls = async () => {
      let count = 0;
      const spies = (
        ['query', 'get', 'list', 'single', 'pluck', 'many', 'execute'] as const
      )
        .filter((name) => typeof db[name as keyof typeof db] === 'function')
        .map((name) => {
          const target = db as unknown as Record<
            string,
            (...args: unknown[]) => unknown
          >;
          const original = target[name];
          return vi.spyOn(target, name).mockImplementation((...args) => {
            count += 1;
            return original.apply(target, args);
          });
        });
      await withPrincipalPermissionContext(
        { ...options, tenantId, userId: sharedUser, enterTenantContext: true },
        async () => {
          count = 0;
          await getAuthorizedTenantScopedChangesSince(db, {
            since: start,
            limit: 1000,
            locals: undefined,
          });
        },
      );
      for (const spy of spies) spy.mockRestore();
      return count;
    };
    /** A private mailbox: stored rows, deleted rows, and a removed one. */
    const mailbox = async (shared: boolean) => {
      const mail = await seed(owner);
      if (shared) await share(mail.account.id as string, sharedUser);
      await remove(mail.attachment);
      const removed = await seed(owner);
      for (const row of [
        removed.attachment,
        removed.email,
        removed.folder,
        removed.account,
      ])
        await remove(row);
      return mail;
    };
    const first = await mailbox(true);
    await calls();
    const few = await calls();
    expect(few).toBeGreaterThan(0);
    for (let i = 0; i < 25; i++) {
      await store(Email, { accountId: first.account.id, subject: `m${i}` });
      await remove(
        await store(Email, { accountId: first.account.id, subject: `d${i}` }),
      );
    }
    expect(await calls()).toBe(few);
    for (let i = 0; i < 30; i++) await mailbox(i % 2 === 0);
    expect((await changes(sharedUser)).length).toBeGreaterThan(150);
    expect(await calls()).toBe(few);
  }, 60_000);
});
