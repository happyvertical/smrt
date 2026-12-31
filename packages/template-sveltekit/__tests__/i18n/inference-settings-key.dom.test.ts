import { mount, tick, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';

const { postSetting } = vi.hoisted(() => ({
  postSetting: vi.fn(
    async (_action: string, _payload: unknown): Promise<object> => ({
      ok: true,
    }),
  ),
}));
vi.mock('../../template/src/lib/settings-client.js', () => ({
  postSetting,
}));
vi.mock('@happyvertical/smrt-svelte/app', async () => ({
  ShellSettingsPage: (await import('./AcceptedFeedbackFrame.svelte')).default,
}));

import InferenceSettingsPage from '../../template/src/lib/components/InferenceSettingsPage.svelte';

const refused = (key: string) => ({
  ok: false,
  error: key,
  errorPresentation: { key: `ui.connect_ai.${key}`, variables: {} },
});

it('keeps a refused service on screen and saves it with its key', async () => {
  const target = document.body.appendChild(document.createElement('div'));
  const page = mount(InferenceSettingsPage, {
    target,
    props: {
      data: {
        tenantId: 't',
        canEdit: true,
        defaults: {
          mode: 'local',
          provider: 'ollama',
          baseUrl: 'http://127.0.0.1:11434',
          model: 'qwen3:4b',
          keySet: false,
        },
        providers: [
          { id: 'ollama', label: 'Ollama', kind: 'provider', local: true },
          { id: 'openai', label: 'OpenAI', kind: 'provider' },
        ],
        tiers: [],
        defaultTier: {},
        aliases: [],
        fusions: [],
        transcripts: null,
        usage: null,
      },
    } as never,
  });
  await tick();
  const field = (name: string) =>
    target.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
  const set = async (name: string, value: string) => {
    field(name).value = value;
    field(name).dispatchEvent(
      new Event(field(name).tagName === 'SELECT' ? 'change' : 'input', {
        bubbles: true,
      }),
    );
    await tick();
  };
  const submit = async (inside: string) => {
    field(inside)
      .closest('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(postSetting).toHaveBeenCalled());
    await tick();
    const sent = postSetting.mock.calls.at(-1);
    postSetting.mockClear();
    return sent;
  };
  target.querySelector<HTMLInputElement>('input[value="byo"]')!.click();
  await tick();
  await set('provider', 'openai');
  await set('model', 'gpt-fixture');
  const service = { mode: 'byo', provider: 'openai', model: 'gpt-fixture' };
  postSetting.mockResolvedValueOnce(refused('key_needed'));
  const [action, choices] = (await submit('model'))!;
  expect(action).toBe('saveDefaults');
  // The local AI's address is not this service's.
  expect(JSON.parse(JSON.stringify(choices))).toEqual({
    ...service,
    defaultTier: 'good',
  });
  // A refused key is not shown as saved, and the service still waits for one.
  for (const outcome of [refused('key_not_saved'), { ok: true }]) {
    await set('apiKey', 'fixture-key');
    postSetting.mockResolvedValueOnce(outcome);
    const [name, change] = (await submit('apiKey'))!;
    expect(name).toBe('saveKey');
    expect(JSON.parse(JSON.stringify(change))).toEqual({
      ...service,
      defaultTier: 'good',
      key: 'fixture-key',
    });
  }
  // Saved: a later key stands alone again.
  await set('apiKey', 'later-key');
  expect((await submit('apiKey'))![1]).not.toHaveProperty('mode');
  await unmount(page);
  target.remove();
});
