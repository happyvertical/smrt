import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { messageCatalog as inference } from '../../../inference/src/i18n/catalog.js';
import { createInferenceSettingsPage } from '../../host/settings.js';
import { messageCatalog as template } from '../../src/i18n/catalog.js';
import { english, spanish } from '../../template/src/lib/i18n/messages.catalog.js';
import Harness from './CookbookRound58Harness.svelte';

const { invalidateAll } = vi.hoisted(() => ({ invalidateAll: vi.fn() }));
vi.mock('./title-kit-stubs.ts', () => ({
  deserialize: (text: string) => JSON.parse(text),
  invalidateAll,
  goto: vi.fn(),
  page: { url: new URL('https://app.test/settings') },
}));
vi.mock('@happyvertical/smrt-svelte/app', async () => ({
  ShellSettingsPage: (await import('./AcceptedFeedbackFrame.svelte')).default,
}));
vi.mock('@happyvertical/smrt-svelte/connect-ai', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ConnectAi: (await import('./AcceptedFeedbackFrame.svelte')).default,
  connectAiNavigation: () => ({ screen: 'choices' }),
  createConnectAiClient: vi.fn(),
}));
vi.mock('@happyvertical/smrt-svelte/settings', async () => ({
  OwnerApprovalsSettings: (await import('./AcceptedFeedbackFrame.svelte')).default,
}));
vi.mock('@happyvertical/smrt-chat/svelte', () => ({
  createAssistantHttpTransport: vi.fn(),
}));
vi.mock('@happyvertical/smrt-languages/svelte', async () => ({
  LanguageFillPanel: (await import('./AcceptedFeedbackFrame.svelte')).default,
  LanguageSettingsPanel: (await import('./AcceptedFeedbackFrame.svelte')).default,
}));

const assistantKey = 'template_sveltekit.inference_settings_page.the_change_was_refused';
const prebuiltKey = 'template_sveltekit.page.the_setting_could_not_be_saved_refresh_and_try_again';
const modelKey = 'template_sveltekit.cookbook_model_page.model_not_exposed';

function snapshot(locale: 'en' | 'es') {
  return {
    locale,
    messages: {
      ...Object.fromEntries(
        [...template.messages, ...inference.messages]
          .filter((message) => message.locale === locale)
          .map(({ key, template }) => [key, template]),
      ),
      ...(locale === 'es' ? spanish : english),
    },
  };
}
const mounts: ReturnType<typeof mount>[] = [];
async function render(part: string, className?: string) {
  const target = document.createElement('div');
  document.body.append(target);
  const snapshots = { en: snapshot('en'), es: snapshot('es') };
  const store = createI18nContext(snapshots.en);
  mounts.push(mount(Harness, { target, props: { part, store, snapshots, className } }));
  await tick();
  return { target, store };
}
afterEach(async () => {
  for (const instance of mounts.splice(0)) await unmount(instance);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('offers a localized review of app setup through the existing restart route', async () => {
  const { target, store } = await render('prebuilt');
  const restart = () => target.querySelector('a[href="/onboarding?restart=1"]')?.textContent?.trim();
  expect(restart()).toBe('Review app setup again');
  expect(target.textContent).not.toContain('Start over from a template');
  store.snapshot = snapshot('es');
  await tick();
  expect(restart()).toBe('Volver a revisar la configuración de la aplicación');
});

it('keeps one real prebuilt settings toggle failure reactive in EN, ES and EN', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
    new Response('Untranslated transport error {unrelated}', { status: 409 }),
  );
  vi.stubGlobal('fetch', fetch);
  const { target, store } = await render('prebuilt');
  const input = target.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  input.click();
  const alert = () => target.querySelector('[role="alert"]')?.textContent?.trim();
  await vi.waitFor(() => expect(alert()).toBe(snapshot('en').messages[prebuiltKey]));
  // Nothing was saved, so the switch goes back.
  await vi.waitFor(() => expect(input.checked).toBe(false));
  expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/cookbook/prebuilt', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ enabled: true, revision: 'r-1' }),
  });
  for (const locale of ['es', 'en'] as const) {
    store.snapshot = snapshot(locale);
    await tick();
    expect(alert()).toBe(snapshot(locale).messages[prebuiltKey]);
  }
  expect(invalidateAll).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledOnce();
  expect(input.disabled).toBe(false);
  fetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
  input.click();
  await vi.waitFor(() => expect(invalidateAll).toHaveBeenCalledOnce());
  expect(alert()).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('interpolates the literal model identifier in an entire reactive no-screen caption', async () => {
  const className = 'Host{className} <x-tag> $&';
  const { target, store } = await render('model', className);
  const paragraph = () => target.querySelector('main p')?.textContent?.trim();
  expect(paragraph()).toBe(`${className} is not exposed over this app's API, so there are no record screens for it.`);
  store.snapshot = snapshot('es');
  await tick();
  expect(paragraph()).toBe(`Las pantallas de registros no están disponibles para ${className} porque este modelo no se expone en la API de la aplicación.`);
  const edited = snapshot('es');
  edited.messages[modelKey] = 'Identificador literal ({className}).';
  store.snapshot = edited;
  await tick();
  expect(paragraph()).toBe(`Identificador literal (${className}).`);
  expect(target.querySelector('h1')?.textContent).toBe('Host label');
  expect(target.querySelector('x-tag')).toBeNull();
});

