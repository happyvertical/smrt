import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { clearCache, setConfig } from '@happyvertical/smrt-config';
import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import { SmrtJobCollection, type TaskRunner } from '@happyvertical/smrt-jobs';
import {
  resetTenancy,
  setupTestTenancy,
  withSystemContext,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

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
