import { clearCache, setConfig } from '@happyvertical/smrt-config';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { type SmrtJob, SmrtJobCollection } from '@happyvertical/smrt-jobs';
import {
  resetTenancy,
  setupTestTenancy,
  TenantContext,
  withSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  ai: vi.fn(async () => {
    throw new Error('No provider calls in enqueue/read tests');
  }),
  disabled: false,
  featureContexts: [] as { system: boolean; tenantId: string | null }[],
}));
vi.mock('@happyvertical/ai', async (original) => ({
  ...(await original<typeof import('@happyvertical/ai')>()),
  getAI: mocks.ai,
}));
vi.mock('@happyvertical/smrt-tenancy', async (original) => {
  const actual = await original<typeof import('@happyvertical/smrt-tenancy')>();
  return { ...actual, withSystemContext: vi.fn(actual.withSystemContext) };
});
vi.mock('@happyvertical/smrt-features', () => ({
  FeatureResolver: class {
    async isEnabled() {
      mocks.featureContexts.push({
        system: TenantContext.isSystem,
        tenantId: TenantContext.current?.tenantId ?? null,
      });
      return !mocks.disabled;
    }
  },
}));

import { clearLanguageCache } from './cache.js';
import { LanguageOverrideCollection } from './collections/LanguageOverrideCollection.js';
import { enqueueTranslationJob } from './jobs/translation-job.js';
import { LanguageFillCoordinator } from './language-fill.js';
import { LanguageRegistry } from './language-registry.js';
import { LanguageSettingsService } from './language-settings.js';
import type { LanguageScope } from './settings-types.js';

const tenantA = '00000000-0000-4000-8000-000000000001';
const tenantB = '00000000-0000-4000-8000-000000000002';
const app: LanguageScope = { type: 'app' };
const source = { key: 'context.greeting', locale: 'en', template: 'Hello' };
const selection = { locale: 'es', keys: [source.key] };
function current() {
  return {
    system: TenantContext.isSystem,
    tenantId: TenantContext.current?.tenantId ?? null,
  };
}
function persistenceElevations() {
  return vi
    .mocked(withSystemContext)
    .mock.calls.filter(
      ([callback]) => callback.name !== 'applicationPermissionLookup',
    );
}

