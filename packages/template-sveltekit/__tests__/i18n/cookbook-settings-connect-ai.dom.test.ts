import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SettingsPage from './CookbookSettingsHarness.svelte';

// Tricia's cookbook runtime serves this Settings page, not app-shell's own
// `settings/assistant`, so the local model choice must be wired here.
const created = vi.hoisted(() => ({ options: [] as Record<string, unknown>[] }));
const invalidateAll = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('$app/navigation', async (importOriginal) => ({ ...await importOriginal<object>(), invalidateAll }));
const connection = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
beforeEach(() =>
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })),
);
afterEach(() => vi.unstubAllGlobals());
vi.mock('@happyvertical/smrt-svelte/app', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@happyvertical/smrt-svelte/app')>()),
  ShellSettingsPage: (await import('./PassthroughSettings.svelte')).default,
}));
vi.mock('@happyvertical/smrt-svelte/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@happyvertical/smrt-svelte/settings')>()),
  OwnerApprovalsSettings: (await import('./PassthroughSettings.svelte')).default,
}));
vi.mock('@happyvertical/smrt-svelte/connect-ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@happyvertical/smrt-svelte/connect-ai')>();
  return {
    ...actual,
    createConnectAiClient: (options: Record<string, unknown>) => {
      created.options.push(options);
      const client = actual.createConnectAiClient(options as never);
      return {
        ...client,
        state: vi.fn(async () => ({
          engine: null,
          configured: false,
          tools: [],
          chatgpt: { signedIn: false, signingIn: false },
          apiReady: false,
          ...connection.current,
        })),
        stopUsing: vi.fn(async () => {
          connection.current = { apiReady: true };
        }),
        localServers: client.localServers
          ? vi.fn(async () => ({
              servers: [{ id: 'ollama', label: 'Ollama', address: 'localhost:11434', available: true }],
              active: null,
            }))
          : undefined,
        managedLocalModel: client.managedLocalModel
          ? {
              state: vi.fn(async () => managedState.current),
              change: vi.fn(),
            }
          : undefined,
        builtInModel: client.builtInModel
          ? { state: vi.fn(async () => macState.current), use: vi.fn() }
          : undefined,
      };
    },
  };
});
const macState = { current: { state: 'unsupported', selected: false } };

const data = (workbookAvailable: boolean) =>
  ({
    i18n: { locale: 'en', messages: {} },
    languageConfiguration: { enabledLocales: ['en'] },
    hasNativeRecipes: false,
    canImportWorkbook: false,
    approvals: [],
    prebuilt: { enabled: false, revision: null },
    workbookAvailable,
    inference: { defaults: {}, providers: [] },
  }) as never;

const managedState = { current: { availability: null, blockedReason: 'desktop-required', selected: false } as unknown };
const offered = {
  availability: {
    target: { id: 'fixture', label: 'Fixture 4B', kind: 'managed' },
    model: { revision: 'r1', license: { id: 'MIT', notice: 'https://example.test/LICENSE' }, expectedBytes: 3_000_000_000 },
    readiness: { state: 'license-required' },
  },
  offer: 'offer',
  selected: false,
};
const choices = (target: HTMLElement) =>
  [...target.querySelectorAll('#connect-ai button[data-screen] strong')].map((title) => title.textContent);
const press = async (target: HTMLElement, name: RegExp) => {
  [...target.querySelectorAll('#connect-ai button')].find((item) => name.test(item.textContent ?? ''))!
    .dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await tick();
};

async function render(workbookAvailable: boolean) {
  created.options.length = 0;
  const target = document.createElement('div');
  document.body.append(target);
  const page = mount(SettingsPage, { target, props: { data: data(workbookAvailable) } });
  await tick();
  return { target, page };
}

it('lists the choices in Settings with the onboarding gating, each opening its own screen', async () => {
  managedState.current = offered;
  const { target, page } = await render(true);
  try {
    expect(created.options.at(-1)).toMatchObject({
      endpoint: '/api/connect-ai',
      managedLocalModel: true,
      localServers: true,
    });
    await vi.waitFor(() =>
      expect(choices(target)).toEqual(['Sign in with ChatGPT', 'Run a model on this computer', 'I have an API key']),
    );
    await press(target, /^Run a model/);
    await vi.waitFor(() => expect(target.querySelector('#connect-ai')?.textContent).toContain('Fixture 4B'));
    expect(target.querySelector('#connect-ai')?.textContent).toContain('Use Ollama');
    await press(target, /Back$/);
    await press(target, /^I have an API key/);
    await vi.waitFor(() => expect(target.querySelector('#connect-ai')?.textContent).toContain('goes to that company'));
    // The existing key form, in place: no second page to visit first.
    expect(target.querySelector('#connect-ai input, #connect-ai select')).toBeTruthy();
  } finally {
    await unmount(page);
    target.remove();
  }
});

