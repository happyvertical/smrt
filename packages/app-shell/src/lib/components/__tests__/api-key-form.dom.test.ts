import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import ApiKeyForm from '../ApiKeyForm.svelte';

const mocks = vi.hoisted(() => ({
  postSetting: vi.fn(),
  chooseEngine: vi.fn(),
}));
vi.mock('#lib/ui/settings-client.js', () => ({
  createLocalizedSettingsClient: () => ({ postSetting: mocks.postSetting }),
}));
vi.mock('#lib/ui/onboarding-client.js', () => ({
  createLocalizedOnboardingClient: () => ({
    chooseEngine: mocks.chooseEngine,
  }),
}));

let component: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  document.body.innerHTML = '';
  vi.resetAllMocks();
});

type Payload = Record<string, string>;
const OPENAI: Payload = { mode: 'byo', provider: 'openai' };
/**
 * A shell that already answers through an older key or ChatGPT. It takes the
 * separate settings writes as the settings page does, so a form that uses them
 * is caught doing so.
 */
function shell(
  before: { engine: string; defaults: Payload },
  refusal: { error: string; errorKey?: string } | null,
) {
  const state = { ...before, key: 'older-key' };
  mocks.chooseEngine.mockImplementation(async (engine: string) => {
    state.engine = engine;
  });
  mocks.postSetting.mockImplementation(
    async (action: string, payload: Payload) => {
      if (action === 'saveDefaults') {
        state.defaults = payload;
        return { ok: true };
      }
      if (refusal) return { ok: false, ...refusal };
      if (action === 'connectKey') {
        state.defaults = payload;
        state.engine = 'api';
      }
      state.key = payload.key ?? state.key;
      return { ok: true };
    },
  );
  return state;
}
async function add(
  defaults: Payload,
  service: string,
  baseUrl = '',
  ready = true,
) {
  const onready = vi.fn();
  component = mount(ApiKeyForm, {
    target: document.body,
    props: {
      defaults: { ...defaults, keySet: true } as never,
      providers: [
        { id: 'openai', label: 'OpenAI', kind: 'provider' },
        { id: 'anthropic', label: 'Anthropic', kind: 'provider' },
        { id: 'openrouter', label: 'OpenRouter', kind: 'preset' },
      ] as never,
      isReady: async () => ready,
      onready,
    },
  });
  const set = async (name: string, value: string) => {
    const field = document.querySelector<HTMLInputElement>(
      `[name="${name}"]`,
    ) as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(
      new Event(field.tagName === 'SELECT' ? 'change' : 'input', {
        bubbles: true,
      }),
    );
    await tick();
  };
  await tick();
  await set('provider', service);
  if (baseUrl) {
    document.querySelector<HTMLElement>('[aria-expanded]')?.click();
    await tick();
    await set('baseUrl', baseUrl);
  }
  await set('apiKey', 'new-key');
  document
    .querySelector('form')
    ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(mocks.postSetting).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 20));
  return onready;
}
const alerts = () =>
  [...document.querySelectorAll('[role="alert"]')]
    .filter((alert) => !(alert as HTMLElement).hidden)
    .map((alert) => alert.textContent);

it.each([
  [
    'an older key, OpenRouter without a model',
    'api',
    'openrouter',
    '',
    { error: 'No', errorKey: 'ui.connect_ai.key_model_needed' },
    'needs a model',
  ],
  [
    'an older key, an address without https',
    'api',
    'openai',
    'http://192.168.1.20:8000/v1',
    { error: 'No', errorKey: 'ui.connect_ai.key_address_insecure' },
    'must start with https',
  ],
  [
    'ChatGPT in use',
    'chatgpt',
    'openrouter',
    '',
    { error: 'No', errorKey: 'ui.connect_ai.key_model_needed' },
    'needs a model',
  ],
  [
    'no answer from the app',
    'chatgpt',
    'anthropic',
    '',
    { error: 'The app could not be reached' },
    'could not be reached',
  ],
])('changes nothing and says why when a new key is refused: %s', async (_name, engine, service, baseUrl, refusal, message) => {
  const state = shell({ engine, defaults: OPENAI }, refusal);
  const onready = await add(OPENAI, service, baseUrl);
  expect(onready).not.toHaveBeenCalled();
  expect(state).toEqual({ engine, defaults: OPENAI, key: 'older-key' });
  expect(alerts()).toEqual([expect.stringContaining(message)]);
});

it('saves the service with its key in one request, then moves on', async () => {
  const state = shell({ engine: 'chatgpt', defaults: OPENAI }, null);
  const onready = await add(OPENAI, 'anthropic');
  expect(mocks.postSetting).toHaveBeenCalledOnce();
  expect(state).toMatchObject({
    engine: 'api',
    key: 'new-key',
    defaults: { provider: 'anthropic' },
  });
  expect(onready).toHaveBeenCalledOnce();
  expect(alerts()).toEqual([]);
});

it('never sends a new service’s key to the address saved for another', async () => {
  shell({ engine: 'api', defaults: OPENAI }, null);
  await add({ ...OPENAI, baseUrl: 'https://ai.example.test/v1' }, 'anthropic');
  expect(JSON.stringify(mocks.postSetting.mock.calls)).not.toContain(
    'ai.example.test',
  );
});

it('stays open and says so when the saved key cannot answer yet', async () => {
  shell({ engine: 'chatgpt', defaults: OPENAI }, null);
  const onready = await add(OPENAI, 'anthropic', '', false);
  expect(onready).not.toHaveBeenCalled();
  expect(alerts()).toEqual([expect.stringContaining('not ready')]);
});