for (const dialect of ['sqlite', 'duckdb', 'pglite'] as const) {
  describe(`APP job persistence context (${dialect})`, () => {
    let db: DatabaseInterface;
    beforeEach(async () => {
      setupTestTenancy();
      clearCache();
      clearLanguageCache();
      LanguageRegistry.clear();
      mocks.ai.mockClear();
      mocks.disabled = false;
      mocks.featureContexts = [];
      setConfig({
        packages: { languages: { supportedLocales: ['en', 'es'] } },
      });
      db = await getTestDatabase({
        type: dialect,
        classes: [
          'LanguageOverride',
          'LanguagePreferences',
          'LanguageMutationRevision',
          'SmrtJob',
          'SmrtJobDedupeSlot',
          'LanguageTranslationTask',
        ],
      });
      vi.mocked(withSystemContext).mockClear();
    });
    afterEach(async () => {
      vi.restoreAllMocks();
      resetTenancy();
      clearCache();
      clearLanguageCache();
      await db?.close?.();
    });
    async function coordinator(scope: LanguageScope, owner = false) {
      const service = await LanguageSettingsService.create(
        { db },
        {
          scope,
          catalogs: [{ packageName: 'context', messages: [source] }],
          authorize: async ({ scope: requested }) => {
            const before = current();
            expect(before.system).toBe(false);
            if (requested.type === 'app') {
              // Model the public APP permission lookup: elevation ends before returning authority.
              const allowed = await withSystemContext(
                async function applicationPermissionLookup() {
                  return owner;
                },
              );
              expect(current()).toEqual(before);
              return allowed;
            }
            return (
              requested.tenantId === TenantContext.current?.tenantId &&
              TenantContext.current.permissions.has('languages.fill')
            );
          },
        },
      );
      return new LanguageFillCoordinator(
        service,
        service.getDbOptions(),
        scope,
        [source],
      );
    }
    async function row(id: string) {
      return withSystemContext(async () =>
        (await SmrtJobCollection.create({ db })).get({ id }),
      );
    }
    it('authorizes in active A, then enqueues/reads/retries native-null APP jobs and restores A', async () => {
      await withTenant(
        { tenantId: tenantA, permissions: new Set() },
        async () => {
          const original = TenantContext.current;
          const c = await coordinator(app, true);
          const revisionContexts: ReturnType<typeof current>[] = [];
          const query = db.query.bind(db);
          vi.spyOn(db, 'query').mockImplementation((sql, ...args) => {
            if (String(sql).includes('_smrt_language_mutation_revisions'))
              revisionContexts.push(current());
            return query(sql, ...args);
          });
          const enqueue = SmrtJobCollection.prototype.enqueueJob;
          const persisted: ReturnType<typeof current>[] = [];
          const spy = vi
            .spyOn(SmrtJobCollection.prototype, 'enqueueJob')
            .mockImplementation(function (this: SmrtJobCollection, ...args) {
              persisted.push(current());
              return enqueue.apply(this, args);
            });
          const first = await c.enqueue(selection);
          expect(first.errors).toEqual([]);
          expect(first.jobs[0].status).toBe('enqueued');
          expect(persisted).toEqual([{ system: true, tenantId: null }]);
          expect(mocks.featureContexts).toEqual([
            { system: false, tenantId: tenantA },
          ]);
          expect(revisionContexts.length).toBeGreaterThan(0);
          expect(
            revisionContexts.every(
              (context) => !context.system && context.tenantId === tenantA,
            ),
          ).toBe(true);
          expect(TenantContext.current).toBe(original);
          expect(TenantContext.isSystem).toBe(false);
          expect(await c.progress([first.jobs[0].id])).toMatchObject([
            { id: first.jobs[0].id, status: 'pending' },
          ]);
          const duplicate = await c.retry(selection);
          expect(duplicate.jobs[0]).toMatchObject({
            id: first.jobs[0].id,
            status: 'duplicate',
          });
          const job = await row(first.jobs[0].id);
          expect(job?.tenantId).toBeNull();
          expect(job?.args.scope).toEqual(app);
          expect(Object.keys(job?.args ?? {})).not.toContain(
            'runJobPersistence',
          );
          await withSystemContext(async () => {
            if (!job) throw new Error('Missing job');
            job.status = 'failed';
            await job.save();
          });
          const retried = await c.retry(selection);
          expect(retried.jobs[0].id).not.toBe(first.jobs[0].id);
          expect(TenantContext.current).toBe(original);
          expect(TenantContext.isSystem).toBe(false);
          expect(mocks.ai).not.toHaveBeenCalled();
          spy.mockRestore();
        },
      );
      expect(current()).toEqual({ system: false, tenantId: null });
    });
    it('reads a seeded APP job in active A only after authorization and restores the caller', async () => {
      const job = await (await SmrtJobCollection.create({ db })).enqueueJob({
        tenantId: null,
        queue: 'languages',
        objectType: 'LanguageTranslationTask',
        method: 'execute',
        args: { scope: app, key: source.key, targetLocale: 'es' },
      });
      await withTenant({ tenantId: tenantA }, async () => {
        const original = TenantContext.current;
        const c = await coordinator(app, true);
        expect(await c.progress([String(job.id)])).toMatchObject([
          { id: job.id, key: source.key },
        ]);
        expect(TenantContext.current).toBe(original);
        expect(TenantContext.isSystem).toBe(false);
        expect(persistenceElevations()).toHaveLength(1);
      });
    });
    it('denies APP before persistence elevation and keeps generic native-null guards intact', async () => {
      LanguageRegistry.register(source);
      await withTenant(
        { tenantId: tenantA, permissions: new Set(['languages.fill']) },
        async () => {
          const original = TenantContext.current;
          const c = await coordinator(app, false);
          const spy = vi.spyOn(SmrtJobCollection.prototype, 'enqueueJob');
          for (const call of [
            () => c.preview(selection),
            () => c.enqueue(selection),
            () => c.retry(selection),
            () => c.progress(['unknown']),
          ]) {
            await expect(call()).rejects.toMatchObject({ status: 403 });
            expect(persistenceElevations()).toHaveLength(0);
            expect(TenantContext.current).toBe(original);
          }
          expect(spy).not.toHaveBeenCalled();
          await expect(
            enqueueTranslationJob({
              db,
              key: source.key,
              targetLocale: 'es',
              tenantId: null,
            }),
          ).rejects.toThrow('another tenant');
          expect(persistenceElevations()).toHaveLength(0);
          const owner = await coordinator(app, true);
          await expect(
            owner.enqueue({
              ...selection,
              runJobPersistence: 'system',
            } as never),
          ).rejects.toThrow('Unknown');
          expect(persistenceElevations()).toHaveLength(0);
        },
      );
    });
    it('keeps tenant persistence and glossary outside elevation and filters all job identity dimensions', async () => {
      const overrides = await LanguageOverrideCollection.create({ db });
      for (const tenantId of [tenantA, tenantB]) {
        await overrides.create({
          key: 'glossary',
          locale: 'en',
          tenantId,
          template: tenantId,
        });
        await overrides.create({
          key: 'glossary',
          locale: 'es',
          tenantId,
          template: `${tenantId} ES`,
        });
      }
      const ids = new Map<string, string>();
      for (const tenantId of [tenantA, tenantB]) {
        await withTenant(
          { tenantId, permissions: new Set(['languages.fill']) },
          async () => {
            const c = await coordinator({ type: 'tenant', tenantId });
            vi.mocked(withSystemContext).mockClear();
            const result = await c.enqueue(selection);
            expect(result.errors).toEqual([]);
            ids.set(tenantId, result.jobs[0].id);
            expect(await c.progress([result.jobs[0].id])).toHaveLength(1);
            expect(vi.mocked(withSystemContext)).not.toHaveBeenCalled();
            expect(current()).toEqual({ system: false, tenantId });
          },
        );
        const job = await row(ids.get(tenantId)!);
        expect(job?.tenantId).toBe(tenantId);
        expect(job?.args.glossarySnapshot).toContain(tenantId);
        expect(job?.args.glossarySnapshot).not.toContain(
          tenantId === tenantA ? tenantB : tenantA,
        );
      }
      await withTenant(
        { tenantId: tenantA, permissions: new Set(['languages.fill']) },
        async () => {
          const tenant = await coordinator({
            type: 'tenant',
            tenantId: tenantA,
          });
          await expect(
            tenant.progress([ids.get(tenantB)!]),
          ).rejects.toMatchObject({ status: 403 });
          const owner = await coordinator(app, true);
          await expect(
            owner.progress([ids.get(tenantA)!]),
          ).rejects.toMatchObject({ status: 403 });
          const malformed = await withSystemContext(async () => {
            const jobs = await SmrtJobCollection.create({ db });
            const base = {
              tenantId: null,
              queue: 'languages',
              objectType: 'LanguageTranslationTask',
              method: 'execute',
              args: { scope: app },
            };
            const rows: SmrtJob[] = [];
            for (const change of [
              { queue: 'other' },
              { objectType: 'LanguageOverride' },
              { method: 'other' },
              { args: { scope: { type: 'tenant', tenantId: tenantA } } },
            ])
              rows.push(await jobs.create({ ...base, ...change }));
            return rows;
          });
          for (const job of malformed)
            await expect(
              owner.progress([String(job.id)]),
            ).rejects.toMatchObject({ status: 403 });
          expect(current()).toEqual({ system: false, tenantId: tenantA });
        },
      );
      expect(mocks.featureContexts.every((context) => !context.system)).toBe(
        true,
      );
    });
    it('isolates concurrent APP/A/B calls and restores every original async-local context', async () => {
      const overrides = await LanguageOverrideCollection.create({ db });
      for (const tenantId of [tenantA, tenantB]) {
        await overrides.create({
          key: 'glossary',
          locale: 'en',
          tenantId,
          template: `${tenantId} source`,
        });
        await overrides.create({
          key: 'glossary',
          locale: 'es',
          tenantId,
          template: `${tenantId} target`,
        });
      }
      let entered = 0;
      let release!: () => void;
      const gate = new Promise<void>((done) => {
        release = done;
      });
      const actors = [
        { userId: 'owner', tenantId: tenantA, scope: app, owner: true },
        {
          userId: 'member-a',
          tenantId: tenantA,
          scope: { type: 'tenant' as const, tenantId: tenantA },
          owner: false,
        },
        {
          userId: 'member-b',
          tenantId: tenantB,
          scope: { type: 'tenant' as const, tenantId: tenantB },
          owner: false,
        },
      ];
      const completed = await Promise.allSettled(
        actors.map((actor) =>
          withTenant(
            {
              tenantId: actor.tenantId,
              userId: actor.userId,
              permissions: new Set(['languages.fill']),
            },
            async () => {
              const original = TenantContext.current;
              if (++entered === actors.length) release();
              await gate;
              const c = await coordinator(actor.scope, actor.owner);
              const queued = await c.enqueue(selection);
              expect(queued.errors).toEqual([]);
              const id = queued.jobs[0].id;
              expect(await c.progress([id])).toHaveLength(1);
              expect(TenantContext.current).toBe(original);
              expect(TenantContext.current?.userId).toBe(actor.userId);
              expect(TenantContext.isSystem).toBe(false);
              return { id, actor };
            },
          ),
        ),
      );
      const results = completed.map((result) => {
        if (result.status === 'rejected') throw result.reason;
        return result.value;
      });
      expect(new Set(results.map(({ id }) => id)).size).toBe(3);
      for (const { id, actor } of results) {
        const job = await row(id);
        expect(job?.tenantId).toBe(
          actor.scope.type === 'app' ? null : actor.tenantId,
        );
        expect(job).toMatchObject({
          queue: 'languages',
          objectType: 'LanguageTranslationTask',
          method: 'execute',
        });
        expect(job?.args.scope).toEqual(actor.scope);
        expect(job?.args.glossarySnapshot).toEqual(
          actor.owner ? '' : expect.stringContaining(actor.tenantId),
        );
        expect(job?.args.glossarySnapshot).not.toContain(
          actor.tenantId === tenantA ? tenantB : tenantA,
        );
      }
      expect(current()).toEqual({ system: false, tenantId: null });
      expect(mocks.featureContexts.every(({ system }) => !system)).toBe(true);
      expect(mocks.ai).not.toHaveBeenCalled();
    });
    it('checks the AI flag in caller context and skips before any persistence elevation', async () => {
      await withTenant({ tenantId: tenantA }, async () => {
        const c = await coordinator(app, true);
        mocks.disabled = true;
        const result = await c.enqueue(selection);
        expect(result.errors).toEqual([]);
        expect(result.jobs[0].status).toBe('skipped');
        expect(mocks.featureContexts).toEqual([
          { system: false, tenantId: tenantA },
        ]);
        expect(persistenceElevations()).toHaveLength(0);
        expect(current()).toEqual({ system: false, tenantId: tenantA });
      });
    });
    it('does not elevate no-tenant APP callers and restores context after persistence failures', async () => {
      const c = await coordinator(app, true);
      const result = await c.enqueue(selection);
      expect(result.errors).toEqual([]);
      expect(await c.progress([result.jobs[0].id])).toHaveLength(1);
      expect(persistenceElevations()).toHaveLength(0);
      await withTenant({ tenantId: tenantA }, async () => {
        const original = TenantContext.current;
        const owner = await coordinator(app, true);
        vi.spyOn(
          SmrtJobCollection.prototype,
          'enqueueJob',
        ).mockRejectedValueOnce(new Error('injected enqueue failure'));
        expect((await owner.enqueue(selection)).errors).toHaveLength(1);
        expect(TenantContext.current).toBe(original);
        expect(TenantContext.isSystem).toBe(false);
        vi.spyOn(SmrtJobCollection.prototype, 'list').mockRejectedValueOnce(
          new Error('injected read failure'),
        );
        await expect(owner.progress([result.jobs[0].id])).rejects.toThrow(
          'injected read failure',
        );
        expect(TenantContext.current).toBe(original);
        expect(TenantContext.isSystem).toBe(false);
      });
    });
  });
}