it('a browser without the desktop app and its servers gets no local choice', async () => {
  managedState.current = { availability: null, blockedReason: 'desktop-required', selected: false };
  const { target, page } = await render(false);
  try {
    expect(created.options.at(-1)).toMatchObject({ managedLocalModel: true, localServers: false });
    await vi.waitFor(() => expect(choices(target)).toEqual(['Sign in with ChatGPT', 'I have an API key']));
    expect(target.querySelector('#connect-ai')?.textContent).not.toContain('Ollama');
  } finally {
    await unmount(page);
    target.remove();
  }
});

it("offers the Mac's built-in AI in Settings when it can answer", async () => {
  managedState.current = { availability: null, blockedReason: 'desktop-required', selected: false };
  macState.current = { state: 'ready', selected: false };
  const { target, page } = await render(false);
  try {
    expect(created.options.at(-1)).toMatchObject({ builtInModel: true });
    await vi.waitFor(() =>
      expect(choices(target)).toEqual(['Use the AI built into this Mac', 'Sign in with ChatGPT', 'I have an API key']),
    );
  } finally {
    macState.current = { state: 'unsupported', selected: false };
    await unmount(page);
    target.remove();
  }
});

it('refreshes the assistant pane when an AI is connected or stopped, and only then', async () => {
  managedState.current = { availability: null, blockedReason: 'desktop-required', selected: false };
  connection.current = {};
  invalidateAll.mockClear();
  const { target, page } = await render(false);
  const refocus = async () => {
    window.dispatchEvent(new Event('focus'));
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  try {
    await vi.waitFor(() => expect(choices(target)).toContain('I have an API key'));
    await refocus();
    expect(invalidateAll).not.toHaveBeenCalled();
    connection.current = { engine: 'api', configured: true, apiReady: true, selection: 'a'.repeat(64) };
    await refocus();
    expect(invalidateAll).toHaveBeenCalledTimes(1);
    await refocus();
    expect(invalidateAll).toHaveBeenCalledTimes(1);
    await press(target, /^\s*Change/);
    await vi.waitFor(() => expect(target.textContent).toContain('Stop using this'));
    await press(target, /^\s*Stop using this/);
    await vi.waitFor(() => expect(target.textContent).toContain('The assistant is off.'));
    expect(invalidateAll).toHaveBeenCalledTimes(2);
  } finally {
    connection.current = {};
    await unmount(page);
    target.remove();
  }
});

it.each([
  [{ cookbookApp: { cookbook: { name: 'Corner Shop' } }, productName: 'Tricia' }, 'Settings · Corner Shop'],
  [{ cookbookApp: { cookbook: {} }, productName: 'Tricia' }, 'Settings · Tricia'],
  [{}, 'Settings · My app'],
])('names the app in the page title as the header does', async (extra, title) => {
  const target = document.createElement('div');
  const page = mount(SettingsPage, { target, props: { data: { ...(data(false) as object), ...extra } as never } });
  await tick();
  expect(document.title).toBe(title);
  await unmount(page);
});

it('groups Settings into titled sections, with one page heading', async () => {
  const { target, page } = await render(false);
  try {
    expect([...target.querySelectorAll('h1')].map((title) => title.textContent)).toEqual(['Settings']);
    expect([...target.querySelectorAll('h2')].map((title) => title.textContent)).toEqual([
      'App', 'Artificial intelligence', 'Language', expect.stringMatching(/approv/i),
    ]);
    // Connect AI is named by its section; the anchor holds the whole card.
    expect(target.querySelector('#connect-ai h2')?.id).toBe('settings-ai');
    expect(target.querySelector('#connect-ai a[href="/settings/inference"]')).toBeTruthy();
    expect(target.querySelectorAll('a.smrt-button__primary')).toHaveLength(0);
  } finally {
    await unmount(page);
    target.remove();
  }
});