it.each([
  ['saveAssistant', 'conflict', 409],
  ['resetAssistant', 'conflict', 409],
  ['saveAssistant', 'invalid', 400],
] as const)('renders one %s result for %s without rewriting a legacy 400', async (action, reason, status) => {
  const outcome = vi.fn(async (_event: unknown, _input: string | { revision: string }) => ({ ok: false, reason }));
  const { actions } = createInferenceSettingsPage({} as never, {
    write: outcome,
    reset: outcome,
  } as never);
  const results: Array<{ status: number; data: Record<string, unknown> }> = [];
  const fetch = vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input, window.location.href);
    expect(url.searchParams.has(`/${action}`)).toBe(true);
    const request = new Request(url, init);
    const result = await actions[action]({ request } as never);
    results.push(result);
    return Response.json({ type: 'failure', status: result.status, data: result.data });
  });
  vi.stubGlobal('fetch', fetch);
  const { target, store } = await render('assistant');
  const form = target.querySelector<HTMLFormElement>('[data-testid="inference-assistant-form"]')!;
  form.querySelector<HTMLButtonElement>(`button[type="${action === 'saveAssistant' ? 'submit' : 'button'}"]`)!.click();
  const alert = () => target.querySelector('[role="alert"]')?.textContent;
  await vi.waitFor(() => expect(alert()).toBe(snapshot('en').messages[assistantKey]));
  for (const locale of ['es', 'en'] as const) {
    store.snapshot = snapshot(locale);
    await tick();
    expect(alert()).toBe(snapshot(status === 409 ? locale : 'en').messages[assistantKey]);
  }
  expect(results).toEqual([{
    status,
    data: {
      error: snapshot('en').messages[assistantKey],
      ...(status === 409 ? { errorPresentation: { key: assistantKey, variables: {} } } : {}),
    },
  }]);
  const submitted = outcome.mock.calls[0]?.[1];
  const submittedRevision = typeof submitted === 'string' ? submitted : submitted?.revision;
  expect(submittedRevision).toBe('original-revision');
  expect(outcome).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledOnce();
});

it('changes the actual starter settings head through its stock brand key', async () => {
  const { store } = await render('starter');
  expect(document.title).toBe('Settings · s-m-r-t app');
  store.snapshot = snapshot('es');
  await tick();
  expect(document.title).toBe('Configuración · Aplicación s-m-r-t');
  const edited = snapshot('es');
  edited.messages['template_sveltekit.brand.application_title'] = 'Host{application} <literal>';
  store.snapshot = edited;
  await tick();
  expect(document.title).toBe('Configuración · Host{application} <literal>');
});

it('keeps localized Languages head and nav labels with unchanged scope URLs', async () => {
  const { target, store } = await render('languages');
  for (const locale of ['en', 'es', 'en'] as const) {
    const current = snapshot(locale);
    store.snapshot = current;
    await tick();
    expect(document.title).toBe(current.messages['app.settings.languages']);
    const nav = target.querySelector('nav')!;
    expect(nav.getAttribute('aria-label')).toBe(current.messages['app.settings.languages']);
    expect([...nav.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      [current.messages['app.settings.allWorkspaces'], '/settings/languages?scope=app'],
      [current.messages['app.settings.thisWorkspace'], '/settings/languages'],
    ]);
  }
});
