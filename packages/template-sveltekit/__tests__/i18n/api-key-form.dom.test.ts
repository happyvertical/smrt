import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';

const { postSetting } = vi.hoisted(() => ({
  postSetting: vi.fn(async (_action: string, _payload: unknown): Promise<object> => ({ ok: true })),
}));
vi.mock('@happyvertical/smrt-template-sveltekit/host/sveltekit-client', () => ({ postSetting }));

import ApiKeyForm from '../../cookbook-template/src/lib/components/ApiKeyForm.svelte';

const providers = [
  { id: 'anthropic', label: 'Anthropic', kind: 'provider', requiresApiKey: true },
  { id: 'openrouter', label: 'OpenRouter', kind: 'preset', requiresApiKey: true },
  { id: 'other', label: 'Other (OpenAI-compatible)', kind: 'provider', requiresApiKey: true, needsBaseUrl: true },
];
function render(defaults = {}, client: object = { state: async () => ({ apiReady: false }) }) {
  const onready = vi.fn();
  const target = document.createElement('div');
  document.body.append(target);
  const form = mount(ApiKeyForm, {
    target,
    props: {
      inference: { defaults, providers },
      client,
      onready,
    } as never,
  });
  const set = (name: string, value: string) => {
    const field = target.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
    field.value = value;
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  };
  const submit = () => target.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  return { target, form, set, submit, onready };
}
afterEach(() => postSetting.mockReset().mockResolvedValue({ ok: true }));

it('asks in plain words', async () => {
  const { target, form, set } = render();
  set('provider', 'anthropic');
  await tick();
  expect(target.textContent).toContain('Whose key is it?');
  expect(target.textContent).toContain('sends it only to this service');
  expect(target.textContent).not.toMatch(/provider|endpoint/i);
  await unmount(form);
  target.remove();
});

it('saves Other as an OpenAI-compatible address, and only with one', async () => {
  const { target, form, set, submit } = render();
  set('provider', 'other');
  await tick();
  set('apiKey', 'fixture-key');
  await tick();
  submit();
  await vi.waitFor(() => expect(target.querySelector('[role="alert"]')?.textContent).toContain('address of your service'));
  expect(postSetting).not.toHaveBeenCalled();
  // The refusal opened More options, with the cursor in the address.
  expect(document.activeElement).toBe(target.querySelector('[name="baseUrl"]'));
  set('baseUrl', 'https://ai.example.test/v1');
  set('apiKey', 'fixture-key');
  await tick();
  submit();
  await vi.waitFor(() => expect(postSetting).toHaveBeenCalledTimes(1));
  for (const [, payload] of postSetting.mock.calls)
    expect(payload).toMatchObject({ key: 'fixture-key', provider: 'openai', baseUrl: 'https://ai.example.test/v1' });
  await unmount(form);
  target.remove();
});

it('never sends a new service’s key to the address saved for another', async () => {
  const { target, form, set, submit } = render({ provider: 'other', baseUrl: 'https://ai.example.test/v1' });
  set('provider', 'anthropic');
  await tick();
  set('apiKey', 'fixture-key');
  await tick();
  submit();
  await vi.waitFor(() => expect(postSetting).toHaveBeenCalledTimes(1));
  expect(JSON.stringify(postSetting.mock.calls)).not.toContain('ai.example.test');
  await unmount(form);
  target.remove();
});

/**
 * A host that already has a working AI. It answers the separate settings writes
 * as the settings page does, so a form that uses them is caught doing so.
 */
function workingHost(before: { engine: string; defaults: object }, refusal: string | 'offline' | null) {
  const host = { ...before, key: 'older-key' as string | null };
  const change = (payload: { key?: string }) => {
    host.key = payload.key ?? host.key;
    return { ok: true };
  };
  postSetting.mockImplementation(async (action, payload) => {
    if (action === 'saveDefaults') {
      host.defaults = payload as object;
      return { ok: true };
    }
    if (refusal === 'offline') throw new TypeError('Failed to fetch');
    if (refusal) return { ok: false, error: 'Refused', errorPresentation: { key: refusal, variables: {} } };
    if (action === 'connectKey') {
      host.defaults = payload as object;
      host.engine = 'api';
    }
    return change(payload as { key?: string });
  });
  const client = {
    state: async () => ({ engine: host.engine, configured: true, apiReady: true, chatgpt: {}, tools: [] }),
    choose: vi.fn(async (engine: string) => { host.engine = engine; }),
  };
  return { host, client };
}
const OPENAI = { mode: 'byo', provider: 'openai', keySet: true };
const OLLAMA = { mode: 'local', provider: 'ollama', model: 'qwen3:4b' };
async function add(view: ReturnType<typeof render>, service: string, more: Record<string, string> = {}) {
  view.set('provider', service);
  await tick();
  if (Object.keys(more).length) {
    view.target.querySelector<HTMLButtonElement>('[aria-expanded]')!.click();
    await tick();
    for (const [name, value] of Object.entries(more)) view.set(name, value);
  }
  view.set('apiKey', 'new-key');
  await tick();
  view.submit();
}

