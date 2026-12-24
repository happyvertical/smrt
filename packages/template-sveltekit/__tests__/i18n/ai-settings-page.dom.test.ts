import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';

const { postSetting } = vi.hoisted(() => ({
  postSetting: vi.fn(async (): Promise<object> => ({ ok: true })),
}));
vi.mock('@happyvertical/smrt-template-sveltekit/host/sveltekit-client', () => ({ postSetting }));
// The shell page needs the shell's context; its own heading is hidden here.
vi.mock('@happyvertical/smrt-svelte/app', async () => ({
  ShellSettingsPage: (await import('./AcceptedFeedbackFrame.svelte')).default,
}));

import { messageCatalog } from '../../src/i18n/catalog.js';
import Harness from './AiSettingsPageHarness.svelte';

const idle = {
  engine: null,
  configured: false,
  tools: [],
  chatgpt: { signedIn: false, signingIn: false },
  apiReady: false,
};
const openai = { mode: 'byo', provider: 'openai', model: 'gpt-fixture', keySet: true };
const data = (defaults: object) => ({
  tenantId: 't',
  canEdit: true,
  defaults,
  providers: [
    { id: 'ollama', label: 'Ollama', kind: 'provider', local: true },
    { id: 'openai', label: 'OpenAI', kind: 'provider', requiresApiKey: true },
  ],
  tiers: [],
  defaultTier: {},
  aliases: [],
  fusions: [],
  transcripts: null,
  usage: null,
});

let page: ReturnType<typeof mount> | undefined;
let requests: { url: string; method: string }[];
afterEach(async () => {
  if (page) await unmount(page);
  page = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  postSetting.mockClear();
});
async function open(status: object | null, defaults: object, locale = 'en') {
  requests = [];
  const answer = { current: status };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    requests.push({ url, method: init?.method ?? 'GET' });
    return answer.current
      ? Response.json(answer.current)
      : Response.json({}, { status: 503 });
  }));
  const target = document.body.appendChild(document.createElement('div'));
  const messages = Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === locale)
      .map((message) => [message.key, message.template]),
  );
  page = mount(Harness, {
    target,
    props: { store: createI18nContext({ locale, messages }), data: data(defaults) as never },
  });
  await vi.waitFor(() => expect(target.querySelector('input[name="mode"]')).toBeTruthy());
  const now = () => target.querySelector('[data-testid="ai-in-use"]')?.textContent ?? '';
  const selected = () => target.querySelector<HTMLInputElement>('input[name="mode"]:checked')?.value;
  return { target, now, selected, answer };
}

it.each([
  ['no saved method', {}],
  ['a saved key for a service that is not in use', openai],
])('names the local model in use and selects nothing, with %s', async (_name, defaults) => {
  const { target, now, selected } = await open({ ...idle, configured: true, managedModelActive: true }, defaults);
  expect(now()).toContain('A model on this computer');
  expect(now()).toContain('Your data stays here');
  expect(now()).toContain('Ready');
  expect(now()).not.toMatch(/OpenAI|gpt-fixture/);
  expect(selected()).toBeUndefined();
  expect(target.querySelector('[data-testid="ai-unselected"]')).toBeTruthy();
  // Reading the page asks for the status and changes nothing.
  expect(requests).toEqual([{ url: '/api/connect-ai', method: 'GET' }]);
  expect(postSetting).not.toHaveBeenCalled();
});

it('saves nothing while no method is selected, and says so', async () => {
  const { target } = await open({ ...idle, managedModelActive: true }, openai);
  target
    .querySelector('[data-testid="inference-choices-form"]')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  expect(postSetting).not.toHaveBeenCalled();
  expect(target.querySelector('[role="alert"]')?.textContent).toContain('Choose how to connect first');
});

it.each([
  ['the built-in AI', { managedModelActive: true, builtInModelActive: true }, {}, 'built-in AI', undefined],
  ['Ollama', { engine: 'api', apiReady: true, apiLocalProvider: 'ollama' }, { mode: 'local', provider: 'ollama', model: 'qwen3:4b' }, 'Model: qwen3:4b', 'local'],
  ['an online service', { engine: 'api', apiReady: true }, openai, 'OpenAI', 'byo'],
  ['ChatGPT', { engine: 'chatgpt', chatgpt: { signedIn: true, signingIn: false } }, openai, 'ChatGPT', undefined],
  ['no AI', {}, openai, 'No AI is in use', undefined],
  ['a local model that cannot answer', { managedModelActive: false }, openai, 'cannot answer right now', undefined],
  ['a chosen model that has gone', { selection: 'a' }, openai, 'cannot answer right now', undefined],
] as const)('says %s is in use', async (_name, status, defaults, words, method) => {
  const { now, selected } = await open({ ...idle, ...status }, defaults);
  expect(now()).toContain(words);
  expect(selected()).toBe(method);
});

it('guesses nothing when the status cannot be read, and can check again', async () => {
  const { target, now, selected, answer } = await open(null, openai);
  expect(target.querySelector('[role="alert"]')?.textContent).toContain('Could not check which AI is in use');
  expect(now()).not.toContain('OpenAI');
  expect(selected()).toBeUndefined();
  answer.current = { ...idle, managedModelActive: true };
  [...target.querySelectorAll('button')].find((button) => button.textContent?.includes('Check again'))!.click();
  await vi.waitFor(() => expect(now()).toContain('A model on this computer'));
});

it('uses plain words for the form, in both languages', async () => {
  const { target } = await open({ ...idle, engine: 'api', apiReady: true }, openai);
  expect(target.textContent).toContain('Answer quality');
  expect(target.textContent).toContain('Balanced');
  expect(target.textContent).not.toMatch(/default tier|bring your own key|base url|\bgood\b/i);
  await unmount(page!);
  page = undefined;
  target.remove();
  const spanish = await open({ ...idle, managedModelActive: true }, {}, 'es');
  expect(spanish.now()).toContain('En uso ahora');
  expect(spanish.target.textContent).toContain('Calidad de las respuestas');
});
