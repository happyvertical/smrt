import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createInferenceSettingsController,
  createInferenceSettingsHost,
} from '../../../inference/src/server.js';
import { messageCatalog as inferenceCatalog } from '../../../inference/src/i18n/catalog.js';
import { messageCatalog as templateCatalog } from '../../src/i18n/catalog.js';
import {
  english,
  spanish,
} from '../../template/src/lib/i18n/messages.catalog.js';
import { resolveRequestLocale } from '../../template/src/lib/i18n/locales.js';
import { requireSettingsSession } from '../../host/settings.js';
import { postSetting } from '../../host/sveltekit-client.js';

const wiring = vi.hoisted(() => ({
  controller: undefined as unknown,
  url: new URL('http://localhost/settings/inference?lang=en'),
}));
vi.mock('./title-kit-stubs.ts', () => ({
  deserialize: (text: string) => JSON.parse(text),
  invalidateAll: vi.fn(),
  goto: vi.fn(),
  page: {
    get url() {
      return wiring.url;
    },
  },
  enhance: () => ({ destroy() {} }),
}));
vi.mock('@happyvertical/smrt-svelte/app', async () => ({
  ShellSettingsPage: (await import('./AcceptedFeedbackFrame.svelte')).default,
}));
vi.mock('@happyvertical/smrt-inference/svelte', async () => ({
  InferenceSettingsPanel: (await import('./AcceptedFeedbackProbe.svelte'))
    .default,
}));
vi.mock('#lib/server/settings.js', () => ({
  inferenceSettingsController: () =>
    new Proxy(
      {},
      {
        get:
          (_target, key) =>
          (...args: unknown[]) =>
            Reflect.apply(
              Reflect.get(wiring.controller as object, key),
              wiring.controller,
              args,
            ),
      },
    ),
  requireSettingsSession,
  PROMPTS_CUSTOMIZE_PERMISSION: 'prompts.customize',
  promptSettingsService: vi.fn(),
  settingsFailure: vi.fn(),
}));
vi.mock('#lib/server/i18n.js', () => ({
  nativeLanguageSnapshot: async (event: {
    url: URL;
    locals: Record<string, unknown>;
  }) => {
    const locale = resolveRequestLocale(
      {
        explicit: event.url.searchParams.get('lang'),
        cookie: 'en',
        acceptLanguage: 'en',
      },
      { defaultLocale: 'en', enabledLocales: ['en', 'es'] },
    );
    const snapshot = { locale, messages: messages(locale) };
    event.locals.i18n = snapshot;
    return snapshot;
  },
}));
import Harness from './SettingsRound7Harness.svelte';
import { actions as inferenceActions } from '../../template/src/routes/settings/inference/+page.server.js';
import { actions as promptActions } from '../../template/src/routes/settings/prompts/+page.server.js';

