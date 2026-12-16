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
import { GlobalInterceptors, getTestDatabase } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  getTenantId,
  withSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IssueCollection } from '../collections/Issues';
import { ProjectBoardCollection } from '../collections/ProjectBoards';
import { ProjectRepositoryCollection } from '../collections/ProjectRepositories';
import { ProjectCollection } from '../collections/Projects';
import { PullRequestCollection } from '../collections/PullRequests';
import { RepositoryCollection } from '../collections/Repositories';
import { Issue } from '../models/Issue';
import { Project } from '../models/Project';
import { ProjectBoard } from '../models/ProjectBoard';
import { PullRequest } from '../models/PullRequest';
import {
  Repository,
  RepositoryRemoteCreateReconciliationError,
} from '../models/Repository';
import { withRepositoryClient } from '../repository-client-scope';
import {
  type OrganizationRepositorySummary,
  syncOrganizationRepositories,
} from '../services/repository-organization-sync';
import type { ProjectProviderType, RepositoryProviderType } from '../types';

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
    const type = process.env.SMRT_TEST_PGLITE_MODULE ? 'pglite' : 'sqlite';
    db = await getTestDatabase({ type, url: ':memory:' });
    savedEnv[TOKEN_KEY] = process.env[TOKEN_KEY];
    savedEnv[MISSING_KEY] = process.env[MISSING_KEY];
    process.env[TOKEN_KEY] = 'dummy-token';
    delete process.env[MISSING_KEY];
    vi.mocked(getRepository).mockReset();
    vi.mocked(getProject).mockReset();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    disableTenancy();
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

      await expect(
        withRepositoryClient(matchingScope, client, () =>
          tenantARepository.getClient(),
        ),
      ).rejects.toThrow(/active tenant context/i);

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
      const issue = await issues.create({ number: 1 });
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
        await (await prs.create({ number: 1, draft: true })).isReadyToMerge(),
      ).toBe(false);
      expect(
        await (
          await prs.create({ number: 2, mergeable: false })
        ).isReadyToMerge(),
      ).toBe(false);
      expect(
        await (
          await prs.create({ number: 3, state: 'closed' })
        ).isReadyToMerge(),
      ).toBe(false);

      const ready = await prs.create({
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

  describe('Forgejo provider support (#5946)', () => {
    it('checks ambient repository and board tenant identity before client acquisition and remote dispatch', async () => {
      const tenantA = { tenantId: 'tenant-a' };
      const tenantB = { tenantId: 'tenant-b' };
      const repository = new Repository({
        db,
        owner: 'acme',
        name: 'widgets',
        tenantId: tenantA.tenantId,
        tokenConfigKey: TOKEN_KEY,
      });
      const projects = await ProjectCollection.create({ db });
      const board = await withTenant(tenantA, async () => {
        const created = await projects.create({
          projectId: 'roadmap',
          title: 'Roadmap',
          tenantId: tenantA.tenantId,
          tokenConfigKey: TOKEN_KEY,
        });
        await created.save();
        return created;
      });
      const repositoryClient = repoClient();
      const boardClient = projectClient();
      vi.mocked(getRepository).mockResolvedValue(repositoryClient);
      vi.mocked(getProject).mockResolvedValue(boardClient);

      await withTenant(tenantB, async () => {
        await expect(repository.getClient()).rejects.toThrow(/tenant context/i);
        await expect(board.getClient()).rejects.toThrow(/tenant/i);
      });
      expect(getRepository).not.toHaveBeenCalled();
      expect(getProject).not.toHaveBeenCalled();

      await withTenant(tenantA, async () => {
        expect(await repository.getClient()).toBe(repositoryClient);
        expect(await board.getClient()).toBe(boardClient);
      });

      await withTenant(tenantB, async () => {
        await expect(repository.sync({ force: true })).rejects.toThrow(
          /tenant context/i,
        );
        await expect(board.removeItem('item-1')).rejects.toThrow(/tenant/i);
      });
      expect(repositoryClient.getRepository).not.toHaveBeenCalled();
      expect(boardClient.removeItem).not.toHaveBeenCalled();
      expect(getRepository).toHaveBeenCalledTimes(1);
      expect(getProject).toHaveBeenCalledTimes(1);

      await withSystemContext(async () => {
        expect(await repository.getClient()).toBe(repositoryClient);
        expect(await board.getClient()).toBe(boardClient);
      });

      const otherBoardClient = projectClient();
      vi.mocked(getProject).mockResolvedValue(otherBoardClient);
      const boardB = await withTenant(tenantB, async () => {
        const created = await projects.create({
          projectId: 'roadmap',
          title: 'Roadmap B',
          tenantId: tenantB.tenantId,
          tokenConfigKey: TOKEN_KEY,
        });
        await created.save();
        return created;
      });
      await withTenant(tenantB, async () => {
        expect(await boardB.getClient()).toBe(otherBoardClient);
      });
      expect(getProject).toHaveBeenCalledTimes(2);
    });

    it('preserves existing non-GitHub rows on provider-omitted lookup', async () => {
      const repos = await RepositoryCollection.create({ db });
      const gitlab = await repos.getOrCreate('acme', 'widgets', {
        providerType: 'gitlab',
      });

      const found = await repos.getOrCreate('acme', 'widgets');
      expect(found.id).toBe(gitlab.id);
      expect(found.providerType).toBe('gitlab');
      expect(
        await repos.findByFullName('acme', 'widgets', 'github'),
      ).toBeNull();

      const github = await repos.getOrCreate('acme', 'widgets', {
        providerType: 'github',
      });
      expect(github.id).not.toBe(gitlab.id);
      expect(
        (await repos.getOrCreate('acme', 'widgets', { providerType: 'gitlab' }))
          .id,
      ).toBe(gitlab.id);
      expect((await repos.getOrCreate('acme', 'new-repo')).providerType).toBe(
        'github',
      );
    });

    it('creates, persists, links, and queries Forgejo repositories alongside GitHub rows of the same owner/name', async () => {
      const provider: RepositoryProviderType = 'forgejo';
      const repos = await RepositoryCollection.create({ db });
      const projects = await ProjectCollection.create({ db });
      const links = await ProjectRepositoryCollection.create({ db });

      const githubRepo = await repos.getOrCreate('happyvertical', 'smrt', {
        providerType: 'github',
      });
      const forgejoRepo = await repos.getOrCreate('happyvertical', 'smrt', {
        providerType: provider,
        baseUrl: 'https://git.happyvertical.com',
      });

      expect(githubRepo.id).not.toBe(forgejoRepo.id);
      expect(forgejoRepo.providerType).toBe('forgejo');
      expect(forgejoRepo.tokenConfigKey).toBe('FORGEJO_TOKEN');
      expect(forgejoRepo.baseUrl).toBe('https://git.happyvertical.com');

      expect(
        (
          await repos.getOrCreate('happyvertical', 'smrt', {
            providerType: 'github',
          })
        ).id,
      ).toBe(githubRepo.id);
      expect(
        (
          await repos.getOrCreate('happyvertical', 'smrt', {
            providerType: 'forgejo',
          })
        ).id,
      ).toBe(forgejoRepo.id);

      const byProvider = await repos.findByProvider('forgejo');
      expect(byProvider.map((r) => r.id)).toEqual([forgejoRepo.id]);
      expect(
        (await repos.findByFullName('happyvertical', 'smrt', 'forgejo'))?.id,
      ).toBe(forgejoRepo.id);
      expect(
        (
          await Repository.getByFullName('happyvertical', 'smrt', {
            db,
            providerType: 'forgejo',
          })
        )?.id,
      ).toBe(forgejoRepo.id);

      const project = await projects.create({
        projectId: 'proj-1',
        title: 'Work SSoT',
        kind: 'product',
      });
      await project.save();
      await links.link(
        project.id as string,
        forgejoRepo.id as string,
        'primary',
      );
      const linked = await links.repositoriesOfProject(
        project.id as string,
        repos,
      );
      expect(linked.map((r) => r.providerType)).toEqual(['forgejo']);
    });

    tenantIt(
      'rejects ambient IRepository client operations on Forgejo repositories without calling GitHub SDK',
      async () => {
        savedEnv.GITHUB_TOKEN = process.env.GITHUB_TOKEN;
        process.env.GITHUB_TOKEN = 'ambient-github-token';
        const repos = await RepositoryCollection.create({ db });
        const issues = await IssueCollection.create({ db });
        const prs = await PullRequestCollection.create({ db });

        const forgejoRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'smrt',
          fullName: 'happyvertical/smrt',
          providerType: 'forgejo',
          baseUrl: 'https://git.happyvertical.com',
        });
        await forgejoRepo.save();

        await expect(forgejoRepo.getClient()).rejects.toThrow(
          "Repository client operations are not supported for provider 'forgejo'.",
        );
        await expect(forgejoRepo.sync({ force: true })).rejects.toThrow(
          "Repository client operations are not supported for provider 'forgejo'.",
        );
        await expect(
          forgejoRepo.createIssue({ title: 'Should reject' }),
        ).rejects.toThrow(
          "Repository client operations are not supported for provider 'forgejo'.",
        );
        await expect(
          forgejoRepo.createPullRequest({
            title: 'Should reject',
            headRef: 'feat/test',
            baseRef: 'main',
          }),
        ).rejects.toThrow(
          "Repository client operations are not supported for provider 'forgejo'.",
        );
        await expect(
          issues.discover({ repository: forgejoRepo }),
        ).rejects.toThrow(
          "Repository client operations are not supported for provider 'forgejo'.",
        );
        await expect(prs.discover({ repository: forgejoRepo })).rejects.toThrow(
          "Repository client operations are not supported for provider 'forgejo'.",
        );

        expect(getRepository).not.toHaveBeenCalled();
      },
    );

    it('never passes a Forgejo repository to a GitHub request-scoped client, while honoring an exact Forgejo-scoped client', async () => {
      const repos = await RepositoryCollection.create({ db });
      const forgejoRepo = await repos.create({
        owner: 'happyvertical',
        name: 'smrt',
        providerType: 'forgejo',
        baseUrl: 'https://git.happyvertical.com',
      });
      await forgejoRepo.save();

      const githubClient = repoClient();
      await expect(
        withRepositoryClient(
          {
            provider: 'github',
            owner: 'happyvertical',
            repo: 'smrt',
            baseUrl: 'https://git.happyvertical.com',
          },
          githubClient,
          () => forgejoRepo.getClient(),
        ),
      ).rejects.toThrow(/does not match this repository identity/i);
      expect(githubClient.getRepository).not.toHaveBeenCalled();
      expect(getRepository).not.toHaveBeenCalled();

      const forgejoClient = repoClient();
      await withRepositoryClient(
        {
          provider: 'forgejo',
          owner: 'happyvertical',
          repo: 'smrt',
          baseUrl: 'https://git.happyvertical.com',
        },
        forgejoClient,
        async () => {
          expect(await forgejoRepo.getClient()).toBe(forgejoClient);
        },
      );
    });

    tenantIt(
      'uses an exact scoped Forgejo client for canonical discussions and fences stale writes',
      async () => {
        const repositories = await RepositoryCollection.create({ db });
        const issues = await IssueCollection.create({ db });
        const prs = await PullRequestCollection.create({ db });
        const repository = await repositories.create({
          tenantId: FIXTURE_TENANT,
          providerType: 'forgejo',
          owner: 'acme',
          name: 'widgets',
          baseUrl: 'https://forge.example/api/v1/',
        });
        const client = repoClient({
          getIssue: vi.fn(async () =>
            sdkIssue({ number: 7, title: 'Fresh issue' }),
          ),
          searchIssues: vi.fn(async (query: string) =>
            query === 'is:pr'
              ? [sdkPr({ number: 8 })]
              : [sdkIssue({ number: 7 })],
          ),
          getPullRequest: vi.fn(async () =>
            sdkPr({ number: 8, title: 'Fresh PR' }),
          ),
        });

        await withRepositoryClient(
          {
            provider: 'forgejo',
            owner: 'acme',
            repo: 'widgets',
            tenantId: FIXTURE_TENANT,
            baseUrl: 'https://forge.example/api/v1/',
          },
          client,
          async () => {
            const item = await repository.createIssue({
              title: 'Forgejo issue',
            });
            const pr = await repository.createPullRequest({
              title: 'Forgejo PR',
              headRef: 'feature',
              baseRef: 'main',
            });
            const stale = await issues.get(
              { id: item.id as string },
              { cache: false },
            );
            if (!stale) throw new Error('Missing canonical issue.');
            await item.sync({ force: true });
            await expect(stale.close()).rejects.toThrow(/revision conflict/i);
            expect(client.closeIssue).not.toHaveBeenCalled();
            const [discoveredItem] = await issues.discover({ repository });
            const [discoveredPr] = await prs.discover({ repository });
            expect(discoveredItem.id).toBe(item.id);
            expect(discoveredPr.id).toBe(pr.id);
            expect(discoveredItem.tenantId).toBe(FIXTURE_TENANT);
            expect(discoveredPr.tenantId).toBe(FIXTURE_TENANT);
            await discoveredPr.merge();
            expect(client.mergePullRequest).toHaveBeenCalledExactlyOnceWith(
              8,
              'squash',
            );
            expect(
              await prs.get({ id: pr.id as string }, { cache: false }),
            ).toMatchObject({
              merged: true,
            });
            expect(await issues.list()).toHaveLength(1);
          },
        );
        expect(getRepository).not.toHaveBeenCalled();
      },
    );

    it('rejects uninjected Forgejo organization sync and isolates Forgejo rows from GitHub organization sync', async () => {
      savedEnv.GITHUB_TOKEN = process.env.GITHUB_TOKEN;
      savedEnv.FORGEJO_TOKEN = process.env.FORGEJO_TOKEN;
      delete process.env.GITHUB_TOKEN;
      process.env.FORGEJO_TOKEN = 'ambient-forgejo-token';
      const repos = await RepositoryCollection.create({ db });

      await expect(
        syncOrganizationRepositories(repos, {
          owner: 'happyvertical',
          providerType: 'forgejo',
        }),
      ).rejects.toThrow(
        "Organization listing is not implemented for provider 'forgejo'.",
      );

      const forgejoTokens: string[] = [];
      const syncedForgejo = await syncOrganizationRepositories(repos, {
        owner: 'happyvertical',
        providerType: 'forgejo',
        baseUrl: 'https://git.happyvertical.com',
        lister: async (input) => {
          forgejoTokens.push(input.token);
          return {
            repositories: [
              {
                owner: 'happyvertical',
                name: 'smrt',
                description: 'Forgejo mirror',
                defaultBranch: 'main',
                url: 'https://git.happyvertical.com/happyvertical/smrt',
                isPrivate: true,
                archived: false,
                pushedAt: '2026-12-07T00:00:00.000Z',
                openPullRequestCount: 0,
                latestRelease: null,
                ciState: 'success',
              },
            ],
          };
        },
      });
      expect(forgejoTokens).toEqual(['ambient-forgejo-token']);
      expect(syncedForgejo.created).toBe(1);

      process.env.GITHUB_TOKEN = 'ambient-github-token';
      await syncOrganizationRepositories(repos, {
        owner: 'happyvertical',
        providerType: 'github',
        force: true,
        lister: async () => ({
          repositories: [
            {
              owner: 'happyvertical',
              name: 'other-repo',
              description: 'GitHub only',
              defaultBranch: 'main',
              url: 'https://github.com/happyvertical/other-repo',
              isPrivate: false,
              archived: false,
              pushedAt: '2026-12-07T00:00:00.000Z',
              openPullRequestCount: 1,
              latestRelease: null,
              ciState: 'success',
            },
          ],
        }),
      });

      const forgejoRows = await repos.findByProvider('forgejo');
      expect(forgejoRows).toHaveLength(1);
      expect(forgejoRows[0]?.missingSince).toBeNull();
    });

    it('isolates Forgejo organization sync to its active tenant and complete host listing', async () => {
      enableTenancy();
      savedEnv.FORGEJO_TOKEN = process.env.FORGEJO_TOKEN;
      process.env.FORGEJO_TOKEN = 'fixture-forgejo-credential';
      const tenantA = 'de870f42-7bf0-4acd-847b-396304eae1a3';
      const tenantB = '46117819-2a0f-4a40-88be-d5ea8120b9e5';
      const baseUrl = 'https://forge.example/api/v1';
      const forgeOptions = {
        owner: 'acme',
        providerType: 'forgejo' as const,
        baseUrl,
        force: true,
      };
      const repos = await RepositoryCollection.create({ db });
      const row = (name: string): OrganizationRepositorySummary => ({
        name,
        owner: 'Acme',
        url: `https://forge.example/Acme/${name}`,
        isPrivate: true,
        archived: false,
        openPullRequestCount: 0,
        description: null,
        defaultBranch: null,
        pushedAt: null,
        latestRelease: null,
        ciState: 'none',
      });
      const otherTenant = await withTenant({ tenantId: tenantB }, () =>
        repos.getOrCreate('acme', 'existing', {
          providerType: 'forgejo',
          baseUrl,
        }),
      );
      const lister = vi.fn(async () => ({ repositories: [row('existing')] }));
      await withTenant({ tenantId: tenantA }, async () => {
        await expect(
          repos.syncOrganization({
            ...forgeOptions,
            tenantId: tenantB,
            lister,
          }),
        ).rejects.toThrow(/active tenant context/);
        expect(lister).not.toHaveBeenCalled();
        await expect(
          repos.syncOrganization({ ...forgeOptions, lister }),
        ).resolves.toMatchObject({ created: 1, listed: 1 });
        const existing = await repos.findByFullName(
          'Acme',
          'existing',
          'forgejo',
        );
        expect(existing).not.toBeNull();
        const existingId = existing?.id as string;
        expect(existingId).not.toBe(otherTenant.id);
        expect(existing?.tenantId).toBe(tenantA);

        const partialFailure = new Error(
          'request Authorization: fixture-forgejo-credential',
        );
        const pageOne = [row('one')];
        const pageTwo = [
          {
            ...row('two'),
            ciState:
              'future-provider-value' as OrganizationRepositorySummary['ciState'],
          },
        ];
        await expect(
          repos.syncOrganization({
            ...forgeOptions,
            lister: async () => {
              await Promise.resolve(pageOne);
              throw partialFailure;
            },
          }),
        ).rejects.toThrow(/^Forgejo repository request failed\.$/);
        await expect(
          repos.syncOrganization({
            ...forgeOptions,
            lister: async () => ({
              repositories: [...pageOne, { ...row('two'), owner: 'other' }],
            }),
          }),
        ).rejects.toThrow(/^Invalid Forgejo organization listing\.$/);
        await expect(
          repos.syncOrganization({
            ...forgeOptions,
            baseUrl: 'https://other.example/api/v1',
            lister,
          }),
        ).rejects.toThrow(/stored repository host/);
        expect(await repos.findByProvider('forgejo')).toHaveLength(1);
        expect((await repos.get({ id: existingId }))?.missingSince).toBeNull();

        await expect(
          repos.syncOrganization({
            ...forgeOptions,
            lister: async () => ({
              repositories: [...pageOne, ...pageTwo],
            }),
          }),
        ).resolves.toMatchObject({ created: 2, listed: 2, vanished: 1 });
        expect(
          await repos.findByFullName('Acme', 'two', 'forgejo'),
        ).toMatchObject({
          ciState: 'unknown',
          description: '',
          defaultBranch: 'main',
          latestReleaseTag: '',
        });
      });
      await withTenant({ tenantId: tenantB }, async () => {
        expect(await repos.findByProvider('forgejo')).toHaveLength(1);
        expect(
          (await repos.get({ id: otherTenant.id as string }))?.missingSince,
        ).toBeNull();
      });
    });

    it('requires the active tenant for scoped Forgejo metadata and rejects a mismatched payload', async () => {
      enableTenancy();
      const tenantId = 'a2890b73-d156-4b54-ab68-e90281009fb4';
      const scope = {
        provider: 'forgejo' as const,
        owner: 'acme',
        repo: 'widgets',
        tenantId,
        baseUrl: 'https://forge.example',
      };
      const repos = await RepositoryCollection.create({ db });
      const repo = await withTenant({ tenantId }, () =>
        repos.getOrCreate(scope.owner, scope.repo, {
          providerType: 'forgejo',
          baseUrl: scope.baseUrl,
        }),
      );
      const upstream = vi
        .fn()
        .mockResolvedValueOnce({
          owner: 'other',
          name: 'widgets',
          isPrivate: false,
        })
        .mockResolvedValueOnce({
          owner: 'ACME',
          name: 'Widgets',
          isPrivate: true,
        });
      const client = repoClient({ getRepository: upstream });
      await expect(
        withRepositoryClient(scope, client, () => repo.sync()),
      ).rejects.toThrow(/active tenant context/);
      expect(upstream).not.toHaveBeenCalled();
      await withTenant({ tenantId }, () =>
        withRepositoryClient(scope, client, async () => {
          await expect(repo.sync()).rejects.toThrow(
            /^Invalid Forgejo repository metadata\.$/,
          );
          expect(repo.owner).toBe('acme');
          expect(repo.lastSyncedAt).toBeNull();
          await expect(repo.sync()).resolves.toMatchObject({
            owner: 'ACME',
            name: 'Widgets',
            description: '',
            defaultBranch: 'main',
          });
        }),
      );
    });

    it('redacts failures from the exact scoped Forgejo client', async () => {
      const repository = new Repository({
        db,
        owner: 'acme',
        name: 'widgets',
        providerType: 'forgejo',
        baseUrl: 'https://forge.example',
      });
      const client = repoClient({
        getRepository: vi.fn(async () => {
          throw new Error('request details', {
            cause: new Error('fixture-forgejo-credential'),
          });
        }),
      });
      await withRepositoryClient(
        {
          provider: 'forgejo',
          owner: 'acme',
          repo: 'widgets',
          baseUrl: repository.baseUrl,
        },
        client,
        async () => {
          await expect(repository.sync()).rejects.toThrow(
            /^Forgejo repository request failed\.$/,
          );
        },
      );
      expect(getRepository).not.toHaveBeenCalled();
      expect(repository.lastSyncedAt).toBeNull();
    });

    tenantIt(
      'rejects Forgejo project-board client calls and cross-provider Forgejo items on GitHub project boards',
      async () => {
        const projectProvider: ProjectProviderType = 'forgejo';
        const projects = await ProjectCollection.create({ db });
        const repos = await RepositoryCollection.create({ db });
        const issues = await IssueCollection.create({ db });
        const prs = await PullRequestCollection.create({ db });

        const forgejoProject = await projects.create({
          projectId: 'forgejo-board-1',
          title: 'Forgejo Board',
          providerType: projectProvider,
        });
        await forgejoProject.save();

        expect(
          (await projects.findByProvider('forgejo')).map((p) => p.id),
        ).toEqual([forgejoProject.id]);
        await expect(forgejoProject.getClient()).rejects.toThrow(
          "Project board client operations are not supported for provider 'forgejo'.",
        );
        await expect(forgejoProject.sync({ force: true })).rejects.toThrow(
          "Project board client operations are not supported for provider 'forgejo'.",
        );
        expect(getProject).not.toHaveBeenCalled();

        const forgejoRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'smrt',
          providerType: 'forgejo',
          baseUrl: 'https://git.happyvertical.com/api/v1/',
        });
        await forgejoRepo.save();

        const forgejoIssue = await issues.create({
          repositoryId: forgejoRepo.id as string,
          number: 42,
          nodeId: 'forgejo-issue-42',
          title: 'Forgejo issue',
        });
        await forgejoIssue.save();

        const forgejoPr = await prs.create({
          repositoryId: forgejoRepo.id as string,
          number: 99,
          nodeId: 'forgejo-pr-99',
          title: 'Forgejo PR',
        });
        await forgejoPr.save();

        const githubProject = await projects.create({
          projectId: 'PVT_kwDO123',
          title: 'GitHub Board',
          providerType: 'github',
        });
        await githubProject.save();

        await expect(githubProject.addItem(forgejoIssue)).rejects.toThrow(
          "Project board provider 'github' does not support items from 'forgejo' repositories.",
        );
        await expect(githubProject.moveItem(forgejoPr, 'Done')).rejects.toThrow(
          "Project board provider 'github' does not support items from 'forgejo' repositories.",
        );
        expect(getProject).not.toHaveBeenCalled();

        await forgejoIssue.getRepository();
        await forgejoPr.getRepository();
        expect(forgejoIssue.getUrl()).toBe(
          'https://git.happyvertical.com/happyvertical/smrt/issues/42',
        );
        expect(forgejoPr.getUrl()).toBe(
          'https://git.happyvertical.com/happyvertical/smrt/pulls/99',
        );

        const unconfiguredForgejoRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'local-only',
          providerType: 'forgejo',
        });
        await unconfiguredForgejoRepo.save();
        const unconfiguredIssue = await issues.create({
          repositoryId: unconfiguredForgejoRepo.id as string,
          number: 7,
          title: 'No host URL',
        });
        await unconfiguredIssue.save();
        await unconfiguredIssue.getRepository();
        expect(unconfiguredIssue.getUrl()).toBe('');

        // Stale or conflicting GitHub URLs persisted on a Forgejo repository never take precedence.
        forgejoRepo.url = 'https://github.com/happyvertical/smrt';
        await forgejoRepo.save();
        const reloadedForgejoIssue = await issues.get({
          id: forgejoIssue.id as string,
        });
        const reloadedForgejoPr = await prs.get({
          id: forgejoPr.id as string,
        });
        expect(reloadedForgejoIssue).toBeTruthy();
        expect(reloadedForgejoPr).toBeTruthy();
        if (!reloadedForgejoIssue || !reloadedForgejoPr) {
          throw new Error('Expected reloaded Forgejo items');
        }
        expect((await reloadedForgejoIssue.getRepository()).url).toBe(
          'https://github.com/happyvertical/smrt',
        );
        expect((await reloadedForgejoPr.getRepository()).url).toBe(
          'https://github.com/happyvertical/smrt',
        );
        expect(reloadedForgejoIssue.getUrl()).toBe(
          'https://git.happyvertical.com/happyvertical/smrt/issues/42',
        );
        expect(reloadedForgejoPr.getUrl()).toBe(
          'https://git.happyvertical.com/happyvertical/smrt/pulls/99',
        );

        unconfiguredForgejoRepo.url =
          'https://github.com/happyvertical/local-only';
        await unconfiguredForgejoRepo.save();
        const unconfiguredPr = await prs.create({
          repositoryId: unconfiguredForgejoRepo.id as string,
          number: 8,
          title: 'Conflicting GitHub URL without baseUrl',
        });
        await unconfiguredPr.save();
        const reloadedUnconfiguredIssue = await issues.get({
          id: unconfiguredIssue.id as string,
        });
        expect(reloadedUnconfiguredIssue).toBeTruthy();
        if (!reloadedUnconfiguredIssue) {
          throw new Error('Expected reloaded unconfigured Forgejo issue');
        }
        expect((await reloadedUnconfiguredIssue.getRepository()).url).toBe(
          'https://github.com/happyvertical/local-only',
        );
        expect((await unconfiguredPr.getRepository()).url).toBe(
          'https://github.com/happyvertical/local-only',
        );
        expect(reloadedUnconfiguredIssue.getUrl()).toBe('');
        expect(unconfiguredPr.getUrl()).toBe('');
      },
    );

    tenantIt(
      'rejects in-flight cold SDK client initializations and invalidates reassigned Issue/PullRequest repository relations',
      async () => {
        const fakeRepo = repoClient();
        const fakeProject = projectClient();
        let resolveRepoLookup!: (client: IRepository) => void;
        let resolveProjectLookup!: (client: IProject) => void;

        vi.mocked(getRepository).mockImplementationOnce(
          () =>
            new Promise<IRepository>((resolve) => {
              resolveRepoLookup = resolve;
            }),
        );
        vi.mocked(getProject).mockImplementationOnce(
          () =>
            new Promise<IProject>((resolve) => {
              resolveProjectLookup = resolve;
            }),
        );

        const repos = await RepositoryCollection.create({ db });
        const projects = await ProjectCollection.create({ db });
        const issues = await IssueCollection.create({ db });
        const prs = await PullRequestCollection.create({ db });

        const inFlightRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'in-flight',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await inFlightRepo.save();

        const pendingRepoSync = inFlightRepo.sync({ force: true });
        await Promise.resolve();
        inFlightRepo.providerType = 'forgejo';
        resolveRepoLookup(fakeRepo);
        await expect(pendingRepoSync).rejects.toThrow(
          "Repository client operations are not supported for provider 'forgejo'.",
        );
        expect(fakeRepo.getRepository).not.toHaveBeenCalled();
        await expect(inFlightRepo.getClient()).rejects.toThrow(
          "Repository client operations are not supported for provider 'forgejo'.",
        );
        expect(getRepository).toHaveBeenCalledTimes(1);

        const inFlightProject = await projects.create({
          projectId: 'in-flight-board',
          title: 'In-Flight Board',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await inFlightProject.save();

        const inFlightBoard = await inFlightProject.getBoard();
        if (!inFlightBoard) throw new Error('Expected in-flight board');
        const pendingProjectSync = inFlightProject.sync({ force: true });
        await vi.waitFor(() => {
          expect(getProject).toHaveBeenCalledTimes(1);
        });
        inFlightBoard.providerType = 'forgejo';
        resolveProjectLookup(fakeProject);
        await expect(pendingProjectSync).rejects.toThrow(
          "Project board client operations are not supported for provider 'forgejo'.",
        );
        expect(fakeProject.getProject).not.toHaveBeenCalled();
        await expect(inFlightProject.getClient()).rejects.toThrow(
          "Project board client operations are not supported for provider 'forgejo'.",
        );
        expect(getProject).toHaveBeenCalledTimes(1);

        // Reassigning repositoryId on a warm GitHub Issue/PullRequest invalidates _repository and _client.
        vi.mocked(getRepository).mockReset();
        vi.mocked(getProject).mockReset();
        vi.mocked(getRepository).mockResolvedValue(fakeRepo);
        vi.mocked(getProject).mockResolvedValue(fakeProject);

        const githubRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'reassigned',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await githubRepo.save();

        const forgejoRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'reassigned',
          providerType: 'forgejo',
          baseUrl: 'https://git.happyvertical.com',
          tokenConfigKey: 'FORGEJO_TOKEN',
        });
        await forgejoRepo.save();

        const githubBoard = await projects.create({
          projectId: 'github-board-reassign',
          title: 'GitHub Board',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await githubBoard.save();

        const reassignedIssue = await issues.create({
          repositoryId: githubRepo.id as string,
          number: 51,
          nodeId: 'I_reassign_51',
          title: 'Reassigned Issue',
        });
        await reassignedIssue.save();

        const reassignedPr = await prs.create({
          repositoryId: githubRepo.id as string,
          number: 52,
          nodeId: 'PR_reassign_52',
          title: 'Reassigned PR',
        });
        await reassignedPr.save();

        expect(await reassignedIssue.getClient()).toBe(fakeRepo);
        await reassignedPr.getRepository();
        expect(reassignedIssue.getUrl()).toBe(
          'https://github.com/happyvertical/reassigned/issues/51',
        );
        expect(reassignedPr.getUrl()).toBe(
          'https://github.com/happyvertical/reassigned/pull/52',
        );

        vi.mocked(getRepository).mockClear();
        reassignedIssue.repositoryId = forgejoRepo.id as string;
        reassignedPr.repositoryId = forgejoRepo.id as string;

        // Before reloading getRepository(), stale GitHub URLs must not be returned.
        expect(reassignedIssue.getUrl()).toBe('');
        expect(reassignedPr.getUrl()).toBe('');

        await expect(reassignedIssue.getClient()).rejects.toThrow(
          "Repository client operations are not supported for provider 'forgejo'.",
        );
        await expect(reassignedIssue.sync({ force: true })).rejects.toThrow(
          /target differs/i,
        );
        expect(getRepository).not.toHaveBeenCalled();

        await expect(githubBoard.addItem(reassignedIssue)).rejects.toThrow(
          "Project board provider 'github' does not support items from 'forgejo' repositories.",
        );
        await expect(
          githubBoard.moveItem(reassignedPr, 'Done'),
        ).rejects.toThrow(
          "Project board provider 'github' does not support items from 'forgejo' repositories.",
        );
        expect(getProject).not.toHaveBeenCalled();

        expect(reassignedIssue.getUrl()).toBe(
          'https://git.happyvertical.com/happyvertical/reassigned/issues/51',
        );
        expect(reassignedPr.getUrl()).toBe(
          'https://git.happyvertical.com/happyvertical/reassigned/pulls/52',
        );
      },
    );

    tenantIt(
      'invalidates warm cached GitHub clients on providerType change to forgejo and supports ProjectCollection.getOrCreate for forgejo',
      async () => {
        const fakeRepo = repoClient();
        const fakeProject = projectClient();
        vi.mocked(getRepository).mockResolvedValue(fakeRepo);
        vi.mocked(getProject).mockResolvedValue(fakeProject);

        const repos = await RepositoryCollection.create({ db });
        const projects = await ProjectCollection.create({ db });
        const issues = await IssueCollection.create({ db });

        const repo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'smrt',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await repo.save();
        const issue = await issues.create({
          repositoryId: repo.id as string,
          number: 10,
          title: 'Warm cache issue',
        });
        await issue.save();

        expect(await repo.getClient()).toBe(fakeRepo);
        expect(await issue.getClient()).toBe(fakeRepo);
        expect(getRepository).toHaveBeenCalledTimes(2);

        // Mutate providerType on the warm Repository (and Issue's cached repo) to forgejo.
        repo.providerType = 'forgejo';
        (await issue.getRepository()).providerType = 'forgejo';
        await expect(repo.getClient()).rejects.toThrow(
          "Repository client operations are not supported for provider 'forgejo'.",
        );
        await expect(repo.sync({ force: true })).rejects.toThrow(
          "Repository client operations are not supported for provider 'forgejo'.",
        );
        await expect(issue.getClient()).rejects.toThrow(
          "Repository client operations are not supported for provider 'forgejo'.",
        );
        expect(fakeRepo.getRepository).not.toHaveBeenCalled();

        // Exact Forgejo request-scoped client injection works for getClient(), sync({ force: true }), createIssue(), and createPullRequest().
        const scopedForgejo = repoClient({
          getRepository: vi.fn(async () => ({
            owner: 'happyvertical',
            name: 'smrt',
            description: 'Synced from scoped Forgejo client',
            defaultBranch: 'forgejo-main',
            isPrivate: true,
          })),
        });
        await withRepositoryClient(
          {
            provider: 'forgejo',
            owner: 'happyvertical',
            repo: 'smrt',
            tenantId: FIXTURE_TENANT,
          },
          scopedForgejo,
          async () => {
            expect(await repo.getClient()).toBe(scopedForgejo);
            await repo.sync({ force: true });
          },
        );
        expect(scopedForgejo.getRepository).toHaveBeenCalledTimes(1);
        const reloadedSyncedForgejoRepo = await repos.get({
          id: repo.id as string,
        });
        expect(reloadedSyncedForgejoRepo?.description).toBe(
          'Synced from scoped Forgejo client',
        );
        expect(reloadedSyncedForgejoRepo?.defaultBranch).toBe('forgejo-main');
        expect(reloadedSyncedForgejoRepo?.isPrivate).toBe(true);

        // Warm Repository sync that mutates providerType across the await getClient() microtask boundary dispatches zero SDK calls.
        const warmReclassifiedRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'warm-reclassified',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await warmReclassifiedRepo.save();
        expect(await warmReclassifiedRepo.getClient()).toBe(fakeRepo);
        vi.mocked(fakeRepo.getRepository).mockClear();

        const pendingWarmRepoSync = warmReclassifiedRepo.sync({ force: true });
        warmReclassifiedRepo.providerType = 'forgejo';
        await expect(pendingWarmRepoSync).rejects.toThrow(
          "Repository client operations are not supported for provider 'forgejo'.",
        );
        expect(fakeRepo.getRepository).not.toHaveBeenCalled();

        // Warm Project cache invalidation on providerType mutation to forgejo (both before and across the await getClient() boundary).
        const project = await projects.create({
          projectId: 'warm-board',
          title: 'Warm Board',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await project.save();
        expect(await project.getClient()).toBe(fakeProject);
        expect(getProject).toHaveBeenCalledTimes(1);

        const warmBoard = await project.getBoard();
        if (!warmBoard) throw new Error('Expected warm board');
        const pendingWarmProjectSync = warmBoard.sync({ force: true });
        warmBoard.providerType = 'forgejo';
        await expect(pendingWarmProjectSync).rejects.toThrow(
          "Project board client operations are not supported for provider 'forgejo'.",
        );
        expect(fakeProject.getProject).not.toHaveBeenCalled();

        await expect(project.getClient()).rejects.toThrow(
          "Project board client operations are not supported for provider 'forgejo'.",
        );
        await expect(project.sync({ force: true })).rejects.toThrow(
          "Project board client operations are not supported for provider 'forgejo'.",
        );
        expect(fakeProject.getProject).not.toHaveBeenCalled();

        // ProjectCollection.getOrCreate persists and returns a Forgejo project without remote board sync.
        vi.mocked(getProject).mockReset();
        const createdForgejoBoard = await withSystemContext(() =>
          projects.getOrCreate('forgejo-get-or-create', {
            title: 'Forgejo GetOrCreate',
            owner: 'happyvertical',
            providerType: 'forgejo',
          }),
        );
        expect(createdForgejoBoard.providerType).toBe('forgejo');
        expect(createdForgejoBoard.tokenConfigKey).toBe('FORGEJO_TOKEN');
        const foundAgain = await withSystemContext(() =>
          projects.getOrCreate('forgejo-get-or-create', {
            providerType: 'forgejo',
          }),
        );
        expect(foundAgain.id).toBe(createdForgejoBoard.id);
        expect(getProject).not.toHaveBeenCalled();

        // ProjectCollection.syncAll skips unsupported Forgejo boards and still syncs SDK-backed boards.
        const mixedSyncedClient = projectClient({
          getProject: vi.fn(async () => ({
            title: 'Mixed Synced GitHub Board',
            description: 'synced alongside forgejo',
            owner: 'happyvertical',
            url: 'https://github.com/orgs/happyvertical/projects/99',
            statuses: [{ name: 'Todo' }],
            fields: [],
          })),
        });
        vi.mocked(getProject).mockResolvedValue(mixedSyncedClient);
        const mixedTenant = { tenantId: 'mixed-sync-tenant' };
        let mixedGithubProjectId = '';
        const mixedSynced = await withTenant(mixedTenant, async () => {
          await projects.getOrCreate('mixed-forgejo-board', {
            title: 'Mixed Forgejo Board',
            owner: 'happyvertical',
            providerType: 'forgejo',
          });
          const ghProject = await projects.create({
            projectId: 'mixed-github-board',
            title: 'Mixed GitHub Board',
            owner: 'happyvertical',
            providerType: 'github',
            tokenConfigKey: TOKEN_KEY,
            tenantId: mixedTenant.tenantId,
          });
          await ghProject.save();
          mixedGithubProjectId = ghProject.id as string;
          return projects.syncAll({ force: true });
        });
        expect(mixedSynced.map((p) => p.projectId)).toEqual([
          'mixed-github-board',
        ]);
        expect(mixedSyncedClient.getProject).toHaveBeenCalledTimes(1);

        // syncAll syncs the exact board resolved once even if another Forgejo board is subsequently selected
        let switchedBoardOnce = false;
        const boardsForSwitch = await ProjectBoardCollection.create({ db });
        const resynced = await withTenant(mixedTenant, async () => {
          const ghOnly = await projects.get({ id: mixedGithubProjectId });
          if (!ghOnly) throw new Error('Expected mixed-github-board project');
          const originalBoard = await ghOnly.getBoard();
          if (!originalBoard) throw new Error('Expected original GitHub board');
          const realGetBoard = Project.prototype.getBoard;
          const spy = vi.spyOn(Project.prototype, 'getBoard');
          spy.mockImplementation(async function (this: Project) {
            const resolved = await realGetBoard.call(this);
            if (
              !switchedBoardOnce &&
              this.id === ghOnly.id &&
              resolved?.id === originalBoard.id
            ) {
              switchedBoardOnce = true;
              const fjBoard = await boardsForSwitch.create({
                projectId: ghOnly.id as string,
                providerProjectId: 'late-forgejo-board',
                providerType: 'forgejo',
                isDefault: true,
                tenantId: mixedTenant.tenantId,
              });
              await fjBoard.save();
            }
            return resolved;
          });
          try {
            return await projects.syncAll({ force: true });
          } finally {
            spy.mockRestore();
          }
        });
        expect(switchedBoardOnce).toBe(true);
        expect(resynced.map((p) => p.id)).toEqual([mixedGithubProjectId]);
        expect(mixedSyncedClient.getProject).toHaveBeenCalledTimes(2);
      },
    );

    tenantIt(
      'prevents post-read sync persistence into reclassified Forgejo rows, guards mid-flight Project board item reassignment, and surfaces remote IDs on post-create drift',
      async () => {
        const repos = await RepositoryCollection.create({ db });
        const projects = await ProjectCollection.create({ db });
        const issues = await IssueCollection.create({ db });
        const prs = await PullRequestCollection.create({ db });

        // 1. Repository.sync() & Project.sync() post-read reclassification before save:
        let resolveRepoRead!: (data: any) => void;
        const deferredReadRepoClient = repoClient({
          getRepository: vi.fn(
            () =>
              new Promise((resolve) => {
                resolveRepoRead = resolve;
              }),
          ),
        });
        let resolveProjectRead!: (data: any) => void;
        const deferredReadProjectClient = projectClient({
          getProject: vi.fn(
            () =>
              new Promise((resolve) => {
                resolveProjectRead = resolve;
              }),
          ),
        });
        vi.mocked(getRepository).mockResolvedValueOnce(deferredReadRepoClient);
        vi.mocked(getProject).mockResolvedValueOnce(deferredReadProjectClient);

        const postReadRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'post-read-repo',
          description: 'original-forgejo-safe-desc',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await postReadRepo.save();

        const pendingPostReadRepoSync = postReadRepo.sync({ force: true });
        await vi.waitFor(() => {
          expect(deferredReadRepoClient.getRepository).toHaveBeenCalledTimes(1);
        });
        // Reclassify while the SDK read is in flight (and schedule another microtask hop).
        resolveRepoRead({
          owner: 'happyvertical',
          name: 'post-read-repo',
          description: 'github-overwritten-desc',
          defaultBranch: 'github-main',
          isPrivate: true,
        });
        postReadRepo.providerType = 'forgejo';
        await expect(pendingPostReadRepoSync).rejects.toThrow(
          "Repository client operations are not supported for provider 'forgejo'.",
        );
        const storedPostReadRepo = await repos.get({
          id: postReadRepo.id as string,
        });
        expect(storedPostReadRepo?.description).toBe(
          'original-forgejo-safe-desc',
        );

        const postReadProject = await projects.create({
          projectId: 'post-read-board',
          title: 'Original Board Title',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await postReadProject.save();

        const postReadBoard = await postReadProject.getBoard();
        if (!postReadBoard) throw new Error('Expected post-read board');
        const pendingPostReadProjectSync = postReadProject.sync({
          force: true,
        });
        await vi.waitFor(() => {
          expect(deferredReadProjectClient.getProject).toHaveBeenCalledTimes(1);
        });
        resolveProjectRead({
          title: 'GitHub Board Overwrite',
          description: 'from github',
          owner: 'happyvertical',
          url: 'https://github.com/orgs/happyvertical/projects/1',
          statuses: [{ name: 'Done' }],
          fields: [],
        });
        postReadBoard.providerType = 'forgejo';
        await expect(pendingPostReadProjectSync).rejects.toThrow(
          "Project board client operations are not supported for provider 'forgejo'.",
        );
        const storedPostReadProject = await projects.get({
          id: postReadProject.id as string,
        });
        expect(storedPostReadProject?.title).toBe('Original Board Title');

        // 2. Project.addItem & Project.moveItem item reassignment while awaiting board client / listItems:
        const githubRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'board-guard-gh',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await githubRepo.save();
        const forgejoRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'board-guard-fj',
          providerType: 'forgejo',
          baseUrl: 'https://git.happyvertical.com',
          tokenConfigKey: 'FORGEJO_TOKEN',
        });
        await forgejoRepo.save();

        const movingIssue = await issues.create({
          repositoryId: githubRepo.id as string,
          number: 61,
          nodeId: 'I_moving_61',
          title: 'Moving Issue',
        });
        await movingIssue.save();
        const movingPr = await prs.create({
          repositoryId: githubRepo.id as string,
          number: 62,
          nodeId: 'PR_moving_62',
          title: 'Moving PR',
        });
        await movingPr.save();

        let resolveAddItemBoardClient!: (client: any) => void;
        const boardClientForAdd = projectClient();
        vi.mocked(getProject).mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveAddItemBoardClient = resolve;
            }),
        );
        const boardForAdd = await projects.create({
          projectId: 'board-for-add',
          title: 'Board For Add',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await boardForAdd.save();

        const pendingAdd = boardForAdd.addItem(movingIssue);
        await vi.waitFor(() => {
          expect(resolveAddItemBoardClient).toBeTypeOf('function');
        });
        movingIssue.repositoryId = forgejoRepo.id as string;
        movingIssue.nodeId = 'FORGEJO_NODE_61';
        resolveAddItemBoardClient(boardClientForAdd);
        await expect(pendingAdd).rejects.toThrow(
          'Project item repository or identity changed while board operation was in progress.',
        );
        expect(boardClientForAdd.addItem).not.toHaveBeenCalled();

        let resolveListItems!: (items: any[]) => void;
        const boardClientForMove = projectClient({
          listItems: vi.fn(
            () =>
              new Promise((resolve) => {
                resolveListItems = resolve;
              }),
          ),
        });
        vi.mocked(getProject).mockResolvedValueOnce(boardClientForMove);
        const boardForMove = await projects.create({
          projectId: 'board-for-move',
          title: 'Board For Move',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await boardForMove.save();

        const pendingMove = boardForMove.moveItem(movingPr, 'Done');
        await vi.waitFor(() => {
          expect(boardClientForMove.listItems).toHaveBeenCalledTimes(1);
        });
        movingPr.repositoryId = forgejoRepo.id as string;
        resolveListItems([{ id: 'PVTI_62', contentId: 'PR_moving_62' }]);
        await expect(pendingMove).rejects.toThrow(
          'Project item repository or identity changed while board operation was in progress.',
        );
        expect(boardClientForMove.updateItemStatus).not.toHaveBeenCalled();

        // 3. Deferred createIssue() that succeeds remotely during a repository identity/provider change preserves remoteId & remoteResult:
        let resolveRemoteCreateIssue!: (created: any) => void;
        const createDriftClient = repoClient({
          createIssue: vi.fn(
            () =>
              new Promise((resolve) => {
                resolveRemoteCreateIssue = resolve;
              }),
          ),
        });
        vi.mocked(getRepository).mockResolvedValueOnce(createDriftClient);

        const createDriftRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'create-drift',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await createDriftRepo.save();

        const pendingCreateIssue = createDriftRepo.createIssue({
          title: 'Created remotely before drift',
          body: 'Needs reconciliation',
        });
        await vi.waitFor(() => {
          expect(createDriftClient.createIssue).toHaveBeenCalledTimes(1);
        });
        createDriftRepo.providerType = 'forgejo';
        resolveRemoteCreateIssue(
          sdkIssue({
            number: 77,
            id: 'I_remote_77',
            title: 'Created remotely before drift',
          }),
        );

        let caughtCreateError: unknown;
        try {
          await pendingCreateIssue;
        } catch (error) {
          caughtCreateError = error;
        }
        expect(caughtCreateError).toBeInstanceOf(
          RepositoryRemoteCreateReconciliationError,
        );
        const reconcileError =
          caughtCreateError as RepositoryRemoteCreateReconciliationError<{
            id: string;
            number: number;
          }>;
        expect(reconcileError.operation).toBe('createIssue');
        expect(reconcileError.remoteId).toBe('I_remote_77');
        expect(reconcileError.remoteNumber).toBe(77);
        expect(reconcileError.remoteResult.id).toBe('I_remote_77');

        const orphanedLocalIssues = await issues.list({
          where: { repositoryId: createDriftRepo.id as string },
        });
        expect(orphanedLocalIssues).toHaveLength(0);

        // 4. Reclassification during a deferred beforeSave hook inside Repository.sync() & Project.sync() aborts before SQL write:
        vi.mocked(getRepository).mockResolvedValueOnce(
          repoClient({
            getRepository: vi.fn(async () => ({
              owner: 'happyvertical',
              name: 'deferred-save-repo',
              description: 'github-during-beforesave',
              defaultBranch: 'github-main',
              isPrivate: true,
            })),
          }),
        );
        const saveHookRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'deferred-save-repo',
          description: 'initial-repo-desc',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await saveHookRepo.save();

        vi.mocked(getProject).mockResolvedValueOnce(
          projectClient({
            getProject: vi.fn(async () => ({
              title: 'GitHub Title During BeforeSave',
              description: 'from github',
              owner: 'happyvertical',
              url: 'https://github.com/orgs/happyvertical/projects/9',
              statuses: [{ name: 'Done' }],
              fields: [],
            })),
          }),
        );
        const saveHookProject = await projects.create({
          projectId: 'deferred-save-board',
          title: 'Initial Board Title',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await saveHookProject.save();
        const saveHookBoard = await saveHookProject.getBoard();
        if (!saveHookBoard) throw new Error('Expected save-hook board');

        let releaseRepoBeforeSave!: () => void;
        let repoBeforeSaveReached = false;
        let releaseProjectBeforeSave!: () => void;
        let projectBeforeSaveReached = false;

        GlobalInterceptors.register({
          name: 'test-sync-deferred-beforesave-reclassify',
          async beforeSave(instance: any) {
            if (instance === saveHookRepo) {
              repoBeforeSaveReached = true;
              await new Promise<void>((resolve) => {
                releaseRepoBeforeSave = resolve;
              });
            } else if (instance === saveHookBoard) {
              projectBeforeSaveReached = true;
              await new Promise<void>((resolve) => {
                releaseProjectBeforeSave = resolve;
              });
            }
          },
        });
        try {
          const pendingHookRepoSync = saveHookRepo.sync({ force: true });
          await vi.waitFor(() => {
            expect(repoBeforeSaveReached).toBe(true);
          });
          saveHookRepo.providerType = 'forgejo';
          releaseRepoBeforeSave();
          await expect(pendingHookRepoSync).rejects.toThrow(
            "Repository client operations are not supported for provider 'forgejo'.",
          );
          expect(saveHookRepo.description).toBe('initial-repo-desc');
          const reloadedHookRepo = await repos.get({
            id: saveHookRepo.id as string,
          });
          expect(reloadedHookRepo?.providerType).toBe('github');
          expect(reloadedHookRepo?.description).toBe('initial-repo-desc');

          const pendingHookProjectSync = saveHookProject.sync({ force: true });
          await vi.waitFor(() => {
            expect(projectBeforeSaveReached).toBe(true);
          });
          saveHookBoard.providerType = 'forgejo';
          releaseProjectBeforeSave();
          await expect(pendingHookProjectSync).rejects.toThrow(
            "Project board client operations are not supported for provider 'forgejo'.",
          );
          expect(saveHookBoard.title).toBe('Initial Board Title');
          const reloadedHookProject = await projects.get({
            id: saveHookProject.id as string,
          });
          expect((await reloadedHookProject?.getBoard())?.providerType).toBe(
            'github',
          );
          expect((await reloadedHookProject?.getBoard())?.title).toBe(
            'Initial Board Title',
          );
        } finally {
          GlobalInterceptors.unregister(
            'test-sync-deferred-beforesave-reclassify',
          );
        }

        // 5. Project.moveItem rejects board projectId drift between listItems() and updateItemStatus():
        let resolveBoardDriftList!: (items: any[]) => void;
        const boardDriftClient = projectClient({
          listItems: vi.fn(
            () =>
              new Promise((resolve) => {
                resolveBoardDriftList = resolve;
              }),
          ),
        });
        vi.mocked(getProject).mockResolvedValueOnce(boardDriftClient);
        const driftingBoard = await projects.create({
          projectId: 'board-a',
          title: 'Board A',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await driftingBoard.save();
        const driftingProjectBoard = await driftingBoard.getBoard();
        if (!driftingProjectBoard) throw new Error('Expected drifting board');
        const stableGithubIssue = await issues.create({
          repositoryId: githubRepo.id as string,
          number: 63,
          nodeId: 'I_stable_63',
          title: 'Stable Issue',
        });
        await stableGithubIssue.save();

        const pendingBoardDriftMove = driftingBoard.moveItem(
          stableGithubIssue,
          'Done',
        );
        await vi.waitFor(() => {
          expect(boardDriftClient.listItems).toHaveBeenCalledTimes(1);
        });
        driftingProjectBoard.providerProjectId = 'board-b';
        resolveBoardDriftList([
          { id: 'PVTI_OLD_BOARD', contentId: 'I_stable_63' },
        ]);
        await expect(pendingBoardDriftMove).rejects.toThrow(
          'Project provider or identity changed while operation was in progress.',
        );
        expect(boardDriftClient.updateItemStatus).not.toHaveBeenCalled();

        // 6. Local persistence failure after remote createIssue() still preserves remoteId & cause in RepositoryRemoteCreateReconciliationError:
        const localSaveFailClient = repoClient({
          createIssue: vi.fn(async () =>
            sdkIssue({
              number: 88,
              id: 'I_remote_88',
              title: 'Remote created before local save error',
            }),
          ),
        });
        vi.mocked(getRepository).mockResolvedValueOnce(localSaveFailClient);
        const localSaveFailRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'save-fail-repo',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await localSaveFailRepo.save();

        GlobalInterceptors.register({
          name: 'test-fail-local-issue-save',
          beforeSave(instance: any) {
            if (instance instanceof Issue && instance.number === 88) {
              throw new Error('simulated sqlite write failure');
            }
          },
        });
        let caughtLocalFailError: unknown;
        try {
          await localSaveFailRepo.createIssue({
            title: 'Remote created before local save error',
            body: 'Should preserve remote ID',
          });
        } catch (error) {
          caughtLocalFailError = error;
        } finally {
          GlobalInterceptors.unregister('test-fail-local-issue-save');
        }
        expect(caughtLocalFailError).toBeInstanceOf(
          RepositoryRemoteCreateReconciliationError,
        );
        const localFailReconcile =
          caughtLocalFailError as RepositoryRemoteCreateReconciliationError<{
            id: string;
            number: number;
          }>;
        expect(localFailReconcile.operation).toBe('createIssue');
        expect(localFailReconcile.remoteId).toBe('I_remote_88');
        expect(localFailReconcile.remoteNumber).toBe(88);
        expect(localFailReconcile.message).toContain(
          'reconcile remote resource',
        );
        expect(localFailReconcile.message).not.toContain(
          'simulated sqlite write failure',
        );
        expect(localFailReconcile.cause).toBeInstanceOf(Error);

        // 7. Label.createInRepository() & Label.updateInRepository() reject repositoryId reassignment to Forgejo during repository lookup:
        const { Label } = await import('../models/Label');
        const labelClient = repoClient({
          createLabel: vi.fn(async () => {}),
          updateLabel: vi.fn(async () => {}),
        });
        vi.mocked(getRepository).mockResolvedValue(labelClient);

        const reassigningLabel = new Label({
          db,
          repositoryId: githubRepo.id as string,
          name: 'security',
          color: 'ff0000',
          description: 'Security label',
        });
        await reassigningLabel.initialize();

        const origCollectionGet = RepositoryCollection.prototype.get;
        let getIntercepted = false;
        vi.spyOn(RepositoryCollection.prototype, 'get').mockImplementationOnce(
          async function (this: RepositoryCollection, filter: any) {
            const loaded = await origCollectionGet.call(this, filter);
            getIntercepted = true;
            reassigningLabel.repositoryId = forgejoRepo.id as string;
            return loaded;
          },
        );

        await expect(reassigningLabel.createInRepository()).rejects.toThrow(
          'Label repository or fields changed while operation was in progress.',
        );
        expect(getIntercepted).toBe(true);
        expect(labelClient.createLabel).not.toHaveBeenCalled();

        // Same protection on updateInRepository():
        reassigningLabel.repositoryId = githubRepo.id as string;
        vi.spyOn(RepositoryCollection.prototype, 'get').mockImplementationOnce(
          async function (this: RepositoryCollection, filter: any) {
            const loaded = await origCollectionGet.call(this, filter);
            reassigningLabel.repositoryId = forgejoRepo.id as string;
            return loaded;
          },
        );
        await expect(reassigningLabel.updateInRepository()).rejects.toThrow(
          'Label repository or fields changed while operation was in progress.',
        );
        expect(labelClient.updateLabel).not.toHaveBeenCalled();

        // 8. A failing overlapping sync cannot persist its response through the first sync's save.
        let repoReads = 0;
        const overlapRepoClient = repoClient({
          getRepository: vi.fn(async () => ({
            owner: 'happyvertical',
            name: 'overlap-repo',
            description: `repository response ${++repoReads}`,
            defaultBranch: 'main',
            isPrivate: true,
          })),
        });
        vi.mocked(getRepository).mockResolvedValue(overlapRepoClient);
        const overlapRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'overlap-repo',
          description: 'safe-before-overlap',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await overlapRepo.save();

        let projectReads = 0;
        const overlapProjectClient = projectClient({
          getProject: vi.fn(async () => ({
            title: `project response ${++projectReads}`,
            description: 'from github',
            owner: 'happyvertical',
            url: 'https://github.com/orgs/happyvertical/projects/99',
            statuses: [{ name: 'Todo' }],
            fields: [],
          })),
        });
        vi.mocked(getProject).mockResolvedValue(overlapProjectClient);
        const overlapProject = await projects.create({
          projectId: 'overlap-board',
          title: 'Safe Overlap Board',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await overlapProject.save();

        let repoSaveCallCount = 0;
        let releaseFirstRepoSave!: () => void;
        const overlapBoard = await overlapProject.getBoard();
        if (!overlapBoard) throw new Error('Expected overlap board');

        let firstRepoSavePaused = false;
        let projectSaveCallCount = 0;
        let releaseFirstProjectSave!: () => void;
        let firstProjectSavePaused = false;

        GlobalInterceptors.register({
          name: 'test-overlapping-guarded-saves',
          async beforeSave(instance: any) {
            if (instance === overlapRepo) {
              repoSaveCallCount += 1;
              if (repoSaveCallCount === 1) {
                firstRepoSavePaused = true;
                await new Promise<void>((resolve) => {
                  releaseFirstRepoSave = resolve;
                });
              } else {
                throw new Error('second overlapping repo save failed');
              }
            } else if (instance === overlapBoard) {
              projectSaveCallCount += 1;
              if (projectSaveCallCount === 1) {
                firstProjectSavePaused = true;
                await new Promise<void>((resolve) => {
                  releaseFirstProjectSave = resolve;
                });
              } else {
                throw new Error('second overlapping project save failed');
              }
            }
          },
        });
        try {
          const firstRepoSync = overlapRepo.sync({ force: true });
          await vi.waitFor(() => {
            expect(firstRepoSavePaused).toBe(true);
          });
          const secondRepoSync = overlapRepo.sync({ force: true });
          const secondRepoFailure = expect(secondRepoSync).rejects.toThrow(
            'Operation failed: save in Repository',
          );
          await new Promise<void>((resolve) => setImmediate(resolve));
          releaseFirstRepoSave();
          expect(repoReads).toBe(1);
          await firstRepoSync;
          await secondRepoFailure;
          const reloadedOverlapRepo = await repos.get({
            id: overlapRepo.id as string,
          });
          expect(reloadedOverlapRepo?.providerType).toBe('github');
          expect(repoReads).toBe(2);
          expect(reloadedOverlapRepo?.description).toBe(
            'repository response 1',
          );
          expect(overlapRepo.description).toBe('repository response 1');

          const firstProjectSync = overlapBoard.sync({ force: true });
          await vi.waitFor(() => {
            expect(firstProjectSavePaused).toBe(true);
          });
          const secondProjectSync = overlapBoard.sync({ force: true });
          const secondProjectFailure = expect(
            secondProjectSync,
          ).rejects.toThrow('Operation failed: save in ProjectBoard');
          await new Promise<void>((resolve) => setImmediate(resolve));
          releaseFirstProjectSave();
          expect(projectReads).toBe(1);
          await firstProjectSync;
          await secondProjectFailure;
          const reloadedOverlapProject = await projects.get({
            id: overlapProject.id as string,
          });
          const reloadedOverlapBoard = await reloadedOverlapProject?.getBoard();
          expect(reloadedOverlapBoard?.providerType).toBe('github');
          expect(projectReads).toBe(2);
          expect(reloadedOverlapBoard?.title).toBe('project response 1');
          expect(overlapBoard.title).toBe('project response 1');
        } finally {
          GlobalInterceptors.unregister('test-overlapping-guarded-saves');
        }

        // 9. First sync retains the committed row and metadata when an afterSave hook fails.
        vi.mocked(getRepository).mockResolvedValueOnce(
          repoClient({
            getRepository: vi.fn(async () => ({
              owner: 'happyvertical',
              name: 'first-save-repo',
              description: 'persisted on first sync',
              defaultBranch: 'main',
              isPrivate: false,
            })),
          }),
        );
        const unsavedRepo = new Repository({
          db,
          owner: 'happyvertical',
          name: 'first-save-repo',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await unsavedRepo.initialize();
        expect(unsavedRepo.id || '').toBe('');

        vi.mocked(getProject).mockResolvedValueOnce(
          projectClient({
            getProject: vi.fn(async () => ({
              title: 'Persisted On First Sync',
              description: 'first board sync',
              owner: 'happyvertical',
              url: 'https://github.com/orgs/happyvertical/projects/42',
              statuses: [{ name: 'Ready' }],
              fields: [],
            })),
          }),
        );
        const owningProject = await projects.create({
          tenantId: FIXTURE_TENANT,
          title: 'First Save Owning Project',
        });
        await owningProject.save();
        const otherOwningProject = await projects.create({
          tenantId: FIXTURE_TENANT,
          title: 'Other Owning Project',
        });
        await otherOwningProject.save();
        const boards = await ProjectBoardCollection.create({ db });
        const unsavedBoard = new ProjectBoard({
          db,
          tenantId: FIXTURE_TENANT,
          projectId: owningProject.id as string,
          providerProjectId: 'first-save-board',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await unsavedBoard.initialize();
        expect(unsavedBoard.id || '').toBe('');

        GlobalInterceptors.register({
          name: 'test-first-sync-after-save-failure',
          afterSave(instance) {
            if (instance === unsavedRepo) {
              throw new Error('first sync afterSave failed');
            }
            if (instance === unsavedBoard) {
              // Mutate projectId inside afterSave before throwing to verify binding locks to the written owner
              unsavedBoard.projectId = otherOwningProject.id as string;
              throw new Error('first sync afterSave failed');
            }
          },
        });
        try {
          await expect(unsavedRepo.sync({ force: true })).rejects.toThrow(
            'Operation failed: save in Repository',
          );
          await expect(unsavedBoard.sync({ force: true })).rejects.toThrow(
            'Operation failed: save in ProjectBoard',
          );
        } finally {
          GlobalInterceptors.unregister('test-first-sync-after-save-failure');
        }

        expect(unsavedRepo.isPersisted).toBe(true);
        expect(unsavedRepo.id).toBeTruthy();
        expect(unsavedRepo.slug).toBeTruthy();
        expect(unsavedRepo.description).toBe('persisted on first sync');
        const loadedUnsavedRepo = await repos.get({
          id: unsavedRepo.id as string,
        });
        expect(loadedUnsavedRepo?.description).toBe('persisted on first sync');

        expect(unsavedBoard.isPersisted).toBe(true);
        expect(unsavedBoard.id).toBeTruthy();
        expect(unsavedBoard.slug).toBeTruthy();
        expect(unsavedBoard.title).toBe('Persisted On First Sync');
        const loadedUnsavedBoard = await boards.get({
          id: unsavedBoard.id as string,
        });
        expect(loadedUnsavedBoard?.title).toBe('Persisted On First Sync');

        // Failed post-write afterSave hook still locks board ownership to the committed owner even when mutated inside the hook
        await expect(unsavedBoard.save()).rejects.toThrow(
          'A project board cannot change project or tenant.',
        );
        unsavedBoard.projectId = owningProject.id as string;

        // First-save rejects beforeSave owner mutation and blocks concurrent owner move while afterSave is pending
        const beforeSaveMutatedBoard = new ProjectBoard({
          db,
          tenantId: FIXTURE_TENANT,
          projectId: owningProject.id as string,
          providerProjectId: 'beforesave-mutated-board',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await beforeSaveMutatedBoard.initialize();
        const pausedAfterSaveBoard = new ProjectBoard({
          db,
          tenantId: FIXTURE_TENANT,
          projectId: owningProject.id as string,
          providerProjectId: 'paused-aftersave-board',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await pausedAfterSaveBoard.initialize();
        let pausedAfterSaveReached = false;
        let releasePausedAfterSave!: () => void;
        GlobalInterceptors.register({
          name: 'test-board-first-save-owner-guards',
          beforeSave(instance) {
            if (instance === beforeSaveMutatedBoard) {
              beforeSaveMutatedBoard.projectId =
                otherOwningProject.id as string;
            }
          },
          async afterSave(instance) {
            if (instance === pausedAfterSaveBoard) {
              pausedAfterSaveReached = true;
              await new Promise<void>((resolve) => {
                releasePausedAfterSave = resolve;
              });
            }
          },
        });
        try {
          await expect(beforeSaveMutatedBoard.save()).rejects.toThrow(
            'A project board cannot change project or tenant.',
          );
          expect(beforeSaveMutatedBoard.isPersisted).toBe(false);

          const pendingFirstSave = pausedAfterSaveBoard.save();
          await vi.waitFor(() => {
            expect(pausedAfterSaveReached).toBe(true);
          });
          pausedAfterSaveBoard.projectId = otherOwningProject.id as string;
          await expect(pausedAfterSaveBoard.save()).rejects.toThrow(
            'A project board cannot change project or tenant.',
          );
          pausedAfterSaveBoard.projectId = owningProject.id as string;
          releasePausedAfterSave();
          await pendingFirstSave;
          const reloadedPausedBoard = await boards.get({
            id: pausedAfterSaveBoard.id as string,
          });
          expect(reloadedPausedBoard?.projectId).toBe(owningProject.id);

          // Ordinary save afterSave hook can still call board.sync() when lastSyncedAt is unset
          const afterSaveSyncClient = projectClient({
            getProject: vi.fn(async () => ({
              title: 'Synced From AfterSave Hook',
              description: 'hook sync succeeded',
              owner: 'happyvertical',
              url: 'https://github.com/orgs/happyvertical/projects/77',
              statuses: [{ name: 'Todo' }],
              fields: [],
            })),
          });
          vi.mocked(getProject).mockResolvedValueOnce(afterSaveSyncClient);
          const hookSyncBoard = new ProjectBoard({
            db,
            tenantId: FIXTURE_TENANT,
            projectId: owningProject.id as string,
            providerProjectId: 'aftersave-sync-board',
            providerType: 'github',
            tokenConfigKey: TOKEN_KEY,
          });
          await hookSyncBoard.initialize();
          GlobalInterceptors.register({
            name: 'test-board-aftersave-can-sync',
            async afterSave(instance) {
              if (instance === hookSyncBoard && !hookSyncBoard.lastSyncedAt) {
                await hookSyncBoard.sync({ force: true });
              }
            },
          });
          try {
            await hookSyncBoard.save();
          } finally {
            GlobalInterceptors.unregister('test-board-aftersave-can-sync');
          }
          expect(hookSyncBoard.title).toBe('Synced From AfterSave Hook');
          expect(afterSaveSyncClient.getProject).toHaveBeenCalledTimes(1);
        } finally {
          GlobalInterceptors.unregister('test-board-first-save-owner-guards');
        }

        // 10. Request-scoped sync() accepts canonical owner/repository spelling returned by the provider:
        const canonicalGithubRepo = await repos.create({
          tenantId: FIXTURE_TENANT,
          owner: 'happyvertical',
          name: 'smrt-canonical',
          providerType: 'github',
          tokenConfigKey: TOKEN_KEY,
        });
        await canonicalGithubRepo.save();
        const canonicalScopedClient = repoClient({
          getRepository: vi.fn(async () => ({
            owner: 'HappyVertical',
            name: 'SMRT-Canonical',
            description: 'Canonical casing persisted',
            defaultBranch: 'main',
            isPrivate: true,
          })),
        });
        await withRepositoryClient(
          {
            provider: 'github',
            owner: 'happyvertical',
            repo: 'smrt-canonical',
            tenantId: FIXTURE_TENANT,
          },
          canonicalScopedClient,
          async () => {
            await canonicalGithubRepo.sync({ force: true });
          },
        );
        const reloadedCanonicalRepo = await repos.get({
          id: canonicalGithubRepo.id as string,
        });
        expect(reloadedCanonicalRepo?.owner).toBe('HappyVertical');
        expect(reloadedCanonicalRepo?.name).toBe('SMRT-Canonical');
        expect(reloadedCanonicalRepo?.fullName).toBe(
          'HappyVertical/SMRT-Canonical',
        );
        expect(reloadedCanonicalRepo?.description).toBe(
          'Canonical casing persisted',
        );
      },
    );

    it('rejects cached cross-tenant item repositories on board operations unless authorized by system context', async () => {
      const repos = await RepositoryCollection.create({ db });
      const issues = await IssueCollection.create({ db });
      const prs = await PullRequestCollection.create({ db });
      const projects = await ProjectCollection.create({ db });

      const tenantARepo = await repos.create({
        owner: 'happyvertical',
        name: 'tenant-a-repo',
        providerType: 'github',
        tokenConfigKey: TOKEN_KEY,
        tenantId: FIXTURE_TENANT,
      });
      await tenantARepo.save();

      const [tenantAIssue, secondTenantAIssue, tenantAPr] = await withTenant(
        { tenantId: FIXTURE_TENANT },
        async () => {
          const issue = await issues.create({
            repositoryId: tenantARepo.id as string,
            number: 71,
            nodeId: 'I_tenant_a_71',
            title: 'Tenant A Issue',
          });
          const secondIssue = await issues.create({
            repositoryId: tenantARepo.id as string,
            number: 72,
            nodeId: 'I_tenant_a_72',
            title: 'Second Tenant A Issue',
          });
          const pr = await prs.create({
            repositoryId: tenantARepo.id as string,
            number: 73,
            nodeId: 'PR_tenant_a_73',
            title: 'Tenant A PR',
          });
          for (const discussion of [issue, secondIssue, pr]) {
            expect((await discussion.getRepository()).id).toBe(tenantARepo.id);
          }
          return [issue, secondIssue, pr] as const;
        },
      );

      const tenantBBoard = await projects.create({
        projectId: 'tenant-b-board',
        title: 'Tenant B Board',
        providerType: 'github',
        tokenConfigKey: TOKEN_KEY,
        tenantId: '74014ca3-18ec-4e3f-b063-e1279748c260',
      });
      await tenantBBoard.save();

      const boardClient = projectClient({
        addItem: vi.fn(async (contentId: string) => ({
          id: `PVTI_${contentId}`,
          contentId,
        })),
        listItems: vi.fn(async () => [
          {
            id: 'PVTI_73',
            contentId: 'PR_tenant_a_73',
          },
        ]),
        updateItemStatus: vi.fn(async () => undefined),
      });
      vi.mocked(getProject).mockResolvedValue(boardClient);

      // Under tenant-b, cached tenant-a repository and tenant-a item are rejected before dispatch
      await withTenant(
        { tenantId: '74014ca3-18ec-4e3f-b063-e1279748c260' },
        async () => {
          await expect(tenantBBoard.addItem(tenantAIssue)).rejects.toThrow(
            'Provider client does not match the active tenant context.',
          );
          await expect(
            tenantBBoard.addItem(secondTenantAIssue),
          ).rejects.toThrow(
            'Provider client does not match the active tenant context.',
          );
          await expect(
            tenantBBoard.moveItem(tenantAPr, 'Done'),
          ).rejects.toThrow(
            'Provider client does not match the active tenant context.',
          );
        },
      );
      expect(boardClient.addItem).not.toHaveBeenCalled();
      expect(boardClient.listItems).not.toHaveBeenCalled();
      expect(boardClient.updateItemStatus).not.toHaveBeenCalled();

      // Outside a tenant context (context-free service), cross-tenant item/repo is still rejected
      await expect(tenantBBoard.addItem(tenantAIssue)).rejects.toThrow(
        'Project item or repository does not match the project tenant.',
      );
      await expect(tenantBBoard.addItem(secondTenantAIssue)).rejects.toThrow(
        'Project item or repository does not match the project tenant.',
      );
      expect(boardClient.addItem).not.toHaveBeenCalled();

      // Explicit system context preserves authorized cross-tenant board dispatch
      await withSystemContext(async () => {
        const added = await tenantBBoard.addItem(secondTenantAIssue);
        expect(added.contentId).toBe('I_tenant_a_72');
        await tenantBBoard.moveItem(tenantAPr, 'Done');
      });
      expect(boardClient.addItem).toHaveBeenCalledWith('I_tenant_a_72');
      expect(boardClient.updateItemStatus).toHaveBeenCalledWith(
        'PVTI_73',
        'Done',
      );

      // Global board also rejects tenant-scoped items/repositories unless authorized by system context
      const globalBoard = await projects.create({
        projectId: 'global-shared-board',
        title: 'Global Shared Board',
        providerType: 'github',
        tokenConfigKey: TOKEN_KEY,
        tenantId: null,
      });
      await globalBoard.save();

      const globalBoardClient = projectClient({
        addItem: vi.fn(async (contentId: string) => ({
          id: `PVTI_global_${contentId}`,
          contentId,
        })),
        listItems: vi.fn(async () => [
          {
            id: 'PVTI_global_73',
            contentId: 'PR_tenant_a_73',
          },
        ]),
        updateItemStatus: vi.fn(async () => undefined),
      });
      vi.mocked(getProject).mockResolvedValue(globalBoardClient);

      const globalProjectBoard = await globalBoard.getBoard();
      if (!globalProjectBoard) throw new Error('Expected global board');

      // Context-free global board reads work, while active-tenant reads on a global board are rejected
      expect(await globalProjectBoard.listItems()).toHaveLength(1);
      await withTenant({ tenantId: FIXTURE_TENANT }, async () => {
        await expect(globalProjectBoard.listItems()).rejects.toThrow(
          'Project is outside the active tenant.',
        );
      });
      vi.mocked(globalBoardClient.listItems).mockClear();

      await withTenant({ tenantId: FIXTURE_TENANT }, async () => {
        await expect(globalBoard.addItem(tenantAIssue)).rejects.toThrow(
          /outside the active tenant|does not match the project tenant/i,
        );
        await expect(globalProjectBoard.addItem(tenantAIssue)).rejects.toThrow(
          'Project item or repository does not match the project tenant.',
        );
        await expect(
          globalProjectBoard.addItem(secondTenantAIssue),
        ).rejects.toThrow(
          'Project item or repository does not match the project tenant.',
        );
        await expect(
          globalProjectBoard.moveItem(tenantAPr, 'Done'),
        ).rejects.toThrow(
          'Project item or repository does not match the project tenant.',
        );
      });
      expect(globalBoardClient.addItem).not.toHaveBeenCalled();
      expect(globalBoardClient.listItems).not.toHaveBeenCalled();
      expect(globalBoardClient.updateItemStatus).not.toHaveBeenCalled();

      await withSystemContext(async () => {
        const added = await globalBoard.addItem(tenantAIssue);
        expect(added.contentId).toBe('I_tenant_a_71');
        await globalBoard.moveItem(tenantAPr, 'Done');
      });
      expect(globalBoardClient.addItem).toHaveBeenCalledWith('I_tenant_a_71');
      expect(globalBoardClient.updateItemStatus).toHaveBeenCalledWith(
        'PVTI_global_73',
        'Done',
      );
    });
  });
});
