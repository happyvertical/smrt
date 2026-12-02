import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import * as uiCatalog from '@happyvertical/smrt-ui/i18n/catalog';
import { mount, tick, unmount } from 'svelte';
import ts from 'typescript';
import { afterEach, expect, it, vi } from 'vitest';
import * as inferenceCatalog from '../../../inference/src/i18n/catalog.js';
import * as promptsCatalog from '../../../prompts/src/i18n/catalog.js';
import * as shellCatalog from '../../../smrt-svelte/src/i18n/catalog.js';
import * as usersCatalog from '../../../users/src/i18n/catalog.js';
import * as languagesCatalog from '../i18n/catalog.js';

const offline = vi.hoisted(() => ({
  jobs: new Map<
    string,
    {
      id: string;
      tenantId: string | null;
      args: Record<string, unknown>;
      status: string;
      attempts: number;
    }
  >(),
  disabled: false,
}));
// Browser integration crosses real panel/operation/coordinator boundaries. Only
// native persistence/worker transport is offline; real SQL/worker matrix is separate.
vi.mock('@happyvertical/smrt-jobs', () => ({
  SmrtJobCollection: {
    create: vi.fn(async () => ({
      list: async ({
        where,
      }: {
        where: { id: string[]; tenantId: string | null };
      }) =>
        [...offline.jobs.values()].filter(
          (job) => where.id.includes(job.id) && job.tenantId === where.tenantId,
        ),
    })),
  },
}));
vi.mock('@happyvertical/smrt-tenancy', () => ({
  getTenantId: () => undefined,
  withSystemContext: (fn: () => unknown) => fn(),
}));
vi.mock('../jobs/translation-job.js', () => ({
  enqueueTranslationJob: async (args: {
    key: string;
    targetLocale: string;
    tenantId: string | null;
  }) => {
    const id = `${args.tenantId ?? 'app'}:${args.targetLocale}:${args.key}`;
    if (offline.disabled) return { id, status: 'skipped' };
    if (offline.jobs.has(id)) return { id, status: 'duplicate' };
    offline.jobs.set(id, {
      id,
      tenantId: args.tenantId,
      status: 'pending',
      attempts: 0,
      args: {
        key: args.key,
        targetLocale: args.targetLocale,
        scope: args.tenantId
          ? { type: 'tenant', tenantId: args.tenantId }
          : { type: 'app' },
      },
    });
    return { id, status: 'enqueued' };
  },
}));

// Execute the actual authored scaffold catalog without generating its .svelte-kit
// tsconfig. Only the six explicit package imports are supplied; app/locale modules
// are read from the scaffold itself, so additions change this fixture honestly.
function scaffoldModule(file: string): Record<string, unknown> {
  const packages: Record<string, unknown> = {
    '@happyvertical/smrt-ui/i18n/catalog': uiCatalog,
    '@happyvertical/smrt-svelte/i18n/catalog': shellCatalog,
    '@happyvertical/smrt-inference/i18n/catalog': inferenceCatalog,
    '@happyvertical/smrt-prompts/i18n/catalog': promptsCatalog,
    '@happyvertical/smrt-users/i18n/catalog': usersCatalog,
    '@happyvertical/smrt-languages/i18n/catalog': languagesCatalog,
  };
  const exports = {};
  const code = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  new Function('require', 'exports', code)((specifier: string) => {
    if (packages[specifier]) return packages[specifier];
    if (specifier.startsWith('./'))
      return scaffoldModule(
        resolve(dirname(file), `${specifier.replace(/\.js$/, '')}.ts`),
      );
    throw new Error(`Unexpected scaffold catalog dependency ${specifier}`);
  }, exports);
  return exports;
}
const { applicationCatalog } = scaffoldModule(
  resolve('../template-sveltekit/template/src/lib/i18n/catalog.ts'),
) as { applicationCatalog: uiCatalog.ApplicationMessageCatalog };

import { LanguageFillCoordinator } from '../language-fill.js';
import {
  createLanguageOperationExecutor,
  type LanguageOperationHost,
  parseLanguageOperation,
} from '../operations.js';
import type {
  LanguageScope,
  LanguageSettingsInventory,
} from '../settings-types.js';
import Harness from './__tests__/FullCatalogFill.svelte';

