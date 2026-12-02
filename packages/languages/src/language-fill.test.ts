import { clearCache, setConfig } from '@happyvertical/smrt-config';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { SmrtJobCollection } from '@happyvertical/smrt-jobs';
import { resetTenancy, setupTestTenancy } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  message: vi.fn(),
  disabled: false,
  glossary: '',
}));
vi.mock('@happyvertical/ai', async (original) => ({
  ...(await original<typeof import('@happyvertical/ai')>()),
  getAI: vi.fn(async () => ({ message: mocks.message })),
}));
vi.mock('@happyvertical/smrt-features', () => ({
  FeatureResolver: class {
    async isEnabled() {
      return !mocks.disabled;
    }
  },
}));
vi.mock('@happyvertical/smrt-prompts', async (original) => ({
  ...(await original<typeof import('@happyvertical/smrt-prompts')>()),
  resolvePrompt: vi.fn(async (_key, options) => {
    mocks.glossary = options.variables.glossary;
    return { text: options.variables.template, ai: {} };
  }),
}));

import { clearLanguageCache } from './cache.js';
import { LanguageOverrideCollection } from './collections/LanguageOverrideCollection.js';
import { LanguageTranslationTask } from './jobs/translation-job.js';
import { LanguageFillCoordinator } from './language-fill.js';
import {
  captureLanguageRevision,
  commitGeneratedLanguage,
  type LanguageMutationScope,
  withLanguageMutation,
} from './language-mutations.js';
import { LanguageRegistry } from './language-registry.js';
import { resolveLanguageString } from './language-resolver.js';
import type { TranslationJobPayload } from './types.js';
import { computeSourceHash } from './utils.js';

const tenantA = '00000000-0000-4000-8000-000000000001';
const tenantB = '00000000-0000-4000-8000-000000000002';

