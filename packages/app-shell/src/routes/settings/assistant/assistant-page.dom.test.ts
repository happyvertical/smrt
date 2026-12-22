import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { page } from '../../../test/app-state.ts';
import Page from './AssistantPageHarness.svelte';

const navigation = vi.hoisted(() => ({
  goto: vi.fn(async () => {}),
  invalidateAll: vi.fn(async () => {}),
}));
vi.mock('$app/navigation', () => navigation);

let component: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const open = async (path: string, data = {}) => {
  page.url = new URL(`http://localhost${path}`);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            engine: null,
            apiReady: false,
            tools: [],
            chatgpt: { signedIn: false, signingIn: false },
            hosted: false,
          }),
        ),
    ),
  );
  component = mount(Page, { target: document.body, props: { data } });
  await new Promise((resolve) => setTimeout(resolve, 60));
  await tick();
};
const siwc = () => document.querySelector('[data-oai-siwc-button]');
const choices = () =>
  [...document.querySelectorAll('button[data-screen] strong')].map(
    (title) => title.textContent,
  );
const back = () =>
  [...document.querySelectorAll('button')].find((b) =>
    /Back$/.test(b.textContent?.trim() ?? ''),
  );

it('opens on the choices', async () => {
  await open('/settings/assistant');
  expect(choices()).toContain('Sign in with ChatGPT');
  expect(siwc()).toBeNull();
});

it('the assistant’s "#chatgpt" link opens the ChatGPT screen, and Back leaves it for good', async () => {
  await open('/settings/assistant#chatgpt');
  expect(siwc()).toBeTruthy();
  back()?.click();
  await tick();
  expect(choices()).toContain('Sign in with ChatGPT');
  expect(navigation.goto).toHaveBeenLastCalledWith('/settings/assistant', {
    replace: true,
    reset: false,
  });
});

it('a reload returns to the open screen, with the real key form on the API key screen', async () => {
  await open('/settings/assistant?ai=api-key', {
    inference: { defaults: {}, providers: [] },
  });
  expect(document.body.textContent).toContain('goes to that company');
  expect(document.querySelector('.smrt-app-shell-apikey__root')).toBeTruthy();
});