let component: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  document.body.innerHTML = '';
  offline.jobs.clear();
  offline.disabled = false;
});
const defaultSources = applicationCatalog.messages.filter(
  (message) => message.locale === 'en',
);
function inventory(sources = defaultSources): LanguageSettingsInventory {
  return {
    preferences: { defaultLocale: 'en', enabledLocales: ['en', 'fr'] },
    coverage: {
      total: sources.length,
      exact: 0,
      missing: sources.length,
      pendingReview: 0,
    },
    rows: sources.map((message) => ({
      key: message.key,
      packageName: message.packageName ?? 'test',
      locale: 'fr',
      shippedTemplate: null,
      effectiveTemplate: message.template,
      inheritedTemplate: message.template,
      overrideTemplate: null,
      source: 'code',
      resolvedFromLocale: 'en',
      exact: false,
      autoGenerated: false,
      pendingReview: false,
    })),
  };
}
function fixture(
  data: LanguageSettingsInventory,
  scope: LanguageScope = { type: 'app' },
  allowed = true,
) {
  const authorize = vi.fn(async () => {
    if (!allowed) throw new Error('Forbidden');
  });
  const service = {
    getScope: () => scope,
    authorizeOperation: authorize,
    list: async ({
      search,
      packageName,
    }: {
      search?: string;
      packageName?: string;
    }) => ({
      rows: data.rows.filter(
        (row) =>
          (!packageName || row.packageName === packageName) &&
          (!search ||
            [
              row.key,
              row.packageName,
              row.shippedTemplate,
              row.effectiveTemplate,
            ].some((text) =>
              text?.toLowerCase().includes(search.toLowerCase()),
            )),
      ),
    }),
  };
  const fill = new LanguageFillCoordinator(
    service,
    {},
    scope,
    data.rows.map((row) => ({
      key: row.key,
      locale: 'en',
      template: row.effectiveTemplate ?? '',
    })),
  );
  const execute = createLanguageOperationExecutor({
    reviewerId: 'verified-owner',
    authorize,
    settings: async () => service,
    fill: () => fill,
  } as unknown as LanguageOperationHost);
  const calls: Record<string, unknown>[] = [];
  const command = async (payload: Record<string, unknown>) => {
    const input = JSON.parse(JSON.stringify({ ...payload, scope: scope.type })); // actual JSON transport, strict public parser
    calls.push(input);
    return execute(input);
  };
  const panel = {
    scopeLabel: scope.type,
    onPreview: async (selection: unknown) =>
      command({
        operation: 'fillPreview',
        ...(selection as object),
      }) as Promise<{ eligibleCount: number }>,
    onEnqueue: async (selection: unknown) =>
      command({
        operation: 'fillEnqueue',
        ...(selection as object),
      }) as ReturnType<LanguageFillCoordinator['enqueue']>,
    onProgress: async (ids: string[]) =>
      command({ operation: 'fillProgress', ids }) as ReturnType<
        LanguageFillCoordinator['progress']
      >,
    onReview: vi.fn(),
  };
  return { panel, command, calls };
}
async function click(label: string) {
  const button = [...document.querySelectorAll('button')].find(
    (button) => button.textContent === label,
  );
  expect(button, label).toBeTruthy();
  if (!button) throw new Error(`Missing ${label}`);
  button.click();
  await tick();
  await vi.waitFor(() =>
    expect(
      document
        .querySelector('[data-smrt-component="LanguageFillPanel"]')
        ?.getAttribute('aria-busy'),
    ).toBe('false'),
  );
}
async function filter(value: string) {
  const input = document.querySelector<HTMLInputElement>('input[type=search]');
  if (!input) throw new Error('Missing search input');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
}
it('mounts the real generated default catalog and transports every missing key through strict operations, progress and duplicate retry', async () => {
  const data = inventory();
  expect(data.rows.length).toBeGreaterThan(1000);
  const f = fixture(data);
  component = mount(Harness, {
    target: document.body,
    props: { inventory: data, panel: f.panel },
  });
  await tick();
  await click('Preview eligible strings');
  expect(f.calls[0]).toEqual({
    scope: 'app',
    operation: 'fillPreview',
    locale: 'fr',
  });
  expect(document.body.textContent).toContain(
    `Eligible strings: ${data.rows.length.toLocaleString('en')}`,
  );
  await click('Translate selected gaps');
  expect(offline.jobs.size).toBe(data.rows.length);
  const progress = f.calls.filter((call) => call.operation === 'fillProgress');
  expect(progress.map((call) => (call.ids as string[]).length)).toEqual([
    1000,
    data.rows.length - 1000,
  ]);
  expect(progress.flatMap((call) => call.ids as string[])).toHaveLength(
    data.rows.length,
  );
  expect(
    document.querySelector('[data-smrt-component="LanguageFillPanel"]')
      ?.textContent,
  ).toContain(data.rows.at(-1)?.key);
  await click('Retry missing strings');
  await click('Translate selected gaps');
  expect(offline.jobs.size).toBe(data.rows.length);
  expect(
    f.calls.filter((call) => call.operation === 'fillEnqueue'),
  ).toHaveLength(2);
  await f.command({ operation: 'fillRetry', locale: 'fr' });
  expect(offline.jobs.size).toBe(data.rows.length);
  const page = readFileSync(
    resolve(
      '../template-sveltekit/template/src/routes/settings/languages/+page.svelte',
    ),
    'utf8',
  );
  expect(page).toContain('search={selection.search}');
  expect(page).toContain('packageName={selection.packageName}');
  expect(page).not.toContain('keys={selection.keys}');
});
for (const scope of [
  { type: 'app' },
  { type: 'tenant', tenantId: 'tenant-a' },
] as const) {
  it(`keeps filtered >1000 selections complete and progress bounded for ${scope.type}`, async () => {
    const sources = Array.from({ length: 1205 }, (_, i) => ({
      key: `large.${i}`,
      locale: 'en',
      template: `Large ${i}`,
      packageName: 'large',
    }));
    const data = inventory([
      ...sources,
      {
        key: 'excluded',
        locale: 'en',
        template: 'Other',
        packageName: 'other',
      },
    ]);
    const f = fixture(data, scope);
    component = mount(Harness, {
      target: document.body,
      props: { inventory: data, panel: f.panel },
    });
    await tick();
    await filter('large');
    await click('Preview eligible strings');
    expect(f.calls[0]).toMatchObject({ search: 'large' });
    expect(f.calls[0]).not.toHaveProperty('keys');
    await click('Translate selected gaps');
    expect(offline.jobs.size).toBe(1205);
    expect(
      [...offline.jobs.values()].every(
        (job) =>
          job.tenantId === (scope.type === 'app' ? null : scope.tenantId),
      ),
    ).toBe(true);
    expect(
      f.calls
        .filter((call) => call.operation === 'fillProgress')
        .map((call) => (call.ids as string[]).length),
    ).toEqual([1000, 205]);
    await f.command({ operation: 'fillRetry', locale: 'fr', search: 'large' });
    expect(offline.jobs.size).toBe(1205);
  });
}
it('retains explicit1000/1001 limits and denies unauthorized or disabled fills without jobs', async () => {
  const keys = Array.from({ length: 1000 }, (_, i) => `test.${i}`);
  for (const operation of ['fillPreview', 'fillEnqueue', 'fillRetry']) {
    expect(() =>
      parseLanguageOperation({ scope: 'app', operation, locale: 'fr', keys }),
    ).not.toThrow();
    expect(() =>
      parseLanguageOperation({
        scope: 'app',
        operation,
        locale: 'fr',
        keys: [...keys, 'overflow'],
      }),
    ).toThrow();
  }
  for (const scope of [
    { type: 'app' },
    { type: 'tenant', tenantId: 'tenant-a' },
  ] as const) {
    const denied = fixture(inventory(), scope, false);
    await expect(
      denied.command({ operation: 'fillEnqueue', locale: 'fr' }),
    ).rejects.toThrow('Forbidden');
    expect(offline.jobs.size).toBe(0);
  }
  offline.disabled = true;
  const f = fixture(inventory());
  const result = (await f.command({
    operation: 'fillEnqueue',
    locale: 'fr',
  })) as Awaited<ReturnType<LanguageFillCoordinator['enqueue']>>;
  expect(result.jobs).toHaveLength(defaultSources.length);
  expect(result.jobs.every((job) => job.status === 'skipped')).toBe(true);
  expect(offline.jobs.size).toBe(0);
});
it('retains every accepted ID after a later progress batch fails and refreshes the complete selection', async () => {
  const data = inventory(
    Array.from({ length: 1001 }, (_, i) => ({
      key: `recover.${i}`,
      locale: 'en',
      template: 'Recovery',
      packageName: 'test',
    })),
  );
  const f = fixture(data);
  const original = f.panel.onProgress;
  let requests = 0;
  f.panel.onProgress = async (ids: string[]) => {
    if (++requests === 2) throw new Error('poll unavailable');
    return original(ids);
  };
  component = mount(Harness, {
    target: document.body,
    props: { inventory: data, panel: f.panel },
  });
  await tick();
  await click('Preview eligible strings');
  await click('Translate selected gaps');
  expect(offline.jobs.size).toBe(1001);
  expect(document.querySelector('[role=alert]')).not.toBeNull();
  await click('Refresh progress');
  expect(document.querySelector('[role=alert]')).toBeNull();
  const reads = f.calls.filter((call) => call.operation === 'fillProgress');
  expect(reads.slice(-2).map((call) => (call.ids as string[]).length)).toEqual([
    1000, 1,
  ]);
  expect(
    document.querySelector('[data-smrt-component="LanguageFillPanel"]')
      ?.textContent,
  ).toContain('recover.1000');
  expect(() =>
    parseLanguageOperation({
      scope: 'app',
      operation: 'fillProgress',
      ids: Array(1000).fill('id'),
    }),
  ).not.toThrow();
  expect(() =>
    parseLanguageOperation({
      scope: 'app',
      operation: 'fillProgress',
      ids: Array(1001).fill('id'),
    }),
  ).toThrow();
});
