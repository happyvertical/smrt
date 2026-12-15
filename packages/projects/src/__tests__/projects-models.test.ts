/**
 * Behavioural coverage for the smrt-projects models (Issue / PullRequest /
 * Repository / Project).
 *
 * Real in-memory SQLite, no DB mocking, per `.claude/rules/testing.md`. The
 * external provider SDKs (`@happyvertical/repos`, `@happyvertical/projects`) are
 * mocked so `getClient()`'s token-resolution + client-construction path runs
 * without a network call; the returned client is a hand-rolled fake exposing
 * only the methods each test exercises. AI methods (`is()` / `do()`) are spied
 * per-instance so no real model call is made.
 *
 * Comment/Label models are deliberately never loaded here (getComments/addComment
 * are spied or unused), matching `issue-prompt-integration.test.ts`.
 */

import { getProject } from '@happyvertical/projects';
import { getRepository } from '@happyvertical/repos';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  getTenantId,
  withSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IssueCollection } from '../collections/Issues';
import { ProjectCollection } from '../collections/Projects';
import { PullRequestCollection } from '../collections/PullRequests';
import { RepositoryCollection } from '../collections/Repositories';
import { Issue } from '../models/Issue';
import { Project } from '../models/Project';
import { PullRequest } from '../models/PullRequest';
import { Repository } from '../models/Repository';
import { withRepositoryClient } from '../repository-client-scope';

vi.mock('@happyvertical/repos', () => ({ getRepository: vi.fn() }));
vi.mock('@happyvertical/projects', () => ({ getProject: vi.fn() }));

const TOKEN_KEY = 'SMRT_PROJECTS_TEST_TOKEN';
const MISSING_KEY = 'SMRT_PROJECTS_DEFINITELY_MISSING_TOKEN';

/** SDK-shaped issue/PR record returned by the provider client. */
function sdkIssue(over: Record<string, any> = {}): any {
  return {
    number: 1,
    id: 'node-1',
    title: 'Synced title',
    body: 'Synced body',
    state: 'open',
    author: { login: 'octocat' },
    labels: [{ name: 'bug' }],
    assignees: [{ login: 'octocat' }],
    commentsCount: 2,
    ...over,
  };
}

function sdkPr(over: Record<string, any> = {}): any {
  return {
    ...sdkIssue(over),
    headRef: 'feature',
    baseRef: 'main',
    merged: false,
    mergedAt: null,
    mergeable: true,
    draft: false,
    ...over,
  };
}

/** A fake provider repository client (`IRepository`). */
function repoClient(over: Record<string, any> = {}): any {
  return {
    getRepository: vi.fn(async () => ({
      owner: 'acme',
      name: 'widgets',
      description: 'desc',
      defaultBranch: 'main',
      isPrivate: true,
    })),
    getIssue: vi.fn(async () => sdkIssue()),
    getPullRequest: vi.fn(async () => sdkPr()),
    searchIssues: vi.fn(async () => []),
    createIssue: vi.fn(async () => sdkIssue({ number: 7, id: 'new-issue' })),
    createPullRequest: vi.fn(async () => sdkPr({ number: 8, id: 'new-pr' })),
    closeIssue: vi.fn(async () => {}),
    addLabels: vi.fn(async () => {}),
    removeLabel: vi.fn(async () => {}),
    assignIssue: vi.fn(async () => {}),
    updateIssue: vi.fn(async () => {}),
    mergePullRequest: vi.fn(async () => {}),
    markPRReady: vi.fn(async () => {}),
    convertPRToDraft: vi.fn(async () => {}),
    requestReview: vi.fn(async () => {}),
    findIssueForPR: vi.fn(async () => null),
    ...over,
  };
}

/** A fake provider project client (`IProject`). */
function projectClient(over: Record<string, any> = {}): any {
  return {
    getProject: vi.fn(async () => ({
      title: 'Synced project',
      description: 'pdesc',
      owner: 'acme',
      url: 'https://example/p',
      statuses: [{ name: 'Todo' }, { name: 'Done' }],
      fields: [{ id: 'f1', name: 'Priority' }],
    })),
    addItem: vi.fn(async () => ({ id: 'item-1' })),
    removeItem: vi.fn(async () => {}),
    getItem: vi.fn(async () => ({ id: 'item-1' })),
    listItems: vi.fn(async () => []),
    updateItemStatus: vi.fn(async () => {}),
    updateItemField: vi.fn(async () => {}),
    listStatuses: vi.fn(async () => [{ name: 'Todo' }]),
    listFields: vi.fn(async () => [{ id: 'f1', name: 'Priority' }]),
    ...over,
  };
}

/**
 * Persist a Repository so an Issue/PullRequest can resolve a client through the
 * PUBLIC path (`getClient()` → `getRepository()` → the loaded repo's
 * `getClient()` → mocked SDK factory) — never by reaching into `_client`.
 * Uses TOKEN_KEY, which beforeEach populates in the environment.
 */
