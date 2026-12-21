import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SettingsPage from './CookbookSettingsHarness.svelte';

// Tricia's cookbook runtime serves this Settings page, not app-shell's own
// `settings/assistant`, so the local model choice must be wired here.
const created = vi.hoisted(() => ({ options: [] as Record<string, unknown>[] }));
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
        })),
        localServers: client.localServers
          ? vi.fn(async () => ({
              servers: [{ id: 'ollama', label: 'Ollama', address: 'localhost:11434', available: true }],
              active: null,
            }))
          : undefined,
        managedLocalModel: client.managedLocalModel
          ? {
              state: vi.fn(async () => ({ availability: null, blockedReason: 'desktop-required', selected: false })),
              change: vi.fn(),
            }
          : undefined,
      };
    },
  };
});

const data = (workbookAvailable: boolean) =>
  ({
    i18n: { locale: 'en', messages: {} },
    languageConfiguration: { enabledLocales: ['en'] },
    hasNativeRecipes: false,
    canImportWorkbook: false,
    approvals: [],
    prebuilt: { enabled: false, revision: null },
    workbookAvailable,
  }) as never;

async function render(workbookAvailable: boolean) {
  created.options.length = 0;
  const target = document.createElement('div');
  document.body.append(target);
  const page = mount(SettingsPage, { target, props: { data: data(workbookAvailable) } });
  await tick();
  return { target, page };
}

it('offers the managed local model and detected local servers in Settings with the onboarding gating', async () => {
  const { target, page } = await render(true);
  try {
    expect(created.options.at(-1)).toMatchObject({
      endpoint: '/api/connect-ai',
      managedLocalModel: true,
      localServers: true,
    });
    await vi.waitFor(() =>
      expect(target.querySelector('#connect-ai')?.textContent).toContain('Download a local model'),
    );
    expect(target.querySelector('#connect-ai')?.textContent).toContain('Ollama');
  } finally {
    await unmount(page);
    target.remove();
  }
});

it('lists local servers only where the host can (no workbook service), but keeps the managed card', async () => {
  const { target, page } = await render(false);
  try {
    expect(created.options.at(-1)).toMatchObject({ managedLocalModel: true, localServers: false });
    await vi.waitFor(() =>
      expect(target.querySelector('#connect-ai')?.textContent).toContain('Download a local model'),
    );
    expect(target.querySelector('#connect-ai')?.textContent).not.toContain('Ollama');
  } finally {
    await unmount(page);
    target.remove();
  }
});
