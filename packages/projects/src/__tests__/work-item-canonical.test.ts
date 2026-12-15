import { randomUUID } from 'node:crypto';
import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CommentCollection,
  Issue,
  IssueCollection,
  migrateWorkItems,
  PullRequestCollection,
  WorkItem,
  WorkItemCollection,
  WorkItemEventCollection,
  WorkItemOriginCollection,
  WorkItemWatchCollection,
} from '../index';

const classes = [
  'Repository',
  'Project',
  'WorkItem',
  'PullRequest',
  'Comment',
  'WorkItemOrigin',
  'WorkItemEvent',
  'WorkItemWatch',
].map((name) => `@happyvertical/smrt-projects:${name}`);

describe.each([
  'sqlite',
  'duckdb',
  'pglite',
] as const)('canonical work items (%s)', (type) => {
  let db: DatabaseInterface;
  const tenant = randomUUID();
  const other = randomUUID();
  const inTenant = <T>(run: () => Promise<T>) =>
    withTenant({ tenantId: tenant }, run);

  beforeEach(async () => {
    db = await getTestDatabase({ type, url: ':memory:', classes });
    enableTenancy();
  });

  afterEach(async () => {
    disableTenancy();
    await db?.close?.();
  });

  async function createItem() {
    const collection = await WorkItemCollection.create({ db });
    return (
      await collection.create({ tenantId: tenant, title: 'Follow up' })
    ).save();
  }

  it('shares its identity with Issue and rejects tenantless or cross-tenant access', async () => {
    expect(Issue).toBe(WorkItem);
    expect(IssueCollection).toBe(WorkItemCollection);
    expect(
      ObjectRegistry.getClassByQualifiedName(
        '@happyvertical/smrt-projects:Issue',
      )?.qualifiedName,
    ).toBe('@happyvertical/smrt-projects:WorkItem');

    const items = await WorkItemCollection.create({ db });
    await expect(
      items.create({ title: 'No active tenant' }).then((item) => item.save()),
    ).rejects.toThrow(/tenant/i);
    const item = await inTenant(createItem);
    expect(item.projectId).toBeFalsy();
    expect(item.version).toBe(0);
    expect(
      await inTenant(() => items.get({ id: item.id as string })),
    ).toMatchObject({ id: item.id });
    await withTenant({ tenantId: other }, async () => {
      expect(await items.get({ id: item.id as string })).toBeNull();
      expect(await items.list()).toEqual([]);
    });
  });

  it('advances a checked version and rolls back item and events together', async () => {
    const item = await inTenant(createItem);
    const id = item.id as string;
    const mutation = (abort: boolean) =>
      inTenant(() =>
        db.transaction(async (tx) => {
          const items = await WorkItemCollection.create({ db: tx });
          expect(
            await items.getForMutation({
              tenantId: other,
              id,
              expectedVersion: 0,
            }),
          ).toBeNull();
          const locked = await items.getForMutation({
            tenantId: tenant,
            id,
            expectedVersion: 0,
          });
          expect(locked?.version).toBe(1);
          if (!locked) throw new Error('Expected existing item');
          locked.title = 'Changed';
          await locked.save();
          const events = await WorkItemEventCollection.create({ db: tx });
          await events.create({
            tenantId: tenant,
            workItemId: id,
            version: 1,
            type: 'title.changed',
          });
          if (abort) throw new Error('abort transaction');
        }),
      );
    await expect(mutation(true)).rejects.toThrow('abort transaction');
    const items = await WorkItemCollection.create({ db });
    const events = await WorkItemEventCollection.create({ db });
    await inTenant(async () => {
      expect(await items.get({ id })).toMatchObject({
        version: 0,
        title: 'Follow up',
      });
      expect(await events.list()).toEqual([]);
    });
    await mutation(false);
    await inTenant(async () => {
      await db.transaction(async (tx) => {
        const scoped = await WorkItemCollection.create({ db: tx });
        expect(
          await scoped.getForMutation({
            tenantId: tenant,
            id,
            expectedVersion: 0,
          }),
        ).toBeNull();
      });
      expect(await items.get({ id })).toMatchObject({
        version: 1,
        title: 'Changed',
      });
      expect(() => {
        item.id = randomUUID();
      }).toThrow(/immutable/);
      item.title = 'Stale issue write';
      await expect(item.save()).rejects.toThrow(/revision conflict/i);
      const [event] = await events.list();
      expect(event).toMatchObject({ version: 1, type: 'title.changed' });
      await expect(event.save()).rejects.toMatchObject({
        cause: expect.objectContaining({
          message: expect.stringMatching(/append-only/),
        }),
      });
    });
  });

  it('guards child ownership and preserves opaque origin identifiers', async () => {
    const item = await inTenant(createItem);
    const workItemId = item.id as string;
    const key = {
      tenantId: tenant,
      connectionId: 'forge/0002',
      sourceType: 'gitHub',
      externalId: 'NODE:#001/é',
    };
    const origins = await WorkItemOriginCollection.create({ db });
    const watches = await WorkItemWatchCollection.create({ db });
    const items = await WorkItemCollection.create({ db });
    await inTenant(async () => {
      await (await origins.create({ ...key, workItemId })).save();
      expect(await items.findByOrigin(key)).toMatchObject({ id: item.id });
      expect(
        await items.findByOrigin({
          ...key,
          externalId: key.externalId.toLowerCase(),
        }),
      ).toBeNull();
      await (
        await watches.create({
          tenantId: tenant,
          workItemId,
          watcherId: 'profile:1',
        })
      ).save();
      expect(await watches.list()).toHaveLength(1);
      await expect(
        origins.create({ ...key, externalId: '', workItemId }),
      ).rejects.toMatchObject({
        cause: expect.objectContaining({
          message: expect.stringMatching(/external id/),
        }),
      });
    });
    await withTenant({ tenantId: other }, async () => {
      await expect(
        watches.create({ tenantId: other, workItemId, watcherId: 'profile:2' }),
      ).rejects.toThrow(/tenant/);
      expect(await origins.list()).toEqual([]);
    });
  });

  async function legacyTables() {
    const idType = type === 'sqlite' ? 'TEXT' : 'UUID';
    await db.query(`CREATE TABLE issues (
       id ${idType} PRIMARY KEY, slug TEXT NOT NULL, context TEXT NOT NULL DEFAULT '',
       _meta_type TEXT NOT NULL, tenant_id ${idType}, project_id ${idType},
       repository_id ${idType}, title TEXT, node_id TEXT, number INTEGER, head_ref TEXT
    )`);
    await db.query(`CREATE TABLE comments (
       id ${idType} PRIMARY KEY, slug TEXT NOT NULL, context TEXT NOT NULL DEFAULT '',
       issue_id ${idType}, tenant_id ${idType}, comment_id TEXT, body TEXT
    )`);
  }

  it('rolls back earlier migrated rows when a later canonical key conflicts', async () => {
    await legacyTables();
    const firstId = '00000000-0000-4000-8000-000000000001';
    const conflictId = '00000000-0000-4000-8000-000000000002';
    for (const id of [firstId, conflictId]) {
      await db.query(
        'INSERT INTO issues (id, slug, _meta_type, tenant_id) VALUES (?, ?, ?, ?)',
        id,
        id,
        '@happyvertical/smrt-projects:Issue',
        tenant,
      );
    }
    await db.query(
      'INSERT INTO work_items (id, slug, tenant_id) VALUES (?, ?, ?)',
      conflictId,
      'already canonical',
      tenant,
    );

    await expect(migrateWorkItems(db)).rejects.toThrow();
    expect(
      (await db.query('SELECT id FROM work_items WHERE id = ?', firstId)).rows,
    ).toHaveLength(0);
    expect((await db.query('SELECT id FROM issues')).rows).toHaveLength(2);
    // The original conflict is still present, so the next attempt must fail
    // again rather than report that the failed migration already completed.
    await expect(migrateWorkItems(db)).rejects.toThrow();
  });

  it('migrates only evidenced tenants and exact types and keeps legacy PR comments distinct', async () => {
    await legacyTables();
    const projectId = randomUUID();
    await db.query(
      'INSERT INTO projects (id, slug, tenant_id) VALUES (?, ?, ?)',
      projectId,
      'legacy-project',
      tenant,
    );
    const ids = {
      issue: randomUUID(),
      pr: randomUUID(),
      unresolved: randomUUID(),
      foreign: randomUUID(),
      conflict: randomUUID(),
      issueComment: randomUUID(),
      prComment: randomUUID(),
      privateComment: randomUUID(),
    };
    const prefix = '@happyvertical/smrt-projects:';
    for (const [id, discriminator, tenantId, project] of [
      [ids.issue, `${prefix}Issue`, null, projectId],
      [ids.pr, `${prefix}PullRequest`, tenant, null],
      [ids.unresolved, `${prefix}Issue`, null, null],
      [ids.foreign, '@foreign/package:PullRequest', tenant, null],
      [ids.conflict, `${prefix}Issue`, other, projectId],
    ]) {
      await db.query(
        'INSERT INTO issues (id, slug, _meta_type, tenant_id, project_id, title, node_id, number, head_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id,
        id,
        discriminator,
        tenantId,
        project,
        'legacy title',
        'Opaque:001',
        19,
        'topic',
      );
    }
    for (const [id, parent] of [
      [ids.issueComment, ids.issue],
      [ids.prComment, ids.pr],
      [ids.privateComment, ids.unresolved],
    ]) {
      await db.query(
        'INSERT INTO comments (id, slug, issue_id, comment_id, body) VALUES (?, ?, ?, ?, ?)',
        id,
        id,
        parent,
        'Comment-opaque',
        'archived text',
      );
    }
    expect(await migrateWorkItems(db)).toEqual({
      ran: true,
      result: {
        workItems: 1,
        pullRequests: 1,
        comments: 2,
        archivedDiscussions: 3,
        archivedComments: 1,
      },
    });
    expect(await migrateWorkItems(db)).toEqual({ ran: false, result: null });
    expect((await db.query('SELECT id FROM issues')).rows).toHaveLength(5);
    expect((await db.query('SELECT id FROM comments')).rows).toHaveLength(3);

    const items = await WorkItemCollection.create({ db });
    const prs = await PullRequestCollection.create({ db });
    const comments = await CommentCollection.create({ db });
    await inTenant(async () => {
      expect(await items.list()).toMatchObject([
        { id: ids.issue, nodeId: 'Opaque:001', projectId },
      ]);
      expect(await prs.list()).toMatchObject([
        { id: ids.pr, headRef: 'topic' },
      ]);
      const itemComment = await comments.get({ id: ids.issueComment });
      const prComment = await comments.get({ id: ids.prComment });
      expect(itemComment?.issueId).toBe(ids.issue);
      expect(prComment?.issueId).toBe(ids.pr);
      expect(await itemComment?.loadRelated('issueId')).toMatchObject({
        id: ids.issue,
      });
      expect(await prComment?.loadRelated('issueId')).toMatchObject({
        id: ids.pr,
      });
      expect(await comments.get({ id: ids.privateComment })).toBeNull();
      expect(await items.get({ id: ids.unresolved })).toBeNull();
    });
  });
});