for (const dialect of ['sqlite', 'duckdb', 'pglite'] as const) {
  describe(`scoped language fill (${dialect})`, () => {
    let db: DatabaseInterface;
    const app: LanguageMutationScope = { type: 'app' };
    const tenant: LanguageMutationScope = { type: 'tenant', tenantId: tenantA };
    beforeEach(async () => {
      setupTestTenancy();
      clearLanguageCache();
      clearCache();
      LanguageRegistry.clear();
      mocks.disabled = false;
      mocks.glossary = '';
      mocks.message
        .mockReset()
        .mockResolvedValue('{"translation":"Hola {name}"}');
      setConfig({
        packages: { languages: { supportedLocales: ['en', 'es', 'es-MX'] } },
      });
      db = await getTestDatabase({
        type: dialect,
        classes: [
          'LanguageOverride',
          'LanguageMutationRevision',
          'SmrtJob',
          'SmrtJobDedupeSlot',
          'LanguageTranslationTask',
        ],
      });
    });
    afterEach(async () => {
      resetTenancy();
      clearLanguageCache();
      clearCache();
      await db?.close?.();
    });

    function coordinator(
      scope = app,
      actor: 'admin' | 'reader' | 'other-tenant' = 'admin',
    ) {
      return new LanguageFillCoordinator(
        {
          getScope: () => scope,
          authorizeOperation: async () => {
            if (actor !== 'admin') throw new Error('Forbidden');
          },
          list: async () => ({
            rows: [
              { key: 'test.greeting', exact: false },
              { key: 'test.human', exact: true },
              { key: 'test.fallback', exact: false },
            ],
          }),
        },
        { db },
        scope,
        [
          { key: 'test.greeting', locale: 'en', template: 'Hello {name}' },
          { key: 'test.human', locale: 'en', template: 'Human' },
          { key: 'test.fallback', locale: 'en', template: 'Fallback' },
        ],
      );
    }
    async function payload(scope = tenant): Promise<TranslationJobPayload> {
      return {
        key: 'test.greeting',
        targetLocale: 'es',
        sourceLocale: 'en',
        sourceTemplate: 'Hello {name}',
        sourceHash: computeSourceHash('Hello {name}'),
        scope,
        tenantId: scope.type === 'tenant' ? scope.tenantId : null,
        expectedRevision: await captureLanguageRevision(
          { db },
          scope,
          'test.greeting',
          'es',
        ),
        expectedAppRevision:
          scope.type === 'tenant'
            ? await captureLanguageRevision({ db }, app, 'test.greeting', 'es')
            : undefined,
      };
    }
    async function task() {
      const instance = new LanguageTranslationTask({ db });
      await instance.initialize();
      return instance;
    }
    it('counts exact gaps including regional fallback, validates selection and denies unauthorized actors in both scopes', async () => {
      for (const scope of [app, tenant]) {
        const c = coordinator(scope);
        expect((await c.preview({ locale: 'es-MX' })).keys).toEqual([
          'test.greeting',
          'test.fallback',
        ]);
        expect(
          (await c.preview({ locale: 'es', keys: ['test.human'] }))
            .eligibleCount,
        ).toBe(0);
        await expect(
          c.preview({ locale: 'es', keys: ['unknown'] }),
        ).rejects.toThrow('outside');
        await expect(c.preview({ locale: 'bad_tag' })).rejects.toThrow(
          'locale',
        );
        await expect(
          c.preview({ locale: 'es', scope: { type: 'app' } } as never),
        ).rejects.toThrow('Unknown');
        for (const actor of ['reader', 'other-tenant'] as const) {
          const denied = coordinator(scope, actor);
          await expect(denied.preview({ locale: 'es' })).rejects.toThrow(
            'Forbidden',
          );
          await expect(denied.enqueue({ locale: 'es' })).rejects.toThrow(
            'Forbidden',
          );
          await expect(denied.retry({ locale: 'es' })).rejects.toThrow(
            'Forbidden',
          );
          await expect(denied.progress([])).rejects.toThrow('Forbidden');
        }
      }
    });
    it('deduplicates active work, isolates tenant job reads, and supports retry after failure', async () => {
      const a = coordinator(tenant);
      const b = coordinator({ type: 'tenant', tenantId: tenantB });
      const selection = { locale: 'es', keys: ['test.greeting'] };
      const first = await a.enqueue(selection);
      expect(first.errors).toEqual([]);
      expect(first.jobs[0].status).toBe('enqueued');
      const second = await a.enqueue(selection);
      expect(second.jobs[0]).toMatchObject({
        id: first.jobs[0].id,
        status: 'duplicate',
      });
      const other = await b.enqueue(selection);
      expect(other.jobs[0].id).not.toBe(first.jobs[0].id);
      await expect(b.progress([first.jobs[0].id])).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        coordinator(app).progress([first.jobs[0].id]),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        a.progress([first.jobs[0].id, other.jobs[0].id]),
      ).rejects.toMatchObject({ status: 403 });
      expect(await a.progress([first.jobs[0].id])).toMatchObject([
        { status: 'pending', key: 'test.greeting' },
      ]);
      const jobs = await SmrtJobCollection.create({ db });
      const failed = await jobs.get({ id: first.jobs[0].id });
      if (!failed) throw new Error('Missing job');
      failed.status = 'failed';
      failed.lastError = 'SECRET tenant provider payload';
      await failed.save();
      expect((await a.progress([first.jobs[0].id]))[0].error).not.toContain(
        'SECRET',
      );
      const retried = await a.retry(selection);
      expect(retried.jobs[0].id).not.toBe(first.jobs[0].id);
    });
    it('bounds concurrent enqueue and reports partial failures without losing other entries', async () => {
      const a = coordinator(tenant);
      const results = await Promise.all([
        a.enqueue({ locale: 'es', keys: ['test.greeting'] }),
        a.enqueue({ locale: 'es', keys: ['test.greeting'] }),
      ]);
      const jobs = results.flatMap((r) => r.jobs);
      expect(new Set(jobs.map((job) => job.id)).size).toBe(1);
      expect(jobs.length).toBeGreaterThan(0);
      const collection = await SmrtJobCollection.create({ db });
      expect(
        (
          await collection.list({
            where: { tenantId: tenantA, queue: 'languages' },
          })
        ).length,
      ).toBe(1);
      const spy = vi
        .spyOn(SmrtJobCollection.prototype, 'enqueueJob')
        .mockRejectedValueOnce(new Error('SECRET database details'));
      try {
        const partial = await coordinator(app).enqueue({ locale: 'es' });
        expect(partial.errors).toHaveLength(1);
        expect(partial.jobs).toHaveLength(1);
        expect(partial.errors[0].error).not.toContain('SECRET');
      } finally {
        spy.mockRestore();
      }
    });
    it('honors disabled AI and locale restrictions at enqueue and worker boundaries', async () => {
      mocks.disabled = true;
      expect(
        (await coordinator().enqueue({ locale: 'es', keys: ['test.greeting'] }))
          .jobs[0].status,
      ).toBe('skipped');
      expect(await (await task()).execute(await payload())).toEqual({
        skipped: 'feature_disabled',
      });
      mocks.disabled = false;
      expect(
        (await coordinator().enqueue({ locale: 'ja', keys: ['test.greeting'] }))
          .jobs[0].status,
      ).toBe('skipped');
      expect(mocks.message).not.toHaveBeenCalled();
    });
    it('isolates glossary and output, marks review pending and makes repeated execution harmless', async () => {
      const overrides = await LanguageOverrideCollection.create({ db });
      for (const [tenantId, template] of [
        [tenantA, 'A secret'],
        [tenantB, 'B secret'],
      ] as const) {
        await overrides.create({
          key: 'glossary.word',
          locale: 'en',
          tenantId,
          template,
        });
        await overrides.create({
          key: 'glossary.word',
          locale: 'es',
          tenantId,
          template: `${template} ES`,
        });
      }
      LanguageRegistry.register({
        key: 'test.greeting',
        locale: 'en',
        template: 'Hello {name}',
      });
      expect(
        (
          await resolveLanguageString('test.greeting', {
            db,
            tenantId: tenantA,
            locale: 'es',
            suppressAutoTranslate: true,
          })
        ).template,
      ).toBe('Hello {name}');
      const args = await payload();
      const worker = await task();
      expect(await worker.execute(args)).toEqual({ template: 'Hola {name}' });
      expect(
        (
          await resolveLanguageString('test.greeting', {
            db,
            tenantId: tenantA,
            locale: 'es',
            suppressAutoTranslate: true,
          })
        ).template,
      ).toBe('Hola {name}');
      expect(mocks.glossary).toContain('A secret');
      expect(mocks.glossary).not.toContain('B secret');
      expect(await overrides.getAppOverride('test.greeting', 'es')).toBeNull();
      expect(
        await overrides.getTenantOverride('test.greeting', 'es', tenantB),
      ).toBeNull();
      expect(
        await overrides.getTenantOverride('test.greeting', 'es', tenantA),
      ).toMatchObject({ auto_generated: true, reviewed_at: null });
      expect(await worker.execute(args)).toMatchObject({ skipped: 'stale' });
      expect(mocks.message).toHaveBeenCalledTimes(1);
      expect(await worker.execute(await payload(app))).toEqual({
        template: 'Hola {name}',
      });
      expect(mocks.glossary).not.toContain('A secret');
      expect(mocks.glossary).not.toContain('B secret');
    });
    it('accepts repeated renderer names and rejects added or missing recognized names before AI writeback', async () => {
      const worker = await task();
      const cases = [
        ['Hello {name}', 'Hola {name} {name}', true],
        ['Hello {name} {name}', 'Hola {name}', true],
        [
          'Hello {first-name} {user.id}',
          'Hola {user.id} {first-name} {first-name}',
          true,
        ],
        ['Hello {name}', 'Hola {name} {extra-name}', false],
        ['Hello {name} {first-name}', 'Hola {name}', false],
        ['Hello {name}', 'Hola {different-name}', false],
      ] as const;
      for (const scope of [app, tenant]) {
        for (const [index, [source, translated, valid]] of cases.entries()) {
          const key = `test.placeholder.${scope.type}.${index}`;
          const args: TranslationJobPayload = {
            ...(await payload(scope)),
            key,
            sourceTemplate: source,
            sourceHash: computeSourceHash(source),
            expectedRevision: await captureLanguageRevision(
              { db },
              scope,
              key,
              'es',
            ),
            expectedAppRevision:
              scope.type === 'tenant'
                ? await captureLanguageRevision({ db }, app, key, 'es')
                : undefined,
          };
          mocks.message.mockResolvedValueOnce(
            JSON.stringify({ translation: translated }),
          );
          if (valid)
            expect(await worker.execute(args)).toEqual({
              template: translated,
            });
          else
            await expect(worker.execute(args)).rejects.toThrow('placeholders');
          const collection = await LanguageOverrideCollection.create({ db });
          const stored =
            scope.type === 'tenant'
              ? await collection.getTenantOverride(key, 'es', scope.tenantId)
              : await collection.getAppOverride(key, 'es');
          expect(stored?.template ?? null).toBe(valid ? translated : null);
        }
      }
    });
    it('rejects mismatched scopes, placeholders and provider failure without partial writes', async () => {
      const worker = await task();
      const args = await payload();
      await expect(worker.execute({ ...args, scope: app })).rejects.toThrow(
        'scope',
      );
      await expect(
        worker.execute({
          ...args,
          glossarySnapshot: 'secret',
          glossaryHash: 'wrong',
        }),
      ).rejects.toThrow('integrity');
      await expect(
        worker.execute({ ...args, targetLocale: 1 } as never),
      ).rejects.toThrow('payload');
      await expect(
        worker.execute({ ...args, sourceHash: 'tampered' }),
      ).rejects.toThrow('fingerprint');
      mocks.message.mockResolvedValueOnce('{"translation":"Hola"}');
      await expect(worker.execute(args)).rejects.toThrow('placeholders');
      mocks.message.mockRejectedValueOnce(new Error('provider unavailable'));
      await expect(worker.execute(args)).rejects.toThrow(
        'provider unavailable',
      );
      expect(
        await (
          await LanguageOverrideCollection.create({ db })
        ).getTenantOverride('test.greeting', 'es', tenantA),
      ).toBeNull();
    });
    it('app save and absent app RESET during tenant AI prevent generated shadow wording', async () => {
      for (const reset of [false, true]) {
        const args = await payload();
        mocks.message.mockImplementationOnce(async () => {
          await withLanguageMutation(
            { db },
            app,
            'test.greeting',
            'es',
            async (tx) => {
              if (!reset)
                await (
                  await LanguageOverrideCollection.create({ db: tx })
                ).create({
                  key: 'test.greeting',
                  locale: 'es',
                  tenantId: null,
                  template: 'App human {name}',
                });
            },
          );
          return '{"translation":"Hola {name}"}';
        });
        expect(await (await task()).execute(args)).toMatchObject({
          skipped: 'stale',
        });
        const overrides = await LanguageOverrideCollection.create({ db });
        expect(
          await overrides.getTenantOverride('test.greeting', 'es', tenantA),
        ).toBeNull();
        const appRow = await overrides.getAppOverride('test.greeting', 'es');
        if (!reset) {
          expect(appRow?.template).toBe('App human {name}');
          await appRow?.delete();
        }
      }
    });
    it('human save and absent RESET during AI call defeat queued writeback, transaction failure rolls back revision', async () => {
      for (const reset of [false, true]) {
        const args = await payload();
        mocks.message.mockImplementationOnce(async () => {
          await withLanguageMutation(
            { db },
            tenant,
            'test.greeting',
            'es',
            async (tx) => {
              const overrides = await LanguageOverrideCollection.create({
                db: tx,
              });
              if (!reset)
                await overrides.create({
                  key: 'test.greeting',
                  locale: 'es',
                  tenantId: tenantA,
                  template: 'Human {name}',
                });
            },
          );
          return '{"translation":"Hola {name}"}';
        });
        expect(await (await task()).execute(args)).toMatchObject({
          skipped: 'stale',
        });
        const overrides = await LanguageOverrideCollection.create({ db });
        const row = await overrides.getTenantOverride(
          'test.greeting',
          'es',
          tenantA,
        );
        if (reset) expect(row).toBeNull();
        else {
          expect(row?.template).toBe('Human {name}');
          await row?.delete();
        }
      }
      const before = await captureLanguageRevision(
        { db },
        tenant,
        'rollback',
        'es',
      );
      await expect(
        withLanguageMutation({ db }, tenant, 'rollback', 'es', async () => {
          throw new Error('rollback');
        }),
      ).rejects.toThrow('rollback');
      expect(
        await captureLanguageRevision({ db }, tenant, 'rollback', 'es'),
      ).toBe(before);
      const appRevision = await captureLanguageRevision(
        { db },
        app,
        'rollback',
        'es',
      );
      const insert = vi
        .spyOn(LanguageOverrideCollection.prototype, 'create')
        .mockRejectedValueOnce(new Error('insert failed'));
      try {
        await expect(
          commitGeneratedLanguage({ db }, tenant, {
            key: 'rollback',
            locale: 'es',
            template: 'Hola',
            expectedRevision: before,
            expectedAppRevision: appRevision,
            sourceHash: 'hash',
            aiModel: null,
          }),
        ).rejects.toThrow('insert failed');
      } finally {
        insert.mockRestore();
      }
      expect(
        await captureLanguageRevision({ db }, tenant, 'rollback', 'es'),
      ).toBe(before);
      expect(
        await commitGeneratedLanguage({ db }, tenant, {
          key: 'rollback',
          locale: 'es',
          template: 'Hola',
          expectedRevision: before,
          expectedAppRevision: await captureLanguageRevision(
            { db },
            app,
            'rollback',
            'es',
          ),
          sourceHash: 'hash',
          aiModel: null,
        }),
      ).toBe(true);
    });
  });
}
