import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  clearCache,
  getPackageConfig,
  setConfig,
} from '@happyvertical/smrt-config';
import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import {
  type SmrtJob,
  SmrtJobCollection,
  TaskRunner,
} from '@happyvertical/smrt-jobs';
import {
  resetTenancy,
  setupTestTenancy,
  withSuperAdminBypass,
  withSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ai = vi.hoisted(() => ({ message: vi.fn() }));
vi.mock('@happyvertical/ai', async (original) => ({
  ...(await original<typeof import('@happyvertical/ai')>()),
  getAI: async () => ({ message: ai.message }),
}));
vi.mock('@happyvertical/smrt-features', () => ({
  FeatureResolver: class {
    async isEnabled() {
      return true;
    }
  },
}));
vi.mock('@happyvertical/smrt-prompts', async (original) => ({
  ...(await original<typeof import('@happyvertical/smrt-prompts')>()),
  resolvePrompt: async (
    _key: string,
    options: { variables: { template: string } },
  ) => ({ text: options.variables.template, ai: {} }),
}));

import {
  type DeployedApplicationRuntime,
  initializeDeployedApplicationRuntime,
} from '../../app-runtime/src/deployed-runtime.js';
import { LanguageOverrideCollection } from './collections/LanguageOverrideCollection.js';
import { enqueueTranslationJob, LanguageTranslationTask } from './jobs.js';
import { defineLanguageString, LanguageRegistry } from './language-registry.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
let db: DatabaseInterface;
let runtime: DeployedApplicationRuntime | undefined;
let runner: TaskRunner | undefined;
beforeEach(() => {
  setupTestTenancy();
  clearCache();
  LanguageRegistry.clear();
  setConfig({ packages: { languages: { supportedLocales: ['en', 'es'] } } });
  ai.message.mockReset().mockResolvedValue('{"translation":"Hola {name}"}');
});
afterEach(async () => {
  await runner?.stop();
  await runtime?.close();
  await db?.close?.();
  runtime = undefined;
  runner = undefined;
  resetTenancy();
  clearCache();
});

it('the shipped deployed default worker claims and dispatches APP and tenant language jobs through the public registered task', async () => {
  db = await getTestDatabase({ type: 'pglite' });
  const consumer = readFileSync(
    resolve('../template-sveltekit/template/smrt.config.ts'),
    'utf8',
  );
  expect(consumer).toContain("'@happyvertical/smrt-languages'");
  const manifest = JSON.parse(
    readFileSync(resolve('dist/manifest.json'), 'utf8'),
  );
  expect(
    manifest.objects['@happyvertical/smrt-languages:LanguageTranslationTask'],
  ).toMatchObject({
    importPath: '@happyvertical/smrt-languages/jobs',
    exportName: 'LanguageTranslationTask',
  });
  expect(ObjectRegistry.getClass('LanguageTranslationTask')?.constructor).toBe(
    LanguageTranslationTask,
  );
  runtime = await initializeDeployedApplicationRuntime({
    profile: 'self-hosted',
    database: {
      engine: 'postgres',
      connect: async () => db,
      close: async () => {},
    },
    authentication: { provider: 'oidc', readiness: async () => {} },
    assets: { provider: 's3-compatible', readiness: async () => {} },
    secrets: { provider: 'environment', readiness: async () => {} },
  });
  const jobs = await SmrtJobCollection.create({ db });
  for (const [index, tenantId] of [null, A, B].entries()) {
    const key = `worker.shipped.${index}`;
    defineLanguageString({ key, locale: 'en', template: 'Hello {name}' });
    await withSystemContext(() =>
      enqueueTranslationJob({ db, key, targetLocale: 'es', tenantId }),
    );
  }
  const excluded = await withSystemContext(() =>
    jobs.create({
      queue: 'custom-only',
      objectType: 'LanguageTranslationTask',
      method: 'execute',
      args: {},
      tenantId: null,
    }),
  );
  // Exactly the shipped launcher composition: concurrency, no queues override.
  runner = await runtime.createTaskWorker({
    concurrency: 4,
    pollInterval: 10,
    retention: false,
  });
  await runner.start();
  await vi.waitFor(
    async () => {
      const rows = await withSystemContext(() =>
        jobs.list({ where: { queue: 'languages' } }),
      );
      expect(rows).toHaveLength(3);
      expect(rows.every((row) => row.status === 'completed')).toBe(true);
    },
    { timeout: 15000 },
  );
  expect(ai.message).toHaveBeenCalledTimes(3);
  const overrides = await LanguageOverrideCollection.create({ db });
  expect(
    (await overrides.getAppOverride('worker.shipped.0', 'es'))?.template,
  ).toBe('Hola {name}');
  expect(
    (await overrides.getTenantOverride('worker.shipped.1', 'es', A))?.template,
  ).toBe('Hola {name}');
  expect(
    (await overrides.getTenantOverride('worker.shipped.2', 'es', B))?.template,
  ).toBe('Hola {name}');
  expect(await overrides.getAppOverride('worker.shipped.1', 'es')).toBeNull();
  expect(
    (await withSystemContext(() => jobs.get({ id: String(excluded.id) })))
      ?.status,
  ).toBe('pending');
});
it('explicit custom queues dispatch new scoped jobs there and leave default language work pending', async () => {
  db = await getTestDatabase({ type: 'pglite' });
  runtime = await initializeDeployedApplicationRuntime({
    profile: 'self-hosted',
    database: {
      engine: 'postgres',
      connect: async () => db,
      close: async () => {},
    },
    authentication: { provider: 'oidc', readiness: async () => {} },
    assets: { provider: 's3-compatible', readiness: async () => {} },
    secrets: { provider: 'environment', readiness: async () => {} },
  });
  const jobs = await SmrtJobCollection.create({ db });
  defineLanguageString({
    key: 'worker.custom',
    locale: 'en',
    template: 'Hello {name}',
  });
  defineLanguageString({
    key: 'worker.pending',
    locale: 'en',
    template: 'Hello {name}',
  });
  const custom = await withSystemContext(() =>
    enqueueTranslationJob({
      db,
      key: 'worker.custom',
      targetLocale: 'es',
      tenantId: A,
    }),
  );
  const pending = await withSystemContext(() =>
    enqueueTranslationJob({
      db,
      key: 'worker.pending',
      targetLocale: 'es',
      tenantId: null,
    }),
  );
  const job = await withSystemContext(() => jobs.get({ id: custom.id }));
  if (!job) throw new Error('Missing custom fixture');
  job.queue = 'custom-only';
  await withSystemContext(() => job.save());
  runner = await runtime.createTaskWorker({
    queues: ['custom-only'],
    pollInterval: 10,
    retention: false,
  });
  await runner.start();
  await vi.waitFor(
    async () =>
      expect(
        (await withSystemContext(() => jobs.get({ id: custom.id })))?.status,
      ).toBe('completed'),
    { timeout: 15000 },
  );
  expect(ai.message).toHaveBeenCalledOnce();
  expect(
    (await withSystemContext(() => jobs.get({ id: pending.id })))?.status,
  ).toBe('pending');
  const overrides = await LanguageOverrideCollection.create({ db });
  expect(
    (await overrides.getTenantOverride('worker.custom', 'es', A))?.template,
  ).toBe('Hola {name}');
});

import { scopedTranslationJobId } from './jobs/translation-job.js';
import { captureLanguageRevision } from './language-mutations.js';
import { resolveLanguageString } from './language-resolver.js';
import { LanguageSettingsService } from './language-settings.js';
import type { LanguageScope } from './settings-types.js';
import type { TranslationJobPayload } from './types.js';
import { buildTranslationJobId, normalizeLocale } from './utils.js';

/** Exact baseline producer, executed against the real public SQL collection. */
async function persistedBaseline(key: string, tenantId: string | null) {
  defineLanguageString({ key, locale: 'en', template: 'Hello {name}' });
  const original = readFileSync(
    resolve('src/__tests__/fixtures/translation-enqueue-325c885fcb.txt'),
    'utf8',
  );
  expect(createHash('sha256').update(original).digest('hex')).toBe(
    '3c63a76f6ff80221d209afcb392a305c77deb6008820144d639fd98e7bd2d6b9',
  );
  const code = ts.transpileModule(original, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports: {
    enqueueTranslationJob?: (
      options: Record<string, unknown>,
    ) => Promise<unknown>;
  } = {};
  new Function(
    'exports',
    'normalizeLocale',
    'buildTranslationJobId',
    'LanguageRegistry',
    'getLanguagesConfig',
    'SmrtJobCollection',
    code,
  )(
    exports,
    normalizeLocale,
    buildTranslationJobId,
    LanguageRegistry,
    () => getPackageConfig('languages') ?? {},
    SmrtJobCollection,
  );
  const producer = exports.enqueueTranslationJob;
  if (!producer) throw new Error('Missing archived producer');
  // force:true is a supported baseline option; it skips only the old global
  // dedup scan, keeping fixtures independent while retaining exact old writes.
  await withSystemContext(() =>
    producer({
      db,
      key,
      targetLocale: 'es',
      tenantId,
      force: true,
    }),
  );
  const jobs = await SmrtJobCollection.create({ db });
  const rows = await withSystemContext(() =>
    jobs.list({
      where: {
        queue: 'languages',
        objectType: 'LanguageTranslationTask',
        method: 'execute',
        tenantId,
      },
      limit: 100,
    }),
  );
  const job = rows.find((row) => row.args?.key === key);
  if (!job) throw new Error('Baseline job not persisted');
  expect(job.tenantId).toBe(tenantId);
  expect(job.args).toEqual({
    key,
    sourceLocale: 'en',
    sourceTemplate: 'Hello {name}',
    sourceHash: LanguageRegistry.get(key, 'en')?.sourceHash,
    targetLocale: 'es',
    tenantId,
    _dedupId: buildTranslationJobId(key, 'es'),
  });
  return job;
}
async function runLegacyWorker(queues = ['languages']) {
  runner = new TaskRunner({
    queues,
    pollInterval: 10,
    concurrency: 1,
    retention: false,
  });
  await runner.initialize(db);
  await runner.start();
}
async function status(id: string, status: string) {
  const jobs = await SmrtJobCollection.create({ db });
  await vi.waitFor(
    async () =>
      expect((await withSystemContext(() => jobs.get({ id })))?.status).toBe(
        status,
      ),
    { timeout: 15000 },
  );
  const job = await withSystemContext(() => jobs.get({ id }));
  if (!job) throw new Error('Missing persisted job');
  return job;
}
for (const type of ['sqlite', 'duckdb', 'pglite'] as const)
  describe(`baseline persisted translation jobs (${type})`, () => {
    beforeEach(async () => {
      db = await getTestDatabase({
        type,
        classes: [
          'LanguageOverride',
          'LanguagePreferences',
          'LanguageMutationRevision',
          'LanguageTranslationTask',
          'SmrtJob',
          'SmrtJobDedupeSlot',
          'SmrtJobEvent',
          'SmrtWorker',
        ],
      });
    });
    it('keeps resolver fallback and auto-enqueue on the same scope', async () => {
      const cases = [
        {
          suffix: 'denied',
          read: (resolve: () => Promise<unknown>) =>
            withTenant({ tenantId: A }, resolve),
          tenantId: null,
          expected: null,
        },
        {
          suffix: 'operator',
          read: (resolve: () => Promise<unknown>) =>
            withTenant({ tenantId: A }, () => withSuperAdminBypass(resolve)),
          tenantId: null,
          expected: null,
        },
        {
          suffix: 'empty-ambient',
          read: (resolve: () => Promise<unknown>) =>
            withTenant({ tenantId: A }, resolve),
          tenantId: '',
          expected: null,
        },
        {
          suffix: 'empty-operator',
          read: (resolve: () => Promise<unknown>) =>
            withTenant({ tenantId: A }, () => withSuperAdminBypass(resolve)),
          tenantId: '',
          expected: null,
        },
        {
          suffix: 'empty-no-context',
          read: (resolve: () => Promise<unknown>) => resolve(),
          tenantId: '',
          expected: null,
        },
        {
          suffix: 'explicit-tenant',
          read: (resolve: () => Promise<unknown>) =>
            withTenant({ tenantId: A }, resolve),
          tenantId: A,
          expected: { type: 'tenant', tenantId: A },
        },
        {
          suffix: 'ambient',
          read: (resolve: () => Promise<unknown>) =>
            withTenant({ tenantId: A }, resolve),
          tenantId: undefined,
          expected: { type: 'tenant', tenantId: A },
        },
        {
          suffix: 'no-context',
          read: (resolve: () => Promise<unknown>) => resolve(),
          tenantId: null,
          expected: { type: 'app' },
        },
        {
          suffix: 'system',
          read: (resolve: () => Promise<unknown>) =>
            withTenant({ tenantId: A }, () => withSystemContext(resolve)),
          tenantId: null,
          expected: { type: 'app' },
        },
      ] as const;
      const overrides = await LanguageOverrideCollection.create({ db });
      const jobs = await SmrtJobCollection.create({ db });
      for (const { suffix, read, tenantId, expected } of cases) {
        const key = `resolver.scope.${suffix}`;
        defineLanguageString({ key, locale: 'en', template: 'APP source' });
        await withSystemContext(() =>
          overrides.create({
            key,
            locale: 'en',
            tenantId: A,
            template: 'Tenant source',
          }),
        );
        const fallback = await read(() =>
          resolveLanguageString(key, {
            db,
            locale: 'es',
            ...(tenantId !== undefined ? { tenantId } : {}),
          }),
        );
        expect(fallback).toMatchObject({
          text: expected?.type === 'tenant' ? 'Tenant source' : 'APP source',
          source: 'fallback',
          resolvedFromLocale: 'en',
        });
        const rows = await withSystemContext(() =>
          jobs.list({ where: { queue: 'languages' }, cache: false }),
        );
        const matchingJobs = rows.filter(({ args }) => args.key === key);
        const revisions = await db.query(
          'SELECT context FROM _smrt_language_mutation_revisions WHERE key = ? AND locale = ? ORDER BY context',
          key,
          'es',
        );
        if (!expected) {
          expect.soft(matchingJobs.map(({ tenantId }) => tenantId)).toEqual([]);
          expect.soft(revisions.rows.map(({ context }) => context)).toEqual([]);
          expect
            .soft(
              (await db.query('SELECT id FROM _smrt_job_dedupe_slots')).rows,
            )
            .toEqual([]);
        } else {
          expect(matchingJobs).toHaveLength(1);
          expect(matchingJobs[0]).toMatchObject({
            tenantId: expected.type === 'tenant' ? A : null,
            args: {
              tenantId: expected.type === 'tenant' ? A : null,
              scope: expected,
              _dedupId: scopedTranslationJobId(key, 'es', expected),
            },
          });
          expect(revisions.rows.map(({ context }) => context).sort()).toEqual(
            expected.type === 'tenant' ? [A, '__app__'].sort() : ['__app__'],
          );
        }
      }
      expect(ai.message).not.toHaveBeenCalled();
    });

    it('rejects explicitly empty direct enqueue scope before preparation', async () => {
      for (const caller of ['app', 'tenant'] as const) {
        const key = `native.empty.${caller}`;
        defineLanguageString({ key, locale: 'en', template: 'APP source' });
        const enqueue = () =>
          enqueueTranslationJob({ db, key, targetLocale: 'es', tenantId: '' });
        const result = await Promise.allSettled([
          caller === 'app' ? enqueue() : withTenant({ tenantId: A }, enqueue),
        ]);
        expect
          .soft(result)
          .toMatchObject([
            { status: 'rejected', reason: expect.any(TypeError) },
          ]);
      }
      for (const table of [
        '_smrt_jobs',
        '_smrt_job_dedupe_slots',
        '_smrt_language_mutation_revisions',
      ]) {
        expect
          .soft((await db.query(`SELECT id FROM ${table}`)).rows)
          .toEqual([]);
      }
      expect(ai.message).not.toHaveBeenCalled();
    });

    const nativeRevisionCases = [
      {
        label: 'APP owned',
        owner: null,
        token: 'expectedRevision',
        reset: { type: 'app' },
      },
      {
        label: 'tenant owned',
        owner: A,
        token: 'expectedRevision',
        reset: { type: 'tenant', tenantId: A },
      },
      {
        label: 'tenant inherited APP',
        owner: A,
        token: 'expectedAppRevision',
        reset: { type: 'app' },
      },
    ] as const;
    it.each(
      nativeRevisionCases,
    )('rejects a persisted native job missing its $label revision after RESET', async ({
      owner,
      token,
      reset,
    }) => {
      const key = `native.partial.${token}`;
      defineLanguageString({ key, locale: 'en', template: 'Hello {name}' });
      const enqueued = await withSystemContext(() =>
        enqueueTranslationJob({ db, key, targetLocale: 'es', tenantId: owner }),
      );
      const jobs = await SmrtJobCollection.create({ db });
      const job = await withSystemContext(() => jobs.get({ id: enqueued.id }));
      if (!job) throw new Error('Missing queued translation');
      expect(job.args[token]).toBeTruthy();
      const { [token]: _removed, ...partial } = job.args;
      job.args = partial;
      job.maxAttempts = 1;
      await withSystemContext(() => job.save());

      const service = await LanguageSettingsService.create(
        { db },
        {
          scope: reset,
          authorize: () => true,
          catalogs: [
            {
              packageName: 'test',
              messages: [{ key, locale: 'en', template: 'Hello {name}' }],
            },
          ],
        },
      );
      await withSystemContext(() => service.resetOverride(key, 'es'));
      const readRevisions = () =>
        db.query(
          'SELECT context, revision FROM _smrt_language_mutation_revisions WHERE key = ? AND locale = ? ORDER BY context',
          key,
          'es',
        );
      const revisionsAfterReset = await readRevisions();

      await runLegacyWorker();
      const waitForTerminal = () =>
        vi.waitFor(
          async () => {
            const persisted = await withSystemContext(() =>
              jobs.get({ id: enqueued.id }, { cache: false }),
            );
            if (
              persisted?.status !== 'failed' &&
              persisted?.status !== 'completed'
            ) {
              throw new Error('Translation is still pending');
            }
            return persisted;
          },
          { timeout: 15000 },
        );
      const terminal = await waitForTerminal();
      const overrides = await LanguageOverrideCollection.create({ db });
      expect.soft(terminal.status).toBe('failed');
      expect(terminal.args).toEqual(partial);
      if (terminal.status === 'failed') {
        await withSystemContext(() => terminal.retry());
        expect(terminal.status).toBe('pending');
        const retried = await waitForTerminal();
        expect(retried.status).toBe('failed');
        expect(retried.args).toEqual(partial);
      }
      expect.soft(ai.message).not.toHaveBeenCalled();
      expect
        .soft((await overrides.getAppOverride(key, 'es'))?.template)
        .toBeUndefined();
      expect
        .soft((await overrides.getTenantOverride(key, 'es', A))?.template)
        .toBeUndefined();
      expect((await readRevisions()).rows).toEqual(revisionsAfterReset.rows);
    });

    for (const timing of ['before dispatch', 'during provider'] as const) {
      it.each(
        nativeRevisionCases,
      )(`preserves a native $label RESET ${timing} with intact revisions`, async ({
        owner,
        token,
        reset,
      }) => {
        const key = `native.intact.${token}`;
        defineLanguageString({ key, locale: 'en', template: 'Hello {name}' });
        const enqueue = () =>
          withSystemContext(() =>
            enqueueTranslationJob({
              db,
              key,
              targetLocale: 'es',
              tenantId: owner,
            }),
          );
        const enqueued = await enqueue();
        const jobs = await SmrtJobCollection.create({ db });
        const original = await withSystemContext(() =>
          jobs.get({ id: enqueued.id }, { cache: false }),
        );
        if (!original) throw new Error('Missing queued translation');

        const service = await LanguageSettingsService.create(
          { db },
          {
            scope: reset,
            authorize: () => true,
            catalogs: [
              {
                packageName: 'test',
                messages: [{ key, locale: 'en', template: 'Hello {name}' }],
              },
            ],
          },
        );
        const readRevisions = async () =>
          (
            await db.query(
              'SELECT context, revision FROM _smrt_language_mutation_revisions WHERE key = ? AND locale = ? ORDER BY context',
              key,
              'es',
            )
          ).rows.map(({ context, revision }) => ({ context, revision }));
        const resetContext = reset.type === 'app' ? '__app__' : reset.tenantId;
        const beforeReset = await readRevisions();
        expect(original.args[token]).toBe(
          beforeReset.find(({ context }) => context === resetContext)?.revision,
        );
        if (owner) expect(original.args.expectedAppRevision).toBeTruthy();
        let revisionsAfterReset:
          | Awaited<ReturnType<typeof readRevisions>>
          | undefined;
        const resetTarget = async () => {
          await withSystemContext(() => service.resetOverride(key, 'es'));
          revisionsAfterReset = await readRevisions();
        };
        if (timing === 'before dispatch') await resetTarget();
        else {
          ai.message.mockImplementationOnce(async () => {
            await resetTarget();
            return '{"translation":"Hola {name}"}';
          });
        }

        await runLegacyWorker();
        const terminal = await status(enqueued.id, 'completed');
        expect(terminal.args).toEqual(original.args);
        expect(revisionsAfterReset).toBeDefined();
        expect(
          revisionsAfterReset?.find(({ context }) => context === resetContext)
            ?.revision,
        ).not.toBe(original.args[token]);
        expect
          .soft(ai.message)
          .toHaveBeenCalledTimes(timing === 'before dispatch' ? 0 : 1);
        const overrides = await LanguageOverrideCollection.create({ db });
        expect(await overrides.getAppOverride(key, 'es')).toBeNull();
        expect(await overrides.getTenantOverride(key, 'es', A)).toBeNull();
        expect(await readRevisions()).toEqual(revisionsAfterReset);

        ai.message.mockClear();
        const fresh = await enqueue();
        expect(fresh.status).toBe('enqueued');
        expect(fresh.id).not.toBe(enqueued.id);
        const translated = await status(fresh.id, 'completed');
        expect(translated.args[token]).not.toBe(original.args[token]);
        expect(ai.message).toHaveBeenCalledOnce();
        const app = await overrides.getAppOverride(key, 'es');
        const tenant = await overrides.getTenantOverride(key, 'es', A);
        expect(app?.template).toBe(owner ? undefined : 'Hola {name}');
        expect(tenant?.template).toBe(owner ? 'Hola {name}' : undefined);
      });
    }

    it('executes real baseline APP/null and tenantA/B rows without rewriting their old identity', async () => {
      const jobs: SmrtJob[] = [];
      for (const [index, owner] of [null, A, B].entries())
        jobs.push(await persistedBaseline(`legacy.execute.${index}`, owner));
      await runLegacyWorker();
      const overrides = await LanguageOverrideCollection.create({ db });
      for (const [index, job] of jobs.entries()) {
        const completed = await status(String(job.id), 'completed');
        expect(completed.args).toEqual(job.args);
        const key = `legacy.execute.${index}`;
        const row = job.tenantId
          ? await overrides.getTenantOverride(key, 'es', job.tenantId)
          : await overrides.getAppOverride(key, 'es');
        expect(row?.template).toBe('Hola {name}');
        if (job.tenantId)
          expect(await overrides.getAppOverride(key, 'es')).toBeNull();
      }
      expect(ai.message).toHaveBeenCalledTimes(3);
    });
    for (const [index, { label, owner, humanScope }] of (
      [
        { label: 'APP', owner: null, humanScope: { type: 'app' } },
        {
          label: 'tenant',
          owner: A,
          humanScope: { type: 'tenant', tenantId: A },
        },
        { label: 'inherited APP', owner: A, humanScope: { type: 'app' } },
      ] satisfies {
        label: string;
        owner: string | null;
        humanScope: LanguageScope;
      }[]
    ).entries()) {
      for (const saveFirst of [false, true]) {
        it(`does not resurrect prestart ${label} ${saveFirst ? 'save-reset' : 'absent-reset'}`, async () => {
          const key = `legacy.prestart.${index}.${saveFirst}`;
          const job = await persistedBaseline(key, owner);
          const service = await LanguageSettingsService.create(
            { db },
            {
              scope: humanScope,
              authorize: () => true,
              catalogs: [
                {
                  packageName: 'test',
                  messages: [{ key, locale: 'en', template: 'Hello {name}' }],
                },
              ],
            },
          );
          await withSystemContext(async () => {
            if (saveFirst)
              await service.saveOverride(key, 'es', 'Human {name}');
            await service.resetOverride(key, 'es');
          });
          await runLegacyWorker();
          await status(String(job.id), 'completed');
          const overrides = await LanguageOverrideCollection.create({ db });
          expect(await overrides.getAppOverride(key, 'es')).toBeNull();
          expect(await overrides.getTenantOverride(key, 'es', A)).toBeNull();
          expect(ai.message).not.toHaveBeenCalled();
        });
      }
    }
    it('allows untouched baseline tenants to share a pristine inherited APP revision', async () => {
      const key = 'legacy.shared-pristine';
      const first = await persistedBaseline(key, A);
      const second = await persistedBaseline(key, B);
      await runLegacyWorker();
      await status(String(first.id), 'completed');
      await status(String(second.id), 'completed');
      const overrides = await LanguageOverrideCollection.create({ db });
      expect((await overrides.getTenantOverride(key, 'es', A))?.template).toBe(
        'Hola {name}',
      );
      expect((await overrides.getTenantOverride(key, 'es', B))?.template).toBe(
        'Hola {name}',
      );
      expect(await overrides.getAppOverride(key, 'es')).toBeNull();
      expect(ai.message).toHaveBeenCalledTimes(2);
    });
    it('skips unknown UUID history for legacy work but preserves explicit scoped UUID snapshots', async () => {
      const cases: { owner: string | null; historyScope: LanguageScope }[] = [
        { owner: null, historyScope: { type: 'app' } },
        { owner: A, historyScope: { type: 'tenant', tenantId: A } },
        { owner: A, historyScope: { type: 'app' } },
      ];
      for (const [index, { owner, historyScope }] of cases.entries()) {
        ai.message.mockClear();
        const key = `legacy.unknown-history.${index}`;
        const old = await persistedBaseline(key, owner);
        await captureLanguageRevision({ db }, historyScope, key, 'es');
        const token = randomUUID();
        const context =
          historyScope.type === 'app' ? '__app__' : historyScope.tenantId;
        // Model an opaque UUID token persisted before pristine markers existed.
        // No timestamp is interpreted or rewritten to assert freshness.
        await db.query(
          'UPDATE _smrt_language_mutation_revisions SET revision = ? WHERE key = ? AND locale = ? AND context = ?',
          token,
          key,
          'es',
          context,
        );
        await runLegacyWorker();
        await status(String(old.id), 'completed');
        expect(ai.message).not.toHaveBeenCalled();
        const revisions = await db.query(
          'SELECT revision FROM _smrt_language_mutation_revisions WHERE key = ? AND locale = ? AND context = ?',
          key,
          'es',
          context,
        );
        expect(revisions.rows[0]?.revision).toBe(token);
        const fresh = await withSystemContext(() =>
          enqueueTranslationJob({
            db,
            key,
            targetLocale: 'es',
            tenantId: owner,
          }),
        );
        const jobs = await SmrtJobCollection.create({ db });
        const queued = await withSystemContext(() =>
          jobs.get({ id: fresh.id }),
        );
        const snapshot =
          owner && historyScope.type === 'app'
            ? queued?.args?.expectedAppRevision
            : queued?.args?.expectedRevision;
        expect(snapshot).toBe(token);
        await status(fresh.id, 'completed');
        expect(ai.message).toHaveBeenCalledOnce();
        const overrides = await LanguageOverrideCollection.create({ db });
        const output = owner
          ? await overrides.getTenantOverride(key, 'es', owner)
          : await overrides.getAppOverride(key, 'es');
        expect(output?.template).toBe('Hola {name}');
        await runner?.stop();
        runner = undefined;
      }
    });
    it('retries failed real baseline rows with unchanged identity and native ownership', async () => {
      for (const [index, owner] of [null, A].entries()) {
        ai.message.mockRejectedValueOnce(
          Object.assign(new Error('Offline transient'), { retryable: false }),
        );
        const job = await persistedBaseline(`legacy.retry.${index}`, owner);
        await runLegacyWorker();
        const failed = await status(String(job.id), 'failed');
        expect(failed.args).toEqual(job.args);
        await withSystemContext(() => failed.retry());
        const completed = await status(String(job.id), 'completed');
        expect(completed.args).toEqual(job.args);
        expect(completed.tenantId).toBe(owner);
        await runner?.stop();
        runner = undefined;
      }
      expect(ai.message).toHaveBeenCalledTimes(4);
    });
    it('rejects malformed, mixed, foreign-owner and wrong-queue payloads before AI', async () => {
      const patches: {
        owner: string | null;
        patch: (args: Record<string, unknown>) => Record<string, unknown>;
        queue?: string;
      }[] = [
        { owner: null, patch: (a) => ({ ...a, _dedupId: 'wrong' }) },
        {
          owner: null,
          patch: (a) => {
            const { _dedupId: _missing, ...rest } = a;
            return rest;
          },
        },
        {
          owner: null,
          patch: (a) => ({
            ...a,
            _dedupId: scopedTranslationJobId(String(a.key), 'es', {
              type: 'app',
            }),
          }),
        },
        { owner: null, patch: (a) => ({ ...a, scope: { type: 'app' } }) },
        { owner: null, patch: (a) => ({ ...a, enqueueToken: 'new-marker' }) },
        {
          owner: null,
          patch: (a) => ({ ...a, expectedRevision: 'new-marker' }),
        },
        {
          owner: null,
          patch: (a) => ({
            ...a,
            glossarySnapshot: '',
            glossaryHash: 'new-marker',
          }),
        },
        { owner: null, patch: (a) => ({ ...a, model: 'manual' }) },
        { owner: null, patch: (a) => ({ ...a, unknown: true }) },
        { owner: null, patch: (a) => ({ ...a, _agentConfig: {} }) },
        {
          owner: null,
          patch: (a) => ({ ...a, _scheduleId: 'stripped-marker' }),
        },
        {
          owner: null,
          patch: (a) => {
            const { tenantId: _omitted, ...rest } = a;
            return rest;
          },
        },
        { owner: A, patch: (a) => ({ ...a, tenantId: B }) },
        { owner: A, patch: (a) => ({ ...a, tenantId: null }) },
        { owner: null, patch: (a) => ({ ...a, tenantId: A }) },
        { owner: null, patch: (a) => ({ ...a, sourceHash: 'invalid' }) },
        { owner: null, patch: (a) => a, queue: 'custom-only' },
      ];
      const jobs: SmrtJob[] = [];
      for (const [index, entry] of patches.entries()) {
        const job = await persistedBaseline(
          `legacy.reject.${index}`,
          entry.owner,
        );
        job.args = entry.patch(job.args ?? {});
        job.maxAttempts = 1;
        if (entry.queue) job.queue = entry.queue;
        await withSystemContext(() => job.save());
        jobs.push(job);
      }
      // A consistent new-format scope+dedup still cannot override native ownership.
      defineLanguageString({
        key: 'new.foreign',
        locale: 'en',
        template: 'Hello {name}',
      });
      const native = await withSystemContext(() =>
        enqueueTranslationJob({
          db,
          key: 'new.foreign',
          targetLocale: 'es',
          tenantId: A,
        }),
      );
      const other = await withSystemContext(() =>
        enqueueTranslationJob({
          db,
          key: 'new.foreign',
          targetLocale: 'es',
          tenantId: B,
        }),
      );
      const collection = await SmrtJobCollection.create({ db });
      const forged = await withSystemContext(() =>
        collection.get({ id: native.id }),
      );
      const donor = await withSystemContext(() =>
        collection.get({ id: other.id }),
      );
      if (!forged || !donor) throw new Error('Missing new fixtures');
      forged.args = donor.args;
      forged.maxAttempts = 1;
      await withSystemContext(() => forged.save());
      await withSystemContext(() => donor.delete());
      jobs.push(forged);
      defineLanguageString({
        key: 'new.downgrade',
        locale: 'en',
        template: 'Hello {name}',
      });
      const modern = await withSystemContext(() =>
        enqueueTranslationJob({
          db,
          key: 'new.downgrade',
          targetLocale: 'es',
          tenantId: null,
        }),
      );
      const downgraded = await withSystemContext(() =>
        collection.get({ id: modern.id }),
      );
      if (!downgraded) throw new Error('Missing downgrade fixture');
      const {
        key,
        sourceLocale,
        sourceTemplate,
        sourceHash,
        targetLocale,
        tenantId,
      } = downgraded.args ?? {};
      downgraded.args = {
        key,
        sourceLocale,
        sourceTemplate,
        sourceHash,
        targetLocale,
        tenantId,
        _dedupId: buildTranslationJobId(String(key), 'es'),
      };
      downgraded.maxAttempts = 1;
      await withSystemContext(() => downgraded.save());
      jobs.push(downgraded);
      await runLegacyWorker(['languages', 'custom-only']);
      for (const job of jobs) await status(String(job.id), 'failed');
      expect(ai.message).not.toHaveBeenCalled();
      const overrides = await LanguageOverrideCollection.create({ db });
      for (const tenantId of [null, A, B])
        expect(
          await overrides.list({ where: { locale: 'es', tenantId } }),
        ).toHaveLength(0);
    });
    it('keeps existing exact human wording without consulting AI', async () => {
      const jobs: SmrtJob[] = [];
      const overrides = await LanguageOverrideCollection.create({ db });
      for (const [index, tenantId] of [null, A].entries()) {
        const key = `legacy.exact.${index}`;
        jobs.push(await persistedBaseline(key, tenantId));
        await withSystemContext(() =>
          overrides.create({
            key,
            locale: 'es',
            tenantId,
            template: 'Human {name}',
            auto_generated: false,
          }),
        );
      }
      await runLegacyWorker();
      for (const job of jobs) await status(String(job.id), 'completed');
      expect(ai.message).not.toHaveBeenCalled();
      expect(
        (await overrides.getAppOverride('legacy.exact.0', 'es'))?.template,
      ).toBe('Human {name}');
      expect(
        (await overrides.getTenantOverride('legacy.exact.1', 'es', A))
          ?.template,
      ).toBe('Human {name}');
    });
    it('requires authentic dispatch for legacy identity even when supplied an otherwise correct persisted payload', async () => {
      const job = await persistedBaseline('legacy.direct', null);
      const task = new LanguageTranslationTask({ db });
      await task.initialize();
      await expect(
        task.execute(job.args as unknown as TranslationJobPayload),
      ).rejects.toThrow('identity');
      expect(ai.message).not.toHaveBeenCalled();
    });
    it('preserves exact human wording and save/absent-RESET races for APP, tenant and inherited APP revisions', async () => {
      const races: { owner: string | null; humanScope: LanguageScope }[] = [
        { owner: null, humanScope: { type: 'app' } },
        { owner: A, humanScope: { type: 'tenant', tenantId: A } },
        { owner: A, humanScope: { type: 'app' } },
      ];
      for (const [index, { owner, humanScope }] of races.entries()) {
        for (const operation of ['save', 'reset'] as const) {
          const key = `legacy.race.${index}.${operation}`;
          const service = await LanguageSettingsService.create(
            { db },
            {
              scope: humanScope,
              authorize: () => true,
              catalogs: [
                {
                  packageName: 'test',
                  messages: [{ key, locale: 'en', template: 'Hello {name}' }],
                },
              ],
            },
          );
          ai.message.mockImplementationOnce(async () => {
            await withSystemContext(() =>
              operation === 'save'
                ? service.saveOverride(key, 'es', 'Human {name}')
                : service.resetOverride(key, 'es'),
            );
            return '{"translation":"Hola {name}"}';
          });
          const job = await persistedBaseline(key, owner);
          // The archived producer predates collection auto-save and saves twice.
          // Persist fully before the upgraded worker starts, as in a real upgrade.
          await runLegacyWorker();
          await status(String(job.id), 'completed');
          const overrides = await LanguageOverrideCollection.create({ db });
          const app = await overrides.getAppOverride(key, 'es');
          const tenant = await overrides.getTenantOverride(key, 'es', A);
          if (operation === 'save')
            expect(
              humanScope.type === 'app' ? app?.template : tenant?.template,
            ).toBe('Human {name}');
          else {
            expect(app).toBeNull();
            expect(tenant).toBeNull();
          }
          if (owner === A && humanScope.type === 'app')
            expect(tenant).toBeNull();
          await runner?.stop();
          runner = undefined;
        }
      }
    });
  });
