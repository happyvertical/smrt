import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import ApiKeyForm from '../ApiKeyForm.svelte';

const mocks = vi.hoisted(() => ({
  postSetting: vi.fn(),
  chooseEngine: vi.fn(async () => ({})),
}));
vi.mock('@happyvertical/smrt-inference/svelte', async () => ({
  InferenceDefaultView: (await import('./InferenceDefaultViewStub.svelte'))
    .default,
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
  vi.clearAllMocks();
});
const saveKey = async (onready: () => void) => {
  component = mount(ApiKeyForm, {
    target: document.body,
    props: {
      defaults: {} as never,
      providers: [] as never,
      isReady: async () => true,
      onready,
    },
  });
  await tick();
  document.querySelector('button')?.click();
  await vi.waitFor(() => expect(mocks.postSetting).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 10));
};

it('selects the api engine only after the key saved, then moves on', async () => {
  mocks.postSetting.mockResolvedValue({ ok: true, data: {} });
  const onready = vi.fn();
  await saveKey(onready);
  expect(mocks.chooseEngine).toHaveBeenCalledWith('api');
  expect(onready).toHaveBeenCalled();
});

it('leaves the engine alone when saving the key fails', async () => {
  mocks.postSetting.mockResolvedValue({ ok: false, error: 'No' });
  const onready = vi.fn();
  await saveKey(onready);
  expect(mocks.chooseEngine).not.toHaveBeenCalled();
  expect(onready).not.toHaveBeenCalled();
});

it('does not advance when the engine cannot be switched', async () => {
  mocks.postSetting.mockResolvedValue({ ok: true, data: {} });
  mocks.chooseEngine.mockRejectedValueOnce(new Error('Could not switch'));
  const onready = vi.fn();
  await saveKey(onready);
  expect(onready).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('Could not switch');
});