it.each([
  ['an older key, OpenRouter without a model', 'chatgpt', OPENAI, 'openrouter', {}, 'ui.connect_ai.key_model_needed', /needs a model/, 'model'],
  ['an older key, Other over plain http', 'chatgpt', OPENAI, 'other', { baseUrl: 'http://192.168.1.20:8000/v1' }, 'ui.connect_ai.key_address_insecure', /must start with https/, 'baseUrl'],
  ['Ollama in use', 'local', OLLAMA, 'openrouter', {}, 'ui.connect_ai.key_model_needed', /needs a model/, 'model'],
  ['no answer from the app', 'local', OLLAMA, 'anthropic', {}, 'offline', /did not answer/, 'apiKey'],
] as const)('changes nothing and says why when a new key is refused: %s', async (_name, engine, defaults, service, more, refusal, message, field) => {
  const { host, client } = workingHost({ engine, defaults }, refusal);
  const view = render(defaults, client);
  await add(view, service, more);
  await vi.waitFor(() => expect(view.target.querySelector('[role="alert"]')).not.toBeNull());
  expect(view.target.querySelectorAll('[role="alert"]')).toHaveLength(1);
  expect(client.choose).not.toHaveBeenCalled();
  expect(view.onready).not.toHaveBeenCalled();
  expect(host).toEqual({ engine, defaults, key: 'older-key' });
  expect(view.target.querySelector('[role="alert"]')?.textContent).toMatch(message);
  expect(document.activeElement).toBe(view.target.querySelector(`[name="${field}"]`));
  await unmount(view.form);
  view.target.remove();
});

it('saves the service with its key in one request, then moves on', async () => {
  const { host, client } = workingHost({ engine: 'chatgpt', defaults: OPENAI }, null);
  const view = render(OPENAI, client);
  await add(view, 'anthropic');
  await vi.waitFor(() => expect(view.onready).toHaveBeenCalledOnce());
  expect(postSetting.mock.calls.map(([action]) => action)).toEqual(['connectKey']);
  expect(host).toMatchObject({ engine: 'api', key: 'new-key', defaults: { provider: 'anthropic' } });
  expect(view.target.querySelector('[role="alert"]')).toBeNull();
  await unmount(view.form);
  view.target.remove();
});

it('offers the models of the service when it needs one, and saves the chosen one with the key', async () => {
  const { host, client } = workingHost({ engine: 'chatgpt', defaults: OPENAI }, null);
  const save = postSetting.getMockImplementation()!;
  postSetting.mockImplementation(async (action, payload) => {
    if (action === 'listModels')
      return { ok: true, data: { models: [{ id: 'model-b', label: 'Model B' }, { id: 'model-a', label: 'model-a' }] } };
    if (action === 'connectKey' && !(payload as { model?: string }).model)
      return { ok: false, error: 'Enter a model.', errorPresentation: { key: 'ui.connect_ai.key_model_needed', variables: {} } };
    return save(action, payload);
  });
  const view = render(OPENAI, client);
  await add(view, 'anthropic');
  const picker = await vi.waitFor(() => {
    const field = view.target.querySelector<HTMLSelectElement>('[name="keyModel"]');
    expect(field).not.toBeNull();
    return field!;
  });
  // Nothing was saved, nothing is preselected and no error is shown.
  expect(host).toMatchObject({ engine: 'chatgpt', key: 'older-key', defaults: OPENAI });
  expect(picker.value).toBe('');
  expect(view.target.querySelector('[role="alert"]')).toBeNull();
  expect(document.activeElement).toBe(picker);
  expect(postSetting.mock.calls.at(-1)?.slice(0, 2)).toMatchObject(['listModels', { provider: 'anthropic', key: 'new-key' }]);
  view.set('keyModel', 'model-b');
  await tick();
  picker.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(view.onready).toHaveBeenCalledOnce());
  expect(host).toMatchObject({ engine: 'api', key: 'new-key', defaults: { provider: 'anthropic', model: 'model-b' } });
  await unmount(view.form);
  view.target.remove();
});
