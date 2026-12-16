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
  Comment,
  CommentCollection,
  Issue,
  IssueCollection,
  migrateWorkItems,
  type PullRequest,
  PullRequestCollection,
  Repository,
  RepositoryCollection,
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
    vi.restoreAllMocks();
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

  it('rejects duplicate event appends without overwriting history', async () => {
    const items = await WorkItemCollection.create({ db });
    const events = await WorkItemEventCollection.create({ db });
    const originalOwner = await inTenant(createItem);
    const alternateOwner = await inTenant(() =>
      items.create({ title: 'Alternate owner' }),
    );
    const original = {
      tenantId: tenant,
      workItemId: originalOwner.id as string,
      slug: 'event-with-explicit-key',
      context: 'test-history',
      version: 1,
      type: 'title.changed',
      actorId: 'actor-original',
      correlationId: 'request-original',
      data: JSON.stringify({ title: 'Original title' }),
    };
    const duplicate = {
      ...original,
      workItemId: alternateOwner.id as string,
      version: 2,
      type: 'body.changed',
      actorId: 'actor-replacement',
      correlationId: 'request-replacement',
      data: JSON.stringify({ body: 'Attempted replacement' }),
    };

    await expect(events.create(original)).rejects.toThrow(/tenant/i);
    await withTenant({ tenantId: other }, async () => {
      await expect(
        events.create({ ...original, tenantId: other }),
      ).rejects.toThrow(/tenant/i);
      expect(await events.list()).toEqual([]);
    });

    await inTenant(async () => {
      const first = await events.create(original);
      const id = first.id as string;
      const initialRow = await db.get('work_item_events', { id });
      expect(first).toMatchObject(original);
      expect(initialRow).toMatchObject({ slug: original.slug, version: 1 });

      await expect(events.create(duplicate)).rejects.toMatchObject({
        code: 'VALIDATION_UNIQUE_CONSTRAINT',
      });
      expect(await db.get('work_item_events', { id })).toEqual(initialRow);

      const distinct = { ...duplicate, slug: 'another-event' };
      await expect(
        db.transaction(async (tx) => {
          const scoped = await WorkItemEventCollection.create({ db: tx });
          await scoped.create(distinct);
          await scoped.create(duplicate);
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_UNIQUE_CONSTRAINT' });
      expect(await events.list()).toHaveLength(1);
      expect(await db.get('work_item_events', { id })).toEqual(initialRow);

      first.data = '{}';
      await expect(first.save()).rejects.toMatchObject({
        cause: expect.objectContaining({
          message: expect.stringMatching(/append-only/i),
        }),
      });
      await expect(first.delete()).rejects.toThrow(/append-only/i);

      const appended = await events.create(distinct);
      expect(appended.id).not.toBe(id);
      expect(appended).toMatchObject(distinct);
      expect(await events.list()).toHaveLength(2);
      expect(await db.get('work_item_events', { id })).toEqual(initialRow);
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
      comment.body = 'Updated after the ID became ambiguous';
      await comment.save();
      expect(await comments.get({ id: comment.id as string })).toMatchObject({
        pullRequestId,
        body: 'Updated after the ID became ambiguous',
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

  it('accepts explicit owner corrections on the current committed legacy comment only', async () => {
    const items = await WorkItemCollection.create({ db });
    const prs = await PullRequestCollection.create({ db });
    const comments = await CommentCollection.create({ db });
    const original = await inTenant(createItem);
    const replacement = await inTenant(() =>
      items.create({ title: 'Replacement owner' }),
    );
    const pr = await inTenant(() => prs.create({ title: 'New kind of owner' }));
    const foreign = await withTenant({ tenantId: other }, () =>
      items.create({ title: 'Foreign owner' }),
    );

    await inTenant(async () => {
      const comment = await comments.create({
        issueId: original.id as string,
        body: 'Legacy comment',
      });
      const firstRevision = comment.updated_at;
      comment.issueId = replacement.id as string;
      await expect(comment.save()).rejects.toMatchObject({
        cause: expect.objectContaining({
          message: expect.stringMatching(/issueId conflicts/i),
        }),
      });
      expect(
        await comments.get({ id: comment.id as string }, { cache: false }),
      ).toMatchObject({
        workItemId: original.id,
        updated_at: firstRevision,
      });
      comment.issueId = original.id as string;
      await comment.save();

      comment.workItemId = replacement.id as string;
      await comment.save();
      expect(await comments.get({ id: comment.id as string })).toMatchObject({
        workItemId: replacement.id,
      });

      comment.workItemId = foreign.id as string;
      await expect(comment.save()).rejects.toThrow(/tenant/i);
      expect(await comments.get({ id: comment.id as string })).toMatchObject({
        workItemId: replacement.id,
      });

      comment.workItemId = undefined;
      comment.pullRequestId = pr.id as string;
      await comment.save();
      const current = await comments.get({ id: comment.id as string });
      if (!current) throw new Error('Missing committed comment.');
      expect(current).toMatchObject({ pullRequestId: pr.id });
      current.body = 'Newer revision';
      await current.save();
      comment.pullRequestId = undefined;
      comment.workItemId = original.id as string;
      await expect(comment.save()).rejects.toMatchObject({
        code: 'RUNTIME_REVISION_CONFLICT',
      });
      expect(await comments.get({ id: comment.id as string })).toMatchObject({
        pullRequestId: pr.id,
        body: 'Newer revision',
      });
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

      vi.spyOn(Repository.prototype, 'getClient').mockResolvedValue(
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

  it('fences stale pull request commands before calling the forge and preserves fresh commands', async () => {
    const parents = await seedParents(tenant);
    const prs = await PullRequestCollection.create({ db });
    const client = {
      mergePullRequest: vi.fn(),
      markPRReady: vi.fn(),
      convertPRToDraft: vi.fn(),
      requestReview: vi.fn(),
    };
    const forge = client as unknown as Awaited<
      ReturnType<PullRequest['getClient']>
    >;
    await inTenant(async () => {
      const stale = await prs.create({
        ...parents,
        draft: false,
        number: 41,
        title: 'Stale PR',
      });
      const staleDraft = await prs.create({
        ...parents,
        draft: true,
        number: 42,
        title: 'Stale draft',
      });
      const current = await prs.get({ id: stale.id as string });
      const currentDraft = await prs.get({ id: staleDraft.id as string });
      if (!current || !currentDraft)
        throw new Error('Missing persisted pull requests.');
      current.draft = true;
      current.mergeable = false;
      currentDraft.draft = false;
      await current.save();
      await currentDraft.save();

      const staleClient = vi.spyOn(stale, 'getClient').mockResolvedValue(forge);
      const staleDraftClient = vi
        .spyOn(staleDraft, 'getClient')
        .mockResolvedValue(forge);
      const repositoryClient = vi
        .spyOn(Repository.prototype, 'getClient')
        .mockResolvedValue(forge);
      for (const mutate of [
        () => stale.merge(),
        () => stale.convertToDraft(),
        () => stale.requestReviewers(['alex']),
        () => staleDraft.markReady(),
      ]) {
        await expect(mutate()).rejects.toThrow(/revision conflict/i);
      }
      expect(staleClient).not.toHaveBeenCalled();
      expect(repositoryClient).not.toHaveBeenCalled();
      expect(staleDraftClient).not.toHaveBeenCalled();
      for (const call of Object.values(client))
        expect(call).not.toHaveBeenCalled();
      expect(await prs.get({ id: stale.id as string })).toMatchObject({
        ...parents,
        tenantId: tenant,
        state: 'open',
        draft: true,
        mergeable: false,
        merged: false,
        updated_at: current.updated_at,
      });
      expect(await prs.get({ id: staleDraft.id as string })).toMatchObject({
        ...parents,
        tenantId: tenant,
        state: 'open',
        draft: false,
        merged: false,
        updated_at: currentDraft.updated_at,
      });

      const fresh = await prs.create({ ...parents, draft: true, number: 43 });
      vi.spyOn(Repository.prototype, 'getClient').mockResolvedValue(forge);
      await fresh.markReady();
      expect((await prs.get({ id: fresh.id as string }))?.draft).toBe(false);
      await fresh.convertToDraft();
      expect((await prs.get({ id: fresh.id as string }))?.draft).toBe(true);
      await fresh.markReady();
      await fresh.requestReviewers(['alex']);
      await fresh.merge('squash');
      expect(client.markPRReady).toHaveBeenCalledTimes(2);
      expect(client.markPRReady).toHaveBeenCalledWith(43);
      expect(client.convertPRToDraft).toHaveBeenCalledExactlyOnceWith(43);
      expect(client.requestReview).toHaveBeenCalledExactlyOnceWith(43, [
        'alex',
      ]);
      expect(client.mergePullRequest).toHaveBeenCalledExactlyOnceWith(
        43,
        'squash',
      );
      expect(await prs.get({ id: fresh.id as string })).toMatchObject({
        ...parents,
        tenantId: tenant,
        draft: false,
        merged: true,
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

  it('refuses edited provider numbers and parents and resolves a changed persisted forge endpoint afresh', async () => {
    const repositories = await RepositoryCollection.create({ db });
    const items = await WorkItemCollection.create({ db });
    const closeIssue = vi.fn();
    const repositoryClient = vi
      .spyOn(Repository.prototype, 'getClient')
      .mockImplementation(async function (this: Repository) {
        return {
          closeIssue: (number: number) =>
            closeIssue(this.baseUrl || this.name, number),
        } as unknown as Awaited<ReturnType<Repository['getClient']>>;
      });
    try {
      await inTenant(async () => {
        const repo = await repositories.create({
          owner: 'forge',
          name: 'before',
        });
        const alternate = await repositories.create({
          owner: 'forge',
          name: 'other',
        });
        const issue = await items.create({
          repositoryId: repo.id as string,
          number: 17,
        });
        const originalClient = await issue.getClient();
        expect(originalClient).toBeTruthy();
        repositoryClient.mockClear();
        issue.number = 19;
        await expect(issue.close()).rejects.toThrow(/provider target differs/i);
        issue.number = 17;
        issue.repositoryId = alternate.id as string;
        await expect(issue.close()).rejects.toThrow(/provider target differs/i);
        expect(repositoryClient).not.toHaveBeenCalled();
        expect(closeIssue).not.toHaveBeenCalled();
        expect(await items.get({ id: issue.id as string })).toMatchObject({
          repositoryId: repo.id,
          number: 17,
          state: 'open',
          version: 0,
        });

        issue.repositoryId = repo.id as string;
        await db.query(
          'UPDATE repositories SET base_url = ? WHERE id = ?',
          'https://after.example',
          repo.id,
        );
        await issue.close();
        expect(closeIssue).toHaveBeenCalledExactlyOnceWith(
          'https://after.example',
          17,
        );
      });
    } finally {
      repositoryClient.mockRestore();
    }
  });

  it('checks stored repository ownership before creating or discovering issues and pull requests', async () => {
    const repositories = await RepositoryCollection.create({ db });
    const prs = await PullRequestCollection.create({ db });
    const items = await WorkItemCollection.create({ db });
    const repository = await inTenant(() =>
      repositories.create({ owner: 'forge', name: 'original' }),
    );
    const createPullRequest = vi.fn();
    const createIssue = vi.fn();
    const searchIssues = vi.fn();
    const client = vi
      .spyOn(Repository.prototype, 'getClient')
      .mockResolvedValue({
        createPullRequest,
        createIssue,
        searchIssues,
      } as unknown as Awaited<ReturnType<Repository['getClient']>>);
    try {
      repository.tenantId = other;
      await withTenant({ tenantId: other }, async () => {
        await expect(
          repository.createPullRequest({
            title: 'PR',
            headRef: 'topic',
            baseRef: 'main',
          }),
        ).rejects.toThrow(/tenant/i);
        await expect(prs.discover({ repository })).rejects.toThrow(/tenant/i);
        await expect(
          repository.createIssue({ title: 'Issue' }),
        ).rejects.toThrow(/tenant/i);
        await expect(items.discover({ repository })).rejects.toThrow(/tenant/i);
        expect(await items.list()).toEqual([]);
        expect(await prs.list()).toEqual([]);
      });
      expect(client).not.toHaveBeenCalled();
      expect(createPullRequest).not.toHaveBeenCalled();
      expect(createIssue).not.toHaveBeenCalled();
      expect(searchIssues).not.toHaveBeenCalled();
    } finally {
      client.mockRestore();
    }
  });

  it('preserves the caller transaction for a fresh forge write', async () => {
    const parents = await seedParents(tenant);
    const items = await WorkItemCollection.create({ db });
    const item = await inTenant(() => items.create({ ...parents, number: 5 }));
    const closeIssue = vi.fn();
    await inTenant(() =>
      db.transaction(async (tx) => {
        const scoped = await WorkItemCollection.create({ db: tx });
        const bound = await scoped.get({ id: item.id as string });
        if (!bound) throw new Error('Expected a transaction-bound issue.');
        vi.spyOn(Repository.prototype, 'getClient').mockResolvedValue({
          closeIssue,
        } as unknown as Awaited<ReturnType<WorkItem['getClient']>>);
        await bound.close();
      }),
    );
    expect(closeIssue).toHaveBeenCalledExactlyOnceWith(5);
    expect(
      await inTenant(() => items.get({ id: item.id as string })),
    ).toMatchObject({ state: 'closed', version: 1 });
  });

  it('keeps standalone sync a pure tenantless no-op even on a stale instance', async () => {
    const items = await WorkItemCollection.create({ db });
    const prs = await PullRequestCollection.create({ db });
    const [staleIssue, stalePR, freshIssue, freshPR] = await inTenant(
      async () => {
        const issue = await items.create({ title: 'Standalone issue' });
        const pr = await prs.create({ title: 'Standalone PR' });
        const oldIssue = await items.get({ id: issue.id as string });
        const oldPR = await prs.get({ id: pr.id as string });
        if (!oldIssue || !oldPR) throw new Error('Missing snapshots.');
        issue.title = 'New issue revision';
        pr.title = 'New PR revision';
        await issue.save();
        await pr.save();
        return [oldIssue, oldPR, issue, pr] as const;
      },
    );
    const query = vi.spyOn(db, 'query');
    const get = vi.spyOn(db, 'get');
    const transaction = vi.spyOn(db, 'transaction');
    const repositoryClient = vi.spyOn(Repository.prototype, 'getClient');
    try {
      for (const row of [staleIssue, stalePR, freshIssue, freshPR]) {
        expect(await row.sync({ force: true })).toBe(row);
      }
      await inTenant(async () => {
        expect(await staleIssue.sync()).toBe(staleIssue);
        expect(await stalePR.sync()).toBe(stalePR);
      });
      expect(query).not.toHaveBeenCalled();
      expect(get).not.toHaveBeenCalled();
      expect(transaction).not.toHaveBeenCalled();
      expect(repositoryClient).not.toHaveBeenCalled();
    } finally {
      query.mockRestore();
      get.mockRestore();
      transaction.mockRestore();
      repositoryClient.mockRestore();
    }
  });

  it('supports first local mutation with a supplied UUID without adopting an existing mirror', async () => {
    const parents = await seedParents(tenant);
    const items = await WorkItemCollection.create({ db });
    const repositoryClient = vi.spyOn(Repository.prototype, 'getClient');
    const id = randomUUID();
    const draft = new WorkItem({
      db,
      id,
      title: 'First local mutation',
      _skipLoad: true,
    });
    await draft.initialize();
    await expect(draft.close()).rejects.toThrow(/tenant/i);
    await inTenant(async () => {
      await draft.close();
      expect(await items.get({ id })).toMatchObject({
        id,
        tenantId: tenant,
        state: 'closed',
      });
      const mirror = await items.create({
        ...parents,
        number: 27,
        title: 'Mirror',
      });
      const spoof = new WorkItem({
        db,
        id: mirror.id as string,
        title: 'Detached',
        _skipLoad: true,
      });
      await spoof.initialize();
      await expect(spoof.close()).rejects.toThrow();
      expect(await items.get({ id: mirror.id as string })).toMatchObject({
        ...parents,
        number: 27,
        title: 'Mirror',
        state: 'open',
        tenantId: tenant,
      });
    });
    expect(repositoryClient).not.toHaveBeenCalled();
  });

  it('rejects a target change during the first awaited authorization read', async () => {
    const parents = await seedParents(tenant);
    const alternateProjectId = randomUUID();
    await db.query(
      'INSERT INTO projects (id, slug, tenant_id) VALUES (?, ?, ?)',
      alternateProjectId,
      alternateProjectId,
      tenant,
    );
    const items = await WorkItemCollection.create({ db });
    const issue = await inTenant(() =>
      items.create({ ...parents, number: 29 }),
    );
    const id = issue.id as string;
    const initialRevision = issue.updated_at;
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const transaction = db.transaction.bind(db);
    const interceptor = vi.spyOn(db, 'transaction').mockImplementation((run) =>
      transaction(async (tx) => {
        const read = tx.get.bind(tx);
        let paused = false;
        const spy = vi
          .spyOn(tx, 'get')
          .mockImplementation(async (table, filter) => {
            if (!paused && table === 'work_items' && filter.id === id) {
              paused = true;
              started.resolve();
              await resume.promise;
            }
            return read(table, filter);
          });
        try {
          return await run(tx);
        } finally {
          spy.mockRestore();
        }
      }),
    );
    const closeIssue = vi.fn();
    const client = vi
      .spyOn(Repository.prototype, 'getClient')
      .mockResolvedValue({ closeIssue } as unknown as Awaited<
        ReturnType<Repository['getClient']>
      >);
    try {
      const operation = inTenant(() => issue.close());
      const denied = expect(operation).rejects.toThrow(/target changed/i);
      await Promise.race([started.promise, operation]);
      issue.projectId = alternateProjectId;
      resume.resolve();
      await denied;
      expect(client).not.toHaveBeenCalled();
      expect(closeIssue).not.toHaveBeenCalled();
      expect(
        await inTenant(() => items.get({ id }, { cache: false })),
      ).toMatchObject({
        ...parents,
        id,
        number: 29,
        state: 'open',
        version: 0,
        updated_at: initialRevision,
      });
    } finally {
      resume.resolve();
      interceptor.mockRestore();
      client.mockRestore();
    }
  });

  it('retains the persisted mirror association when an ordinary save omits the repository FK', async () => {
    const parents = await seedParents(tenant);
    const items = await WorkItemCollection.create({ db });
    const client = vi.spyOn(Repository.prototype, 'getClient');
    await inTenant(async () => {
      const issue = await items.create({
        ...parents,
        number: 30,
        title: 'Stored mirror',
      });
      issue.title = 'Ordinary save';
      issue.repositoryId = undefined;
      await issue.save();
      const id = issue.id as string;
      expect(await items.get({ id }, { cache: false })).toMatchObject({
        ...parents,
        number: 30,
        title: 'Ordinary save',
        version: 0,
      });
      await expect(issue.sync({ force: true })).rejects.toThrow(
        /target differs/i,
      );
      expect(client).not.toHaveBeenCalled();
      expect(await items.get({ id }, { cache: false })).toMatchObject({
        ...parents,
        number: 30,
        title: 'Ordinary save',
        version: 0,
      });
    });
  });

  it('preserves collection natural-key upsert without allowing an explicit UUID collision', async () => {
    const items = await WorkItemCollection.create({ db });
    const { repositoryId } = await seedParents(tenant);
    const client = vi.spyOn(Repository.prototype, 'getClient');
    await inTenant(async () => {
      const local = await items.create({
        title: 'Standalone key',
        body: 'Before',
      });
      const updated = await items.getOrUpsert({
        title: 'Standalone key',
        body: 'New optional value',
      });
      expect(updated).toMatchObject({
        id: local.id,
        body: 'New optional value',
      });
      const mirror = await items.create({
        title: 'Mirror key',
        body: 'Before',
        repositoryId,
        number: 37,
      });
      const adopted = await items.getOrUpsert({
        title: 'Mirror key',
        body: 'Updated mirror',
        number: 37,
      });
      expect(adopted.id).toBe(mirror.id);
      expect(
        await items.get({ id: mirror.id as string }, { cache: false }),
      ).toMatchObject({
        repositoryId,
        number: 37,
        body: 'Updated mirror',
      });
      adopted.repositoryId = undefined;
      await expect(adopted.sync({ force: true })).rejects.toThrow(
        /target differs/i,
      );
      await expect(
        items.create({ id: mirror.id as string, title: 'Collision' }),
      ).rejects.toThrow();
      expect(await items.list()).toHaveLength(2);
      expect(
        await items.get({ id: mirror.id as string }, { cache: false }),
      ).toMatchObject({
        repositoryId,
        number: 37,
        body: 'Updated mirror',
        title: 'Mirror key',
      });
      expect(client).not.toHaveBeenCalled();
    });
  });

  it('requires a strict insert for an explicit mirror UUID even when the natural key matches', async () => {
    const parents = await seedParents(tenant);
    const items = await WorkItemCollection.create({ db });
    const prs = await PullRequestCollection.create({ db });
    const client = vi.spyOn(Repository.prototype, 'getClient');
    await inTenant(async () => {
      for (const collection of [items, prs]) {
        const input = {
          ...parents,
          number: 38,
          slug: 'explicit-mirror',
          title: 'Original mirror title',
          body: 'Original body',
        };
        const original = await collection.create(input);
        const id = original.id as string;
        const revision = original.updated_at;
        await expect(
          collection.create({
            ...input,
            id,
            title: 'Replacement title',
            body: 'Overwrite',
          }),
        ).rejects.toMatchObject({ code: 'VALIDATION_UNIQUE_CONSTRAINT' });
        expect(await collection.list()).toHaveLength(1);
        const loaded = await collection.get({ id }, { cache: false });
        expect(loaded).toMatchObject({ ...input, id, updated_at: revision });
        if (!loaded) throw new Error('Missing stored mirror.');
        loaded.body = 'Legitimate loaded update';
        await loaded.save();
        expect(await collection.get({ id }, { cache: false })).toMatchObject({
          ...input,
          id,
          body: 'Legitimate loaded update',
        });
      }
      expect(client).not.toHaveBeenCalled();
    });
  });

  it('does not retain a standalone memo after rolling back a repository detach', async () => {
    const parents = await seedParents(tenant);
    const items = await WorkItemCollection.create({ db });
    const prs = await PullRequestCollection.create({ db });
    const providerCalls = { getIssue: vi.fn(), getPullRequest: vi.fn() };
    const client = vi
      .spyOn(Repository.prototype, 'getClient')
      .mockResolvedValue(
        providerCalls as unknown as Awaited<
          ReturnType<Repository['getClient']>
        >,
      );
    await inTenant(async () => {
      for (const collection of [items, prs]) {
        const mirror = await collection.create({ ...parents, number: 39 });
        const id = mirror.id as string;
        const updated_at = mirror.updated_at;
        await expect(
          mirror.withTransaction(async () => {
            Object.assign(mirror, { repositoryId: null });
            await mirror.save();
            expect(await mirror.db.get(mirror.tableName, { id })).toMatchObject(
              {
                repository_id: null,
              },
            );
            throw new Error('abort detach');
          }),
        ).rejects.toThrow('abort detach');
        await expect(mirror.sync({ force: true })).rejects.toThrow(
          /target differs/i,
        );
        expect(await collection.get({ id }, { cache: false })).toMatchObject({
          ...parents,
          id,
          number: 39,
          updated_at,
        });

        await mirror.withTransaction(async () => {
          await mirror.save();
        });
        expect(await mirror.sync({ force: true })).toBe(mirror);
        expect(await db.get(mirror.tableName, { id })).toMatchObject({
          repository_id: null,
        });
      }
      expect(client).not.toHaveBeenCalled();
      for (const call of Object.values(providerCalls)) {
        expect(call).not.toHaveBeenCalled();
      }
    });
  });

  it('checks delayed provider responses against the original target before persisting', async () => {
    const parents = await seedParents(tenant);
    const items = await WorkItemCollection.create({ db });
    const prs = await PullRequestCollection.create({ db });
    const remote = {
      id: 'id-from-provider',
      title: 'Provider title',
      body: 'Provider body',
      state: 'closed',
      author: { login: 'actor' },
      labels: [],
      assignees: [],
      commentsCount: 0,
      headRef: 'head',
      baseRef: 'base',
      merged: false,
      mergeable: true,
      draft: false,
    };

    await inTenant(async () => {
      const issue = await items.create({
        ...parents,
        number: 31,
        title: 'Stored issue',
      });
      const pr = await prs.create({
        ...parents,
        number: 32,
        title: 'Stored PR',
      });
      const closing = await items.create({
        ...parents,
        number: 33,
        title: 'Stored close target',
      });
      for (const scenario of [
        {
          row: issue,
          method: 'getIssue',
          run: () => issue.sync({ force: true }),
          edit: () => {
            issue.repositoryId = undefined;
          },
          collection: items,
        },
        {
          row: pr,
          method: 'getPullRequest',
          run: () => pr.sync({ force: true }),
          edit: () => {
            pr.projectId = undefined;
          },
          collection: prs,
        },
        {
          row: closing,
          method: 'closeIssue',
          run: () => closing.close(),
          edit: () => {
            closing.number = 34;
          },
          collection: items,
        },
      ]) {
        const started = Promise.withResolvers<void>();
        const finish = Promise.withResolvers<typeof remote>();
        const sdk = vi.fn(() => {
          started.resolve();
          return finish.promise;
        });
        const client = vi
          .spyOn(Repository.prototype, 'getClient')
          .mockResolvedValue({ [scenario.method]: sdk } as unknown as Awaited<
            ReturnType<Repository['getClient']>
          >);
        try {
          const { id, number, title, updated_at } = scenario.row;
          const operation = scenario.run();
          const denied = expect(operation).rejects.toThrow(/target changed/i);
          await Promise.race([started.promise, operation]);
          scenario.edit();
          finish.resolve(remote);
          await denied;
          expect(sdk).toHaveBeenCalledExactlyOnceWith(number);
          expect(
            await scenario.collection.get(
              { id: id as string },
              { cache: false },
            ),
          ).toMatchObject({
            ...parents,
            id,
            number,
            title,
            state: 'open',
            tenantId: tenant,
            updated_at,
            ...('version' in scenario.row ? { version: 0 } : {}),
          });
        } finally {
          finish.resolve(remote);
          client.mockRestore();
        }
      }
    });
  });

  it('rejects detaching persisted mirror targets before any local or forge mutation', async () => {
    const parents = await seedParents(tenant);
    const items = await WorkItemCollection.create({ db });
    const prs = await PullRequestCollection.create({ db });
    const comments = await CommentCollection.create({ db });
    const sdk = {
      closeIssue: vi.fn(),
      addComment: vi.fn(),
      listComments: vi.fn(),
      mergePullRequest: vi.fn(),
      getIssue: vi.fn(),
      getPullRequest: vi.fn(),
    };
    const repositoryClient = vi
      .spyOn(Repository.prototype, 'getClient')
      .mockResolvedValue(
        sdk as unknown as Awaited<ReturnType<Repository['getClient']>>,
      );
    await inTenant(async () => {
      const issue = await items.create({ ...parents, number: 14 });
      const pr = await prs.create({ ...parents, number: 15 });
      issue.repositoryId = undefined;
      pr.repositoryId = undefined;
      for (const action of [
        () => issue.close(),
        () => issue.addComment('Do not add'),
        () => issue.incorporateFeedback({ apply: true }),
        () => pr.merge(),
        () => issue.sync({ force: true }),
        () => pr.sync({ force: true }),
      ]) {
        await expect(action()).rejects.toThrow(/target differs/i);
      }
      issue.lastSyncedAt = new Date();
      pr.lastSyncedAt = new Date();
      expect(await issue.sync()).toBe(issue);
      expect(await pr.sync()).toBe(pr);
      expect(repositoryClient).not.toHaveBeenCalled();
      for (const call of Object.values(sdk))
        expect(call).not.toHaveBeenCalled();
      expect(await items.get({ id: issue.id as string })).toMatchObject({
        ...parents,
        tenantId: tenant,
        state: 'open',
        version: 0,
        commentsCount: 0,
      });
      expect(await prs.get({ id: pr.id as string })).toMatchObject({
        ...parents,
        tenantId: tenant,
        state: 'open',
        merged: false,
      });
      expect(await comments.list()).toEqual([]);
    });
  });

  it('uses the persisted standalone path inside a caller transaction and rolls it back', async () => {
    const items = await WorkItemCollection.create({ db });
    const item = await inTenant(createItem);
    const repositoryClient = vi.spyOn(Repository.prototype, 'getClient');
    const id = item.id as string;
    await inTenant(async () => {
      await expect(
        db.transaction(async (tx) => {
          const scoped = await WorkItemCollection.create({ db: tx });
          const bound = await scoped.get({ id });
          if (!bound) throw new Error('Missing standalone work item.');
          await bound.close();
          expect(await scoped.get({ id }, { cache: false })).toMatchObject({
            state: 'closed',
          });
          throw new Error('rollback standalone action');
        }),
      ).rejects.toThrow('rollback standalone action');
      expect(await items.get({ id }, { cache: false })).toMatchObject({
        state: 'open',
        tenantId: tenant,
      });
    });
    expect(repositoryClient).not.toHaveBeenCalled();
  });

  it.each([
    'object',
    'caller',
  ] as const)('rechecks inferred comment ownership after a successful save inside a rolled-back %s transaction', async (owner) => {
    const item = await inTenant(createItem);
    const prs = await PullRequestCollection.create({ db });
    const comments = await CommentCollection.create({ db });
    const legacyId = item.id as string;
    await inTenant(async () => {
      const comment = new Comment({
        db,
        issueId: legacyId,
        body: 'provisional',
      });
      await comment.initialize();
      const saveThenAbort = async (bound: Comment) => {
        await bound.save();
        expect(bound.workItemId).toBe(legacyId);
        throw new Error('rollback after successful comment');
      };
      const attempt =
        owner === 'object'
          ? comment.withTransaction(saveThenAbort)
          : db.transaction((tx) => comment.withDatabase(tx, saveThenAbort));
      await expect(attempt).rejects.toThrow(
        'rollback after successful comment',
      );
      expect(await comments.list()).toEqual([]);
      await prs.create({ id: legacyId, title: 'Newly ambiguous' });
      await expect(comment.save()).rejects.toMatchObject({
        cause: expect.objectContaining({
          message: expect.stringMatching(/ambiguous/i),
        }),
      });
      expect(await comments.list()).toEqual([]);
      expect(
        await comments.create({ issueId: legacyId, workItemId: legacyId }),
      ).toMatchObject({ workItemId: legacyId });
    });
  });

  it.each([
    'owner',
    'alias',
  ] as const)('rejects a pending comment %s change during owner validation and can retry', async (change) => {
    const items = await WorkItemCollection.create({ db });
    const comments = await CommentCollection.create({ db });
    await inTenant(async () => {
      const first = await items.create({ title: 'Comment owner A' });
      const second = await items.create({ title: 'Comment owner B' });
      const firstId = first.id as string;
      const secondId = second.id as string;
      const comment = await comments.create({
        workItemId: firstId,
        body: 'Original text',
      });
      const id = comment.id as string;
      const updated_at = comment.updated_at;
      const started = Promise.withResolvers<void>();
      const resume = Promise.withResolvers<void>();
      const query = db.query.bind(db);
      let paused = false;
      const interceptor = vi
        .spyOn(db, 'query')
        .mockImplementation(async (sql, ...params) => {
          if (
            !paused &&
            sql.includes('SELECT id FROM work_items') &&
            params[0] === firstId
          ) {
            paused = true;
            started.resolve();
            await resume.promise;
          }
          return query(sql, ...params);
        });

      comment.issueId = firstId;
      comment.body = 'New text';
      const write = comment.save();
      const denied = expect(write).rejects.toThrow(
        /owner changed during save/i,
      );
      try {
        await Promise.race([started.promise, write]);
        if (change === 'owner') comment.workItemId = secondId;
        else comment.issueId = secondId;
        resume.resolve();
        await denied;
        expect(await comments.get({ id }, { cache: false })).toMatchObject({
          workItemId: firstId,
          body: 'Original text',
          updated_at,
        });
        comment.issueId = firstId;
        await comment.save();
        const updated = await comments.get({ id }, { cache: false });
        expect(updated).toMatchObject({
          workItemId: firstId,
          body: 'New text',
        });
        expect(updated?.updated_at).not.toEqual(updated_at);
      } finally {
        resume.resolve();
        interceptor.mockRestore();
      }
    });
  });

  it.skipIf(type !== 'sqlite')(
    're-resolves an inferred legacy comment owner after a failed save',
    async () => {
      const item = await inTenant(createItem);
      const prs = await PullRequestCollection.create({ db });
      const comments = await CommentCollection.create({ db });
      await db.query(`CREATE TRIGGER fail_test_comment BEFORE INSERT ON work_item_comments
      WHEN NEW.body = 'reject write' BEGIN SELECT RAISE(ABORT, 'test insertion failed'); END`);
      await inTenant(async () => {
        const comment = new Comment({
          db,
          issueId: item.id as string,
          body: 'reject write',
        });
        await comment.initialize();
        await expect(comment.save()).rejects.toThrow();
        expect(comment.workItemId).toBeUndefined();
        expect(comment.pullRequestId).toBeUndefined();
        await prs.create({ id: item.id as string, title: 'Now ambiguous' });
        comment.body = 'try again';
        await expect(comment.save()).rejects.toMatchObject({
          cause: expect.objectContaining({
            message: expect.stringMatching(/ambiguous/i),
          }),
        });
        expect(await comments.list()).toEqual([]);
      });
    },
  );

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

  it.skipIf(type !== 'sqlite')(
    'requires exact archive disposition for malformed known-tenant text rows',
    async () => {
      await legacyTables();
      const discriminators = ['', ' @unknown/legacy:Issue '];
      for (const [index, discriminator] of discriminators.entries()) {
        const id = `legacy-text-${index}`;
        await db.query(
          'INSERT INTO issues (id, slug, _meta_type, tenant_id) VALUES (?, ?, ?, ?)',
          id,
          id,
          discriminator,
          tenant,
        );
      }
      await expect(migrateWorkItems(db)).rejects.toThrow(
        /unclassified legacy discussion/i,
      );
      await expect(
        migrateWorkItems(db, {
          archiveDiscriminators: ['', '@unknown/legacy:Issue'],
        }),
      ).rejects.toThrow(/unclassified legacy discussion/i);
      expect(
        await migrateWorkItems(db, { archiveDiscriminators: discriminators }),
      ).toMatchObject({
        ran: true,
        result: { workItems: 0, archivedDiscussions: 2 },
      });
      expect(
        (await db.query('SELECT _meta_type FROM issues ORDER BY id')).rows,
      ).toEqual(discriminators.map((_meta_type) => ({ _meta_type })));
    },
  );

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
