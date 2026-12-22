import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';

const { postSetting } = vi.hoisted(() => ({
  postSetting: vi.fn(async (_action: string, _payload: unknown) => ({ ok: true })),
}));
vi.mock('@happyvertical/smrt-template-sveltekit/host/sveltekit-client', () => ({ postSetting }));

import ApiKeyForm from '../../cookbook-template/src/lib/components/ApiKeyForm.svelte';

const providers = [
  { id: 'anthropic', label: 'Anthropic', kind: 'provider', requiresApiKey: true },
  { id: 'other', label: 'Other (OpenAI-compatible)', kind: 'provider', requiresApiKey: true, needsBaseUrl: true },
];
function render(defaults = {}) {
  const target = document.createElement('div');
  document.body.append(target);
  const form = mount(ApiKeyForm, {
    target,
    props: {
      inference: { defaults, providers },
      client: { state: async () => ({ apiReady: false }) },
      onready: vi.fn(),
    } as never,
  });
  const set = (name: string, value: string) => {
    const field = target.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
    field.value = value;
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  };
  const submit = () => target.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  return { target, form, set, submit };
}
afterEach(() => postSetting.mockClear());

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
  target.querySelector<HTMLButtonElement>('[aria-expanded]')!.click();
  await tick();
  set('baseUrl', 'https://ai.example.test/v1');
  set('apiKey', 'fixture-key');
  await tick();
  submit();
  await vi.waitFor(() => expect(postSetting).toHaveBeenCalledTimes(2));
  for (const [, payload] of postSetting.mock.calls)
    expect(payload).toMatchObject({ provider: 'openai', baseUrl: 'https://ai.example.test/v1' });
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
  await vi.waitFor(() => expect(postSetting).toHaveBeenCalledTimes(2));
  expect(JSON.stringify(postSetting.mock.calls)).not.toContain('ai.example.test');
  await unmount(form);
  target.remove();
});
