import { randomUUID } from 'node:crypto';
import {
  getTestDatabase,
  ObjectRegistry,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { snapshotObjectRegistryState } from '../../../core/src/test-utils.js';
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

  async function seedParents(owner: string) {
    const projectId = randomUUID();
    const repositoryId = randomUUID();
    await db.query(
      'INSERT INTO projects (id, slug, tenant_id) VALUES (?, ?, ?)',
      projectId,
      projectId,
      owner,
    );
    await db.query(
      'INSERT INTO repositories (id, slug, tenant_id) VALUES (?, ?, ?)',
      repositoryId,
      repositoryId,
      owner,
    );
    return { projectId, repositoryId };
  }

  it('requires tenant-proven pull request parents and rolls back rejected writes', async () => {
    const own = await seedParents(tenant);
    const foreign = await seedParents(other);
    const prs = await PullRequestCollection.create({ db });
    await expect(prs.create({ ...own, tenantId: tenant })).rejects.toThrow(
      /tenant/i,
    );
    await inTenant(async () => {
      await expect(prs.create({ ...own, tenantId: other })).rejects.toThrow(
        /tenant/i,
      );
      for (const links of [
        { ...own, repositoryId: foreign.repositoryId },
        { ...own, projectId: foreign.projectId },
      ]) {
        await expect(prs.create(links)).rejects.toThrow(/tenant/i);
      }
      const created = await prs.create({ ...own, title: 'Owned pull request' });
      created.repositoryId = foreign.repositoryId;
      await expect(created.save()).rejects.toThrow(/tenant/i);
      await expect(
        db.transaction(async (tx) => {
          const scoped = await PullRequestCollection.create({ db: tx });
          await scoped.create({ ...own, title: 'Transaction must roll back' });
          await scoped.create(foreign);
        }),
      ).rejects.toThrow(/tenant/i);
      expect(await prs.list()).toMatchObject([
        { ...own, id: created.id, tenantId: tenant },
      ]);
      expect(await prs.findGlobal()).toEqual([]);
    });
    await withTenant({ tenantId: other }, async () =>
      expect(await prs.list()).toEqual([]),
    );
  });

  it('resolves legacy comments to tenant-proven owners and refuses ambiguous or conflicting links', async () => {
    const items = await WorkItemCollection.create({ db });
    const prs = await PullRequestCollection.create({ db });
    const comments = await CommentCollection.create({ db });
    const item = await inTenant(createItem);
    const pr = await inTenant(() => prs.create({ title: 'A PR' }));
    const itemId = item.id as string;
    const pullRequestId = pr.id as string;
    await inTenant(async () => {
      expect(await comments.create({ issueId: itemId })).toMatchObject({
        workItemId: itemId,
      });
      const comment = await comments.create({ issueId: pullRequestId });
      expect(comment).toMatchObject({ pullRequestId });
      expect(await comment.loadRelated('issueId')).toMatchObject({
        id: pullRequestId,
      });
      comment.body = 'Updated';
      await comment.save();
      expect(await comments.get({ id: comment.id as string })).toMatchObject({
        pullRequestId,
        body: 'Updated',
      });
      await expect(
        comments.create({ issueId: itemId, pullRequestId }),
      ).rejects.toThrow();
      await items.create({
        id: pullRequestId,
        title: 'Same UUID, separate record type',
      });
      await expect(
        comments.create({ issueId: pullRequestId }),
      ).rejects.toThrow();
      expect(
        await comments.create({ issueId: pullRequestId, pullRequestId }),
      ).toMatchObject({ pullRequestId });
    });
    await withTenant({ tenantId: other }, async () => {
      await expect(comments.create({ issueId: itemId })).rejects.toThrow(
        /tenant/i,
      );
      await expect(comments.create({ issueId: pullRequestId })).rejects.toThrow(
        /tenant/i,
      );
    });
  });

  it('fences stale issue commands before reaching the forge and rolls back a failed provider attempt', async () => {
    const { repositoryId } = await seedParents(tenant);
    const items = await WorkItemCollection.create({ db });
    const comments = await CommentCollection.create({ db });
    await inTenant(async () => {
      const stale = await items.create({
        repositoryId,
        title: 'Old title',
        body: 'Old body',
        originalBody: 'Original',
        synthesisCount: 1,
      });
      const fresh = await items.get({ id: stale.id as string });
      if (!fresh) throw new Error('Missing persisted work item.');
      fresh.title = 'Current title';
      await fresh.save();
      const client = {
        closeIssue: vi.fn(),
        assignIssue: vi.fn(),
        addLabels: vi.fn(),
        removeLabel: vi.fn(),
        updateIssue: vi.fn(),
        addComment: vi.fn(),
      };
      const clientForStale = vi
        .spyOn(stale, 'getClient')
        .mockResolvedValue(
          client as unknown as Awaited<ReturnType<WorkItem['getClient']>>,
        );
      for (const mutate of [
        () => stale.close(),
        () => stale.assign(['sam']),
        () => stale.addLabels(['bug']),
        () => stale.removeLabel('bug'),
        () => stale.incorporateFeedback({ apply: true }),
        () => stale.rollback(),
        () => stale.addComment('Do not send'),
      ]) {
        await expect(mutate()).rejects.toThrow(/revision conflict/i);
      }
      expect(clientForStale).not.toHaveBeenCalled();
      for (const call of Object.values(client))
        expect(call).not.toHaveBeenCalled();
      expect(await items.get({ id: stale.id as string })).toMatchObject({
        title: 'Current title',
        body: 'Old body',
        version: 0,
        state: 'open',
        labels: [],
        assignees: [],
      });
      expect(await comments.list()).toEqual([]);

      vi.spyOn(fresh, 'getClient').mockResolvedValue(
        client as unknown as Awaited<ReturnType<WorkItem['getClient']>>,
      );
      client.closeIssue.mockRejectedValueOnce(new Error('Forge unavailable'));
      await expect(fresh.close()).rejects.toThrow('Forge unavailable');
      expect(await items.get({ id: stale.id as string })).toMatchObject({
        version: 0,
        state: 'open',
      });
      await fresh.close();
      expect(client.closeIssue).toHaveBeenCalledTimes(2);
      expect(await items.get({ id: stale.id as string })).toMatchObject({
        version: 1,
        state: 'closed',
      });
    });
  });

  it('fences the stored discussion tenant even without generic tenant interceptors', async () => {
    const initialParents = await seedParents(tenant);
    const foreignParents = await seedParents(other);
    const items = await WorkItemCollection.create({ db });
    const prs = await PullRequestCollection.create({ db });
    const item = await inTenant(() => items.create(initialParents));
    const pr = await inTenant(() => prs.create(initialParents));
    const clientForItem = vi.spyOn(item, 'getClient');
    disableTenancy();
    try {
      await withTenant({ tenantId: other }, async () => {
        Object.assign(item, foreignParents, { tenantId: other });
        Object.assign(pr, foreignParents, { tenantId: other });
        await expect(item.close()).rejects.toThrow(
          /stored discussion does not belong/i,
        );
        await expect(pr.save()).rejects.toThrow(
          /stored discussion does not belong/i,
        );
      });
    } finally {
      enableTenancy();
    }
    expect(clientForItem).not.toHaveBeenCalled();
    await inTenant(async () => {
      expect(await items.get({ id: item.id as string })).toMatchObject({
        ...initialParents,
        tenantId: tenant,
        state: 'open',
        version: 0,
      });
      expect(await prs.get({ id: pr.id as string })).toMatchObject({
        ...initialParents,
        tenantId: tenant,
        state: 'open',
      });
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

  it('preserves explicitly mapped #4931 replacement rows and stops for an unclassified evidenced row', async () => {
    await legacyTables();
    const restore = snapshotObjectRegistryState();
    let issueType: string;
    let pullRequestType: string;
    try {
      ObjectRegistry.clear();
      const legacyIssue = class Issue extends SmrtObject {};
      const legacyPR = class PullRequest extends legacyIssue {};
      smrt({ packageName: '@legacy/projects', tableStrategy: 'sti' })(
        legacyIssue,
      );
      smrt({ packageName: '@legacy/projects' })(legacyPR);
      const issueReplacement = class Issue extends legacyIssue {};
      const prReplacement = class PullRequest extends legacyPR {};
      smrt({ packageName: '@local/issue4931-projects', replaceParent: true })(
        issueReplacement,
      );
      smrt({ packageName: '@local/issue4931-projects', replaceParent: true })(
        prReplacement,
      );
      const issueQualified =
        ObjectRegistry.getClassByConstructor(issueReplacement)?.qualifiedName;
      const prQualified =
        ObjectRegistry.getClassByConstructor(prReplacement)?.qualifiedName;
      expect(issueQualified).toBe('@local/issue4931-projects:Issue');
      expect(prQualified).toBe('@local/issue4931-projects:PullRequest');
      if (!issueQualified || !prQualified)
        throw new Error('Missing registered legacy replacements.');
      issueType = issueQualified;
      pullRequestType = prQualified;
    } finally {
      restore();
    }
    const issueId = randomUUID();
    const pullRequestId = randomUUID();
    const commentId = randomUUID();
    for (const [id, discriminator] of [
      [issueId, issueType],
      [pullRequestId, pullRequestType],
    ]) {
      await db.query(
        'INSERT INTO issues (id, slug, _meta_type, tenant_id, title, node_id) VALUES (?, ?, ?, ?, ?, ?)',
        id,
        id,
        discriminator,
        tenant,
        'Preserve history',
        'opaque-provider-id',
      );
    }
    await db.query(
      'INSERT INTO comments (id, slug, issue_id, body) VALUES (?, ?, ?, ?)',
      commentId,
      commentId,
      pullRequestId,
      'Preserve the PR comment',
    );

    await expect(migrateWorkItems(db)).rejects.toThrow(
      /unclassified legacy discussion.*legacyReplacements/i,
    );
    await expect(
      migrateWorkItems(db, {
        legacyReplacements: { [issueType]: 'PullRequest' },
      }),
    ).rejects.toThrow(/invalid legacy/i);
    expect(await db.query('SELECT id FROM work_items')).toMatchObject({
      rows: [],
    });

    expect(
      await migrateWorkItems(db, {
        legacyReplacements: {
          [issueType]: 'Issue',
          [pullRequestType]: 'PullRequest',
        },
      }),
    ).toMatchObject({
      ran: true,
      result: { workItems: 1, pullRequests: 1, comments: 1 },
    });
    const items = await WorkItemCollection.create({ db });
    const prs = await PullRequestCollection.create({ db });
    const comments = await CommentCollection.create({ db });
    await inTenant(async () => {
      expect(await items.get({ id: issueId })).toMatchObject({
        id: issueId,
        nodeId: 'opaque-provider-id',
      });
      expect(await prs.get({ id: pullRequestId })).toMatchObject({
        id: pullRequestId,
        title: 'Preserve history',
      });
      expect(await comments.get({ id: commentId })).toMatchObject({
        pullRequestId,
        body: 'Preserve the PR comment',
      });
    });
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
    await expect(migrateWorkItems(db)).rejects.toThrow(
      /unclassified legacy discussion/i,
    );
    expect(
      await migrateWorkItems(db, {
        archiveDiscriminators: ['@foreign/package:PullRequest'],
      }),
    ).toEqual({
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