function messages(locale: string) {
  return {
    ...Object.fromEntries(
      [...inferenceCatalog.messages, ...templateCatalog.messages]
        .filter((m) => m.locale === locale)
        .map((m) => [m.key, m.template]),
    ),
    ...(locale === 'es' ? spanish : english),
  };
}
const instances: Array<ReturnType<typeof mount>> = [];
afterEach(async () => {
  for (const instance of instances) await unmount(instance);
  instances.length = 0;
  document.body.innerHTML = '';
  window.history.replaceState({}, '', '/');
  vi.unstubAllGlobals();
});
function setup(literal?: string) {
  const save = vi.fn(async () => {
    if (literal !== undefined) throw new Error(literal);
    return { ok: false as const, reason: 'conflict' };
  });
  wiring.controller = createInferenceSettingsController({
    host: createInferenceSettingsHost({
      database: async () => {
        throw new Error('No database access');
      },
    }),
    preferenceStore: async () => ({
      load: async () => ({
        tenant: { payload: {}, revision: 'before' },
        user: null,
        issues: [],
        canCustomize: { tenant: true, user: true },
      }),
      save,
      reset: async () => ({ ok: true }),
    }),
  });
  return save;
}
async function render(kind = 'inference', locale = 'en') {
  const target = document.createElement('div');
  document.body.append(target);
  const store = createI18nContext({ locale, messages: messages(locale) });
  instances.push(mount(Harness, { target, props: { store, kind } }));
  await tick();
  return { target, store };
}
function event(url: URL, init: RequestInit) {
  return {
    url,
    request: new Request(url, init),
    locals: { user: { id: 'actor' }, tenantId: 'tenant', permissions: [] },
  };
}
function wireFetch() {
  const results: unknown[] = [];
  const fetch = vi.fn(async (input: string, init: RequestInit) => {
    const requestUrl = new URL(input, wiring.url);
    const result = await inferenceActions.saveDefaults(
      event(requestUrl, init) as never,
    );
    results.push(result);
    // Only the framework serializer is stubbed; controller, action adapter,
    // postSetting and mounted page are the real production path.
    return Response.json({
      type: 'failure',
      status: result.status,
      data: result.data,
    });
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, results };
}
async function submit(target: HTMLElement) {
  target.querySelector('button')!.click();
  await vi.waitFor(() =>
    expect(target.querySelector('[role=alert]')).toBeTruthy(),
  );
}
it('keeps real controller revision-conflict feedback reactive without another write', async () => {
  wiring.url = new URL('http://localhost/settings/inference?lang=en');
  const save = setup();
  const { fetch, results } = wireFetch();
  const { target, store } = await render();
  await submit(target);
  const key = 'inference.presentation.changed_elsewhere';
  expect(target.textContent).toContain(messages('en')[key]);
  store.snapshot = { locale: 'es', messages: messages('es') };
  await tick();
  expect(target.textContent).toContain(messages('es')[key]);
  store.snapshot = { locale: 'en', messages: messages('en') };
  await tick();
  expect(target.textContent).toContain(messages('en')[key]);
  expect(results[0]).toMatchObject({ data: { error: messages('en')[key] } });
  expect(results[0]).toMatchObject({
    data: { errorPresentation: { key, variables: {} } },
  });
  expect(save).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledOnce();
});
it.each([
  'These settings changed elsewhere. Reload and try again.',
  'inference.presentation.changed_elsewhere',
  '',
])('preserves literal controller exceptions %j', async (literal) => {
  wiring.url = new URL('http://localhost/settings/inference?lang=en');
  setup(literal);
  const { fetch, results } = wireFetch();
  const { target, store } = await render();
  target.querySelector('button')!.click();
  await vi.waitFor(() => expect(results).toHaveLength(1));
  expect(results[0]).not.toHaveProperty('data.errorPresentation');
  if (literal)
    await vi.waitFor(() =>
      expect(target.querySelector('[role=alert]')?.textContent).toBe(literal),
    );
  await tick();
  store.snapshot = { locale: 'es', messages: messages('es') };
  await tick();
  expect(target.querySelector('[role=alert]')?.textContent ?? '').toBe(literal);
});
it('submits the mounted inference page with explicit URL locale ahead of English fallback', async () => {
  wiring.url = new URL('http://localhost/settings/inference?lang=es&lang=en');
  setup();
  const { fetch } = wireFetch();
  const { target } = await render('inference', 'es');
  // postSetting reads the actual browser location, as it does in a copied app.
  window.history.replaceState({}, '', wiring.url.pathname + wiring.url.search);
  await submit(target);
  const url = new URL(fetch.mock.calls[0][0], wiring.url);
  expect(url.searchParams.getAll('lang')).toEqual(['es', 'en']);
  expect(
    [...url.searchParams.keys()].filter((key) => key.startsWith('/')),
  ).toEqual(['/saveDefaults']);
  expect(target.textContent).toContain(
    messages('es')['inference.presentation.changed_elsewhere'],
  );
});
it('keeps explicit locale on the actual copied native prompt form and its denial response', async () => {
  wiring.url = new URL('http://localhost/settings/prompts?lang=es');
  const { target } = await render('prompts', 'es');
  const form = target.querySelector('form')!;
  const url = new URL(form.getAttribute('action')!, wiring.url);
  expect(url.searchParams.get('lang')).toBe('es');
  // Permissions may be revoked after page load; action authority remains current.
  const request = event(url, { method: 'POST', body: new FormData(form) });
  expect(await promptActions.savePrompt(request as never)).toMatchObject({
    status: 403,
    data: { error: spanish['app.settings.changeDenied'] },
  });
  expect(request.request.bodyUsed).toBe(false);
});
it.each([
  '',
  '?lang=&lang=es',
  '?/previous&lang=es-MX&lang=en',
])('keeps named-action and explicit locale precedence for %s', async (search) => {
  const url = new URL(`http://localhost/settings/inference${search}`);
  window.history.replaceState({}, '', url.pathname + url.search);
  const fetch = vi.fn(async (_input: string) =>
    Response.json({ type: 'failure', data: { error: 'Raw failure' } }),
  );
  vi.stubGlobal('fetch', fetch);
  expect(await postSetting('saveDefaults', {}, { reload: false })).toEqual({
    ok: false,
    error: 'Raw failure',
  });
  const target = new URL(fetch.mock.calls[0][0], url);
  expect(target.searchParams.getAll('lang')).toEqual(
    url.searchParams.getAll('lang'),
  );
  expect(
    [...target.searchParams.keys()].filter((key) => key.startsWith('/')),
  ).toEqual(['/saveDefaults']);
});
it('posts to another settings page when a wizard step shows its form', async () => {
  window.history.replaceState({}, '', '/onboarding?ai=api-key&lang=es');
  const fetch = vi.fn(async (_input: string) => Response.json({ type: 'failure', data: { error: 'Raw failure' } }));
  vi.stubGlobal('fetch', fetch);
  await postSetting('saveKey', {}, { reload: false, path: '/settings/inference' });
  const target = new URL(fetch.mock.calls[0][0], window.location.href);
  expect(target.pathname).toBe('/settings/inference');
  expect(target.searchParams.get('lang')).toBe('es');
  expect([...target.searchParams.keys()].filter((key) => key.startsWith('/'))).toEqual(['/saveKey']);
});