async function seedRepo(
  database: DatabaseInterface,
  id?: string,
): Promise<Repository> {
  const repos = await RepositoryCollection.create({ db: database });
  const repo = await repos.create({
    id,
    tenantId: getTenantId(),
    owner: 'acme',
    name: id ?? 'widgets',
    tokenConfigKey: TOKEN_KEY,
  });
  await repo.save();
  return repo;
}

const FIXTURE_TENANT = '74014ca3-18ec-4e3f-b063-e1279748c25f';
const tenantIt = (title: string, run: () => Promise<void>) =>
  it(title, () => withTenant({ tenantId: FIXTURE_TENANT }, run));

describe('smrt-projects models', () => {
  let db: DatabaseInterface;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    savedEnv[TOKEN_KEY] = process.env[TOKEN_KEY];
    savedEnv[MISSING_KEY] = process.env[MISSING_KEY];
    process.env[TOKEN_KEY] = 'dummy-token';
    delete process.env[MISSING_KEY];
    vi.mocked(getRepository).mockReset();
    vi.mocked(getProject).mockReset();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (db && typeof db.close === 'function') {
      await db.close();
    }
  });

  describe('Repository', () => {
    it('getClient() resolves a token, constructs and caches the client', async () => {
      const fake = repoClient();
      vi.mocked(getRepository).mockResolvedValue(fake);

      const repos = await RepositoryCollection.create({ db });
      const repo = await repos.create({
        owner: 'acme',
        name: 'widgets',
        tokenConfigKey: TOKEN_KEY,
      });

      const client = await repo.getClient();
      expect(client).toBe(fake);
      // Cached: a second call does not re-construct.
      await repo.getClient();
      expect(getRepository).toHaveBeenCalledTimes(1);

      // clearClient() forces re-construction on the next call.
      repo.clearClient();
      await repo.getClient();
      expect(getRepository).toHaveBeenCalledTimes(2);
    });

    it('getClient() throws a helpful error when the token cannot be resolved', async () => {
      const repos = await RepositoryCollection.create({ db });
      const repo = await repos.create({
        owner: 'acme',
        name: 'widgets',
        tokenConfigKey: MISSING_KEY,
      });
      await expect(repo.getClient()).rejects.toThrow(
        new RegExp(`Token not found for key '${MISSING_KEY}'`),
      );
    });

    it('uses a matching request-scoped client ahead of a warm ambient cache', async () => {
      const ambient = repoClient();
      const scoped = repoClient();
      vi.mocked(getRepository).mockResolvedValue(ambient);
      const repository = new Repository({
        db,
        owner: 'acme',
        name: 'widgets',
        tokenConfigKey: TOKEN_KEY,
      });

      expect(await repository.getClient()).toBe(ambient);
      await withRepositoryClient(
        { provider: 'github', owner: 'acme', repo: 'widgets' },
        scoped,
        async () => {
          expect(await repository.getClient()).toBe(scoped);
        },
      );
      expect(await repository.getClient()).toBe(ambient);
      expect(getRepository).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['provider', { provider: 'gitlab' }],
      ['owner', { owner: 'other-owner' }],
      ['repository', { repo: 'other-repository' }],
      ['tenant', { tenantId: 'tenant-b' }],
      ['base URL', { baseUrl: 'https://github.example.test' }],
    ] as const)('fails closed for a scoped %s mismatch before ambient token resolution', async (_field, mismatch) => {
      const repository = new Repository({
        db,
        owner: 'acme',
        name: 'widgets',
        tenantId: 'tenant-a',
        baseUrl: 'https://github.example.test/api/v3',
        tokenConfigKey: MISSING_KEY,
      });

      await expect(
        withRepositoryClient(
          {
            provider: 'github',
            owner: 'acme',
            repo: 'widgets',
            tenantId: 'tenant-a',
            baseUrl: 'https://github.example.test/api/v3',
            ...mismatch,
          },
          repoClient(),
          () => repository.getClient(),
        ),
      ).rejects.toThrow(/does not match/i);
    });

    it('rejects malformed public scope inputs before binding a client', async () => {
      await expect(
        withRepositoryClient(
          { provider: 'github', owner: '', repo: 'widgets' },
          repoClient(),
          async () => undefined,
        ),
      ).rejects.toThrow(/owner must be a non-blank string/i);
      await expect(
        withRepositoryClient(
          {
            provider: 'github',
            owner: 'acme',
            repo: 'widgets',
            tenantId: 1,
          } as any,
          repoClient(),
          async () => undefined,
        ),
      ).rejects.toThrow(/tenantId/i);
    });

    it('requires a matching active TenantContext even when scope and repository match', async () => {
      const client = repoClient();
      const tenantARepository = new Repository({
        db,
        owner: 'acme',
        name: 'tenant-widgets',
        tenantId: 'tenant-a',
        tokenConfigKey: MISSING_KEY,
      });
      const matchingScope = {
        provider: 'github' as const,
        owner: 'acme',
        repo: 'tenant-widgets',
        tenantId: 'tenant-a',
      };

      await withTenant({ tenantId: 'tenant-a' }, async () => {
        await withRepositoryClient(matchingScope, client, async () => {
          expect(await tenantARepository.getClient()).toBe(client);
          await expect(
            withTenant({ tenantId: 'tenant-b' }, () =>
              tenantARepository.getClient(),
            ),
          ).rejects.toThrow(/active tenant context/i);
          expect(await tenantARepository.getClient()).toBe(client);
        });
      });

      await expect(
        withTenant({ tenantId: 'tenant-b' }, () =>
          withRepositoryClient(matchingScope, client, () =>
            tenantARepository.getClient(),
          ),
        ),
      ).rejects.toThrow(/active tenant context/i);
    });

    it('allows global context and explicit system authorization for scoped clients', async () => {
      const globalClient = repoClient();
      const globalRepository = new Repository({
        db,
        owner: 'acme',
        name: 'global-widgets',
        tenantId: null,
        tokenConfigKey: MISSING_KEY,
      });
      await withRepositoryClient(
        {
          provider: 'github',
          owner: 'acme',
          repo: 'global-widgets',
          tenantId: null,
        },
        globalClient,
        () => expect(globalRepository.getClient()).resolves.toBe(globalClient),
      );
      await expect(
        withTenant({ tenantId: 'tenant-a' }, () =>
          withRepositoryClient(
            {
              provider: 'github',
              owner: 'acme',
              repo: 'global-widgets',
              tenantId: null,
            },
            globalClient,
            () => globalRepository.getClient(),
          ),
        ),
      ).rejects.toThrow(/active tenant context/i);

      const tenantClient = repoClient();
      const tenantRepository = new Repository({
        db,
        owner: 'acme',
        name: 'tenant-widgets',
        tenantId: 'tenant-a',
        tokenConfigKey: MISSING_KEY,
      });
      await withSystemContext(() =>
        withRepositoryClient(
          {
            provider: 'github',
            owner: 'acme',
            repo: 'tenant-widgets',
            tenantId: 'tenant-a',
          },
          tenantClient,
          () =>
            expect(tenantRepository.getClient()).resolves.toBe(tenantClient),
        ),
      );
    });

    it('isolates concurrent scopes and restores an outer client after a nested failure', async () => {
      const outer = repoClient();
      const inner = repoClient();
      const other = repoClient();
      const repository = new Repository({
        db,
        owner: 'acme',
        name: 'widgets',
        tokenConfigKey: MISSING_KEY,
      });
      const tenantARepository = new Repository({
        db,
        owner: 'acme',
        name: 'tenant-widgets',
        tenantId: 'tenant-a',
        tokenConfigKey: MISSING_KEY,
      });
      const tenantBRepository = new Repository({
        db,
        owner: 'acme',
        name: 'tenant-widgets',
        tenantId: 'tenant-b',
        tokenConfigKey: MISSING_KEY,
      });

      await withRepositoryClient(
        { provider: 'github', owner: 'acme', repo: 'widgets' },
        outer,
        async () => {
          expect(await repository.getClient()).toBe(outer);
          await expect(
            withRepositoryClient(
              { provider: 'github', owner: 'acme', repo: 'widgets' },
              inner,
              async () => {
                expect(await repository.getClient()).toBe(inner);
                throw new Error('nested failure');
              },
            ),
          ).rejects.toThrow('nested failure');
          expect(await repository.getClient()).toBe(outer);
        },
      );

      const [first, second] = await Promise.all([
        withTenant({ tenantId: 'tenant-a' }, () =>
          withRepositoryClient(
            {
              provider: 'github',
              owner: 'acme',
              repo: 'tenant-widgets',
              tenantId: 'tenant-a',
            },
            outer,
            async () => tenantARepository.getClient(),
          ),
        ),
        withTenant({ tenantId: 'tenant-b' }, () =>
          withRepositoryClient(
            {
              provider: 'github',
              owner: 'acme',
              repo: 'tenant-widgets',
              tenantId: 'tenant-b',
            },
            other,
            async () => tenantBRepository.getClient(),
          ),
        ),
      ]);
      expect(first).toBe(outer);
      expect(second).toBe(other);
    });

    it('sync() skips a recent sync but refreshes fields when forced', async () => {
      const repos = await RepositoryCollection.create({ db });
      const repo = await repos.create({
        owner: 'old',
        name: 'old',
        tokenConfigKey: TOKEN_KEY,
      });
      await repo.save();
      const fake = repoClient();
      vi.mocked(getRepository).mockResolvedValue(fake);

      // Recently synced + no force → throttled (getClient/SDK never reached).
      repo.lastSyncedAt = new Date();
      await repo.sync();
      expect(getRepository).not.toHaveBeenCalled();
      expect(fake.getRepository).not.toHaveBeenCalled();

      // Forced → fields updated from remote.
      await repo.sync({ force: true });
      expect(fake.getRepository).toHaveBeenCalledTimes(1);
      expect(repo.fullName).toBe('acme/widgets');
      expect(repo.isPrivate).toBe(true);
    });

    it('createIssue()/createPullRequest() reject an unsaved repository', async () => {
      // An unsaved repo has no id (assigned on save), so creation is rejected
      // before any provider call is made.
      const unsaved = new Repository({ db, owner: 'a', name: 'b' });
      expect(unsaved.id).toBeFalsy();
      await expect(unsaved.createIssue({ title: 'x' } as any)).rejects.toThrow(
        /must be saved/i,
      );
      await expect(
        unsaved.createPullRequest({ title: 'x' } as any),
      ).rejects.toThrow(/must be saved/i);
    });

    tenantIt(
      'createIssue()/createPullRequest() persist the created model (regression: initialize before save)',
      async () => {
        // Regression for a latent defect: these methods construct a model from
        // `this.options` and call save() directly. Without an explicit
        // initialize() the new model's DB connection is unset and save() throws
        // "Database accessed before initialization". See Repository.createIssue.
        const repos = await RepositoryCollection.create({ db });
        const repo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'acme',
          name: 'widgets',
          tokenConfigKey: TOKEN_KEY,
        });
        await repo.save();
        vi.mocked(getRepository).mockResolvedValue(repoClient());

        const issue = await repo.createIssue({ title: 'New' } as any);
        expect(issue).toBeInstanceOf(Issue);
        expect(issue.number).toBe(7);
        expect(issue.id).toBeTruthy();
        // Persisted and retrievable through its collection.
        const issues = await IssueCollection.create({ db });
        expect((await issues.findByNumber(repo.id as string, 7))?.title).toBe(
          'Synced title',
        );

        const pr = await repo.createPullRequest({ title: 'New PR' } as any);
        expect(pr).toBeInstanceOf(PullRequest);
        expect(pr.number).toBe(8);
        // The PR is available on its dedicated collection.
        const prs = await PullRequestCollection.create({ db });
        expect((await prs.findByNumber(repo.id as string, 8))?.headRef).toBe(
          'feature',
        );
      },
    );

    tenantIt(
      'a repository loaded from the database gives each new issue its own row',
      async () => {
        const repos = await RepositoryCollection.create({ db });
        const created = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'acme',
          name: 'widgets',
          tokenConfigKey: TOKEN_KEY,
        });
        const repo = (await repos.get({
          id: created.id as string,
        })) as Repository;
        let next = 20;
        vi.mocked(getRepository).mockResolvedValue(
          repoClient({
            createIssue: vi.fn(async () => {
              next += 1;
              return sdkIssue({ number: next, id: `node-${next}` });
            }),
            createPullRequest: vi.fn(async () => {
              next += 1;
              return sdkPr({ number: next, id: `node-${next}` });
            }),
          }),
        );

        // Distinct timestamps, so an inherited created_at is detectable.
        await new Promise((resolve) => setTimeout(resolve, 5));
        const first = await repo.createIssue({ title: 'One' } as any);
        const second = await repo.createIssue({ title: 'Two' } as any);
        const pr = await repo.createPullRequest({ title: 'Three' } as any);

        expect(new Set([first.id, second.id, pr.id, repo.id]).size).toBe(4);
        // None of the repository's own columns leak into the new rows.
        const repoCreatedAt = new Date(repo.created_at as Date).getTime();
        for (const child of [first, second, pr]) {
          expect(new Date(child.created_at as Date).getTime()).not.toBe(
            repoCreatedAt,
          );
          expect(
            (child as unknown as { tokenConfigKey?: string }).tokenConfigKey,
          ).toBeUndefined();
        }
        const issues = await IssueCollection.create({ db });
        expect((await issues.findByNumber(repo.id as string, 21))?.id).toBe(
          first.id,
        );
        expect((await issues.findByNumber(repo.id as string, 22))?.id).toBe(
          second.id,
        );
      },
    );

    tenantIt(
      'getIssues()/getPullRequests() delegate discovery to the provider client',
      async () => {
        const repos = await RepositoryCollection.create({ db });
        const repo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'acme',
          name: 'widgets',
          tokenConfigKey: TOKEN_KEY,
        });
        await repo.save();
        vi.mocked(getRepository).mockResolvedValue(
          repoClient({
            searchIssues: vi.fn(async (q: string) =>
              q === 'is:pr' ? [{ number: 5 }] : [sdkIssue({ number: 3 })],
            ),
            getPullRequest: vi.fn(async () => sdkPr({ number: 5 })),
          }),
        );

        const issues = await repo.getIssues({ state: 'open' });
        expect(issues.map((i) => i.number)).toEqual([3]);

        const prs = await repo.getPullRequests();
        expect(prs.map((p) => p.number)).toEqual([5]);
      },
    );

    it('getByFullName() static finder resolves a persisted repository', async () => {
      const repos = await RepositoryCollection.create({ db });
      await (
        await repos.create({
          owner: 'acme',
          name: 'widgets',
          fullName: 'acme/widgets',
        })
      ).save();
      const found = await Repository.getByFullName('acme', 'widgets', { db });
      expect(found?.name).toBe('widgets');
      expect(found?.fullName).toBe('acme/widgets');
    });
  });

  describe('Issue', () => {
    const it = tenantIt;
    it('getUrl() reflects the cached repository and clearCache() resets it', async () => {
      const repo = await seedRepo(db);
      vi.mocked(getRepository).mockResolvedValue(repoClient());
      const issues = await IssueCollection.create({ db });
      const issue = await issues.create({
        repositoryId: repo.id as string,
        number: 42,
      });
      // No repository cached yet → empty URL.
      expect(issue.getUrl()).toBe('');
      // Populate the cache through the public loader, then the URL resolves.
      await issue.getRepository();
      expect(issue.getUrl()).toBe('https://github.com/acme/widgets/issues/42');
      issue.clearCache();
      expect(issue.getUrl()).toBe('');
    });

    it('getRepository() throws without a repositoryId, and loads the repo otherwise', async () => {
      const orphan = new Issue({ db });
      await expect(orphan.getRepository()).rejects.toThrow(/no repositoryId/i);

      const repos = await RepositoryCollection.create({ db });
      const repo = await repos.create({
        tenantId: FIXTURE_TENANT,
        owner: 'acme',
        name: 'widgets',
        tokenConfigKey: TOKEN_KEY,
      });
      await repo.save();

      const fake = repoClient();
      vi.mocked(getRepository).mockResolvedValue(fake);

      const issues = await IssueCollection.create({ db });
      const issue = await issues.create({
        repositoryId: repo.id as string,
        number: 1,
      });
      const loaded = await issue.getRepository();
      expect(loaded.id).toBe(repo.id);
      // getClient() flows through the loaded repo's client.
      expect(await issue.getClient()).toBe(fake);
    });

    it('getRepository() throws when the referenced repository is missing', async () => {
      const issue = new Issue({
        db,
        repositoryId: 'no-such-repo',
        number: 1,
      });
      await expect(issue.getRepository()).rejects.toThrow(/not found/i);
    });

    it('routes warm Issue and PullRequest instances through the scoped client without retaining it', async () => {
      const repo = await seedRepo(db);
      const ambient = repoClient();
      const scoped = repoClient();
      vi.mocked(getRepository).mockResolvedValue(ambient);
      const issues = await IssueCollection.create({ db });
      const issue = await issues.create({
        repositoryId: repo.id as string,
        number: 1,
      });
      const prs = await PullRequestCollection.create({ db });
      const pullRequest = await prs.create({
        repositoryId: repo.id as string,
        number: 2,
      });

      expect(await issue.getClient()).toBe(ambient);
      expect(await pullRequest.getClient()).toBe(ambient);
      await withRepositoryClient(
        {
          provider: 'github',
          owner: 'acme',
          repo: 'widgets',
          tenantId: FIXTURE_TENANT,
        },
        scoped,
        async () => {
          expect(await issue.getClient()).toBe(scoped);
          expect(await pullRequest.getClient()).toBe(scoped);
        },
      );
      expect(await issue.getClient()).toBe(ambient);
      expect(await pullRequest.getClient()).toBe(ambient);
      // Each loaded issue owns its repository-model cache; scoped calls did
      // not construct another ambient SDK client for either instance.
      expect(getRepository).toHaveBeenCalledTimes(2);
    });

    it('sync() throttles a recent sync and otherwise refreshes from the client', async () => {
      const repo = await seedRepo(db);
      const fake = repoClient();
      vi.mocked(getRepository).mockResolvedValue(fake);
      const issues = await IssueCollection.create({ db });
      const issue = await issues.create({
        repositoryId: repo.id as string,
        number: 1,
        title: 'old',
      });
      await issue.save();

      issue.lastSyncedAt = new Date();
      await issue.sync();
      expect(fake.getIssue).not.toHaveBeenCalled();

      await issue.sync({ force: true });
      expect(issue.title).toBe('Synced title');
      expect(issue.labels).toEqual(['bug']);
    });

    it('close()/addLabels()/removeLabel()/assign() update local state via the client', async () => {
      const repo = await seedRepo(db);
      const fake = repoClient();
      vi.mocked(getRepository).mockResolvedValue(fake);
      const issues = await IssueCollection.create({ db });
      const issue = await issues.create({
        repositoryId: repo.id as string,
        number: 1,
        labels: ['keep'],
        assignees: [],
      });
      await issue.save();

      await issue.close();
      expect(issue.state).toBe('closed');
      expect(fake.closeIssue).toHaveBeenCalledWith(1);

      await issue.addLabels(['bug', 'keep']);
      expect(issue.labels.sort()).toEqual(['bug', 'keep']);

      await issue.removeLabel('keep');
      expect(issue.labels).toEqual(['bug']);

      await issue.assign(['alice', 'alice']);
      expect(issue.assignees).toEqual(['alice']);
    });

    it('incorporateFeedback() returns an unmodified preview when there are no comments', async () => {
      await seedRepo(db, 'r');
      const issues = await IssueCollection.create({ db });
      const issue = await issues.create({
        repositoryId: 'r',
        number: 1,
        body: 'spec',
      });
      vi.spyOn(issue, 'getComments').mockResolvedValue([] as any);

      const result = await issue.incorporateFeedback();
      expect(result).toEqual({
        synthesized: 'spec',
        applied: false,
        commentsAnalyzed: 0,
      });
    });

    it('rollback() guards on missing original body / no synthesis, then restores', async () => {
      const repo = await seedRepo(db);
      const fake = repoClient();
      vi.mocked(getRepository).mockResolvedValue(fake);
      const issues = await IssueCollection.create({ db });
      const issue = await issues.create({
        repositoryId: repo.id as string,
        number: 1,
        body: 'current',
      });
      await issue.save();

      expect(await issue.rollback()).toEqual({
        success: false,
        message: 'No original body to rollback to',
      });

      issue.originalBody = 'original';
      issue.synthesisCount = 0;
      expect(await issue.rollback()).toMatchObject({ success: false });

      issue.synthesisCount = 2;
      const result = await issue.rollback();
      expect(result.success).toBe(true);
      expect(issue.body).toBe('original');
      expect(issue.synthesisCount).toBe(0);
      expect(fake.updateIssue).toHaveBeenCalledWith(1, { body: 'original' });
    });

    it('AI predicates delegate to is()/do()', async () => {
      await seedRepo(db, 'r');
      const issues = await IssueCollection.create({ db });
      const issue = await issues.create({ repositoryId: 'r', number: 1 });
      vi.spyOn(issue, 'is').mockResolvedValue(true);
      vi.spyOn(issue, 'do').mockResolvedValue(' bug, P1 , ,docs ');

      expect(await issue.needsReview()).toBe(true);
      expect(await issue.isBugReport()).toBe(true);
      expect(await issue.isFeatureRequest()).toBe(true);
      expect(await issue.suggestLabels()).toEqual(['bug', 'P1', 'docs']);
    });
  });

  describe('PullRequest', () => {
    const it = tenantIt;
    it('getChangeSize() classifies by total line delta', () => {
      const size = (additions: number, deletions: number) =>
        new PullRequest({ additions, deletions }).getChangeSize();
      expect(size(2, 3)).toBe('xs');
      expect(size(20, 10)).toBe('s');
      expect(size(100, 50)).toBe('m');
      expect(size(300, 150)).toBe('l');
      expect(size(400, 400)).toBe('xl');
    });

    it('getUrl() points at the pull-request path when a repo is cached', async () => {
      const repo = await seedRepo(db);
      vi.mocked(getRepository).mockResolvedValue(repoClient());
      const prs = await PullRequestCollection.create({ db });
      const pr = await prs.create({
        repositoryId: repo.id as string,
        number: 9,
      });
      expect(pr.getUrl()).toBe('');
      await pr.getRepository();
      expect(pr.getUrl()).toBe('https://github.com/acme/widgets/pull/9');
    });

    it('merge() enforces its preconditions then merges through the client', async () => {
      const repo = await seedRepo(db);
      const fake = repoClient();
      vi.mocked(getRepository).mockResolvedValue(fake);
      const prs = await PullRequestCollection.create({ db });
      const rid = repo.id as string;

      const already = await prs.create({
        repositoryId: rid,
        number: 1,
        merged: true,
      });
      await expect(already.merge()).rejects.toThrow(/already merged/i);

      const draft = await prs.create({
        repositoryId: rid,
        number: 2,
        draft: true,
      });
      await expect(draft.merge()).rejects.toThrow(/draft/i);

      const conflicted = await prs.create({
        repositoryId: rid,
        number: 3,
        mergeable: false,
      });
      await expect(conflicted.merge()).rejects.toThrow(/not mergeable/i);

      const ok = await prs.create({
        repositoryId: rid,
        number: 4,
        mergeable: true,
        draft: false,
      });
      await ok.save();
      await ok.merge('squash');
      expect(fake.mergePullRequest).toHaveBeenCalledWith(4, 'squash');
      expect(ok.merged).toBe(true);
      expect(ok.state).toBe('closed');
    });

    it('markReady()/convertToDraft() toggle draft state via the client', async () => {
      const repo = await seedRepo(db);
      const fake = repoClient();
      vi.mocked(getRepository).mockResolvedValue(fake);
      const prs = await PullRequestCollection.create({ db });
      const rid = repo.id as string;

      const notDraft = await prs.create({
        repositoryId: rid,
        number: 1,
        draft: false,
      });
      await expect(notDraft.markReady()).rejects.toThrow(/not a draft/i);

      const draft = await prs.create({
        repositoryId: rid,
        number: 2,
        draft: true,
      });
      await draft.save();
      await draft.markReady();
      expect(draft.draft).toBe(false);
      expect(fake.markPRReady).toHaveBeenCalledWith(2);

      await expect(draft.convertToDraft()).resolves.toBeUndefined();
      expect(draft.draft).toBe(true);
      expect(fake.convertPRToDraft).toHaveBeenCalledWith(2);

      const alreadyDraft = await prs.create({
        repositoryId: rid,
        number: 3,
        draft: true,
      });
      await expect(alreadyDraft.convertToDraft()).rejects.toThrow(
        /already a draft/i,
      );
    });

    tenantIt(
      'requestReviewers() and findLinkedIssue() use the client',
      async () => {
        const repo = await seedRepo(db);
        const rid = repo.id as string;
        const fake = repoClient({
          findIssueForPR: vi.fn(async () => ({ number: 100 })),
        });
        vi.mocked(getRepository).mockResolvedValue(fake);

        const prs = await PullRequestCollection.create({ db });
        const issues = await IssueCollection.create({ db });
        await (
          await issues.create({
            repositoryId: rid,
            number: 100,
            title: 'linked',
          })
        ).save();

        const pr = await prs.create({ repositoryId: rid, number: 1 });

        await pr.requestReviewers(['alice']);
        expect(fake.requestReview).toHaveBeenCalledWith(1, ['alice']);

        const linked = await pr.findLinkedIssue();
        expect(linked?.title).toBe('linked');

        // Null when the client reports no linked issue. Bust the cached client via
        // the public clearCache() so the re-mocked factory takes effect.
        pr.clearCache();
        vi.mocked(getRepository).mockResolvedValue(
          repoClient({ findIssueForPR: vi.fn(async () => null) }),
        );
        expect(await pr.findLinkedIssue()).toBeNull();
      },
    );

    it('isReadyToMerge() short-circuits on draft/mergeability/state before AI', async () => {
      await seedRepo(db, 'r');
      const prs = await PullRequestCollection.create({ db });
      expect(
        await (
          await prs.create({ repositoryId: 'r', number: 1, draft: true })
        ).isReadyToMerge(),
      ).toBe(false);
      expect(
        await (
          await prs.create({ repositoryId: 'r', number: 2, mergeable: false })
        ).isReadyToMerge(),
      ).toBe(false);
      expect(
        await (
          await prs.create({ repositoryId: 'r', number: 3, state: 'closed' })
        ).isReadyToMerge(),
      ).toBe(false);

      const ready = await prs.create({
        repositoryId: 'r',
        number: 4,
        draft: false,
        mergeable: true,
        state: 'open',
      });
      vi.spyOn(ready, 'is').mockResolvedValue(true);
      expect(await ready.isReadyToMerge()).toBe(true);
    });

    it('summarize()/suggestReviewers() delegate to do()', async () => {
      await seedRepo(db, 'r');
      const prs = await PullRequestCollection.create({ db });
      const pr = await prs.create({
        repositoryId: 'r',
        number: 1,
        title: 'T',
        body: 'B',
      });
      const doSpy = vi.spyOn(pr, 'do');
      doSpy.mockResolvedValueOnce('A concise summary.');
      expect(await pr.summarize()).toBe('A concise summary.');
      doSpy.mockResolvedValueOnce('alice, bob , ');
      expect(await pr.suggestReviewers()).toEqual(['alice', 'bob']);
    });

    it('sync() throttles, then refreshes PR-specific fields when forced', async () => {
      const repo = await seedRepo(db);
      const fake = repoClient({
        getPullRequest: vi.fn(async () =>
          sdkPr({ number: 1, headRef: 'new-head' }),
        ),
      });
      vi.mocked(getRepository).mockResolvedValue(fake);
      const prs = await PullRequestCollection.create({ db });
      const pr = await prs.create({
        repositoryId: repo.id as string,
        number: 1,
        headRef: 'old',
      });
      await pr.save();

      pr.lastSyncedAt = new Date();
      await pr.sync();
      expect(fake.getPullRequest).not.toHaveBeenCalled();

      await pr.sync({ force: true });
      expect(pr.headRef).toBe('new-head');
    });
  });

  describe('Project', () => {
    it('getClient() resolves a token, constructs/caches, and throws when missing', async () => {
      const fake = projectClient();
      vi.mocked(getProject).mockResolvedValue(fake);

      const projects = await ProjectCollection.create({ db });
      const project = await projects.create({
        projectId: 'p1',
        tokenConfigKey: TOKEN_KEY,
        statusFieldId: 'sf1',
        statusOptions: { Todo: 'opt1' },
      });
      expect(await project.getClient()).toBe(fake);
      await project.getClient();
      expect(getProject).toHaveBeenCalledTimes(1);
      project.clearClient();
      await project.getClient();
      expect(getProject).toHaveBeenCalledTimes(2);

      const missing = await projects.create({
        projectId: 'p2',
        tokenConfigKey: MISSING_KEY,
      });
      await expect(missing.getClient()).rejects.toThrow(/Token not found/);
    });

    it('sync() throttles a recent sync and refreshes when forced', async () => {
      const projects = await ProjectCollection.create({ db });
      const project = await projects.create({
        projectId: 'p1',
        title: 'old',
        tokenConfigKey: TOKEN_KEY,
      });
      await project.save();
      const fake = projectClient();
      vi.mocked(getProject).mockResolvedValue(fake);

      const board = await project.getBoard();
      if (!board) throw new Error('Expected a board');
      board.lastSyncedAt = new Date();
      await board.save();
      await project.sync();
      expect(getProject).not.toHaveBeenCalled();
      expect(fake.getProject).not.toHaveBeenCalled();

      await project.sync({ force: true });
      expect(project.title).toBe('old');
      expect((await project.getBoard())?.title).toBe('Synced project');
      expect(project.statuses.map((s) => s.name)).toEqual(['Todo', 'Done']);
    });

    it('item operations delegate to the client', async () => {
      const projects = await ProjectCollection.create({ db });
      const project = await projects.create({
        projectId: 'p1',
        tokenConfigKey: TOKEN_KEY,
      });
      const fake = projectClient({
        listItems: vi.fn(async () => [
          { id: 'i1', status: 'Todo', type: 'Issue', contentId: 'node-x' },
        ]),
      });
      vi.mocked(getProject).mockResolvedValue(fake);

      await expect(project.addItem({ nodeId: '' } as any)).rejects.toThrow(
        /nodeId/i,
      );
      expect(await project.addItem({ nodeId: 'node-1' } as any)).toEqual({
        id: 'item-1',
      });

      await project.removeItem('item-1');
      expect(fake.removeItem).toHaveBeenCalledWith('item-1');
      expect(await project.getItem('item-1')).toEqual({ id: 'item-1' });
      expect(await project.listItems()).toHaveLength(1);
      await project.updateItemStatus('i1', 'Done');
      expect(fake.updateItemStatus).toHaveBeenCalledWith('i1', 'Done');
      await project.updateItemField('i1', 'f1', 'High');
      expect(fake.updateItemField).toHaveBeenCalledWith('i1', 'f1', 'High');
      expect(await project.getItemsByStatus('Todo')).toHaveLength(1);

      // moveItem finds the project item by contentId, then updates its status.
      await project.moveItem({ nodeId: 'node-x' } as any, 'Done');
      expect(fake.updateItemStatus).toHaveBeenCalledWith('i1', 'Done');
      await expect(
        project.moveItem({ nodeId: 'absent' } as any, 'Done'),
      ).rejects.toThrow(/not found in project/i);
    });

    it('getStatuses()/getFields() prefer cached values and fall back to the client', async () => {
      const projects = await ProjectCollection.create({ db });

      vi.mocked(getProject).mockResolvedValue(projectClient());

      const cached = await projects.create({
        projectId: 'p1',
        tokenConfigKey: TOKEN_KEY,
        statuses: [{ name: 'Cached' }] as any,
        fields: [{ id: 'cf', name: 'Cached' }] as any,
      });
      // Cached values short-circuit before any client/SDK call.
      expect((await cached.getStatuses()).map((s) => s.name)).toEqual([
        'Cached',
      ]);
      expect((await cached.getFields()).map((f) => f.id)).toEqual(['cf']);
      expect(getProject).not.toHaveBeenCalled();

      const empty = await projects.create({
        projectId: 'p2',
        tokenConfigKey: TOKEN_KEY,
      });
      await empty.save();
      expect((await empty.getStatuses()).map((s) => s.name)).toEqual(['Todo']);
      expect((await empty.getFields()).map((f) => f.id)).toEqual(['f1']);
    });

    it('analyzeHealth() builds a status distribution and delegates to do()', async () => {
      const projects = await ProjectCollection.create({ db });
      const project = await projects.create({
        projectId: 'p1',
        title: 'Board',
        tokenConfigKey: TOKEN_KEY,
      });
      vi.mocked(getProject).mockResolvedValue(
        projectClient({
          listItems: vi.fn(async () => [
            { id: 'a', status: 'Todo' },
            { id: 'b', status: 'Todo' },
            { id: 'c', status: 'Done' },
          ]),
          listStatuses: vi.fn(async () => [{ name: 'Todo' }, { name: 'Done' }]),
        }),
      );
      const board = await project.getBoard();
      if (!board) throw new Error('Expected a board');
      const doSpy = vi.spyOn(board, 'do').mockResolvedValue('Healthy board.');

      expect(await project.analyzeHealth()).toBe('Healthy board.');
      const prompt = doSpy.mock.calls[0]?.[0] as string;
      expect(prompt).toContain('- Todo: 2 items');
      expect(prompt).toContain('- Done: 1 items');
    });

    it('getByTitle() static finder resolves a persisted project', async () => {
      const projects = await ProjectCollection.create({ db });
      await (
        await projects.create({ projectId: 'p1', title: 'Roadmap' })
      ).save();
      const found = await Project.getByTitle('Roadmap', { db });
      expect(found?.projectId).toBe('p1');
    });
  });
});
