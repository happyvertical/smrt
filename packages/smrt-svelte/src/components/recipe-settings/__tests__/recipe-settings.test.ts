// @vitest-environment jsdom
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  INFERENCE_SETTINGS_OPERATIONS,
  InferenceProviderSettings,
  LANGUAGE_SWITCH_OPERATIONS,
  LanguageSwitchSettings,
} from '../index.js';

type Tool = {
  name: string;
  execute(args: Record<string, unknown>): Promise<string>;
};
const registry = new Map<string, Tool>();

beforeEach(() => {
  registry.clear();
  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: {
      registerTool: async (tool: Tool, options?: { signal?: AbortSignal }) => {
        expect(registry.has(tool.name)).toBe(false);
        registry.set(tool.name, tool);
        options?.signal?.addEventListener('abort', () =>
          registry.delete(tool.name),
        );
      },
    },
  });
});
afterEach(() => {
  Reflect.deleteProperty(document, 'modelContext');
});

const language = {
  locale: 'en',
  source: 'tenant',
  userLocale: null,
  preferences: { defaultLocale: 'en', enabledLocales: ['en', 'es'] },
  preferencesSource: 'tenant',
  availableLocales: ['en', 'es'],
};
const stored = {
  provider: 'openai',
  model: 'gpt-x',
  baseUrl: null,
  hasApiKey: true,
  usable: true,
  managed: false,
  off: false,
};
const inference = {
  providers: [{ id: 'openai', label: 'OpenAI', requiresApiKey: true }],
  mine: stored,
  tenant: null,
  effective: 'mine',
};
const SECRET = 'zz-SENTINEL-key';

describe('recipe settings panels', () => {
  it('draws nothing and registers nothing without a host', async () => {
    const view = render(LanguageSwitchSettings, {});
    expect(view.container.textContent?.trim()).toBe('');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(registry.size).toBe(0);
  });

  it('calls only language operations, each also a WebMCP tool', async () => {
    const call = vi.fn(async () => language);
    const view = render(LanguageSwitchSettings, {
      host: { call, can: () => true },
    });
    await screen.findByText('Your language');
    await vi.waitFor(() =>
      expect([...registry.keys()].sort()).toEqual(
        LANGUAGE_SWITCH_OPERATIONS.map((entry) => entry.tool).sort(),
      ),
    );
    await userEvent.selectOptions(screen.getByLabelText('Language'), 'es');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Use the application default' }),
    );
    expect(
      (call.mock.calls as unknown as unknown[][]).map((args) => args[0]),
    ).toEqual(['get', 'setMine', 'setTenant', 'resetTenant']);
    expect(call).toHaveBeenNthCalledWith(2, 'setMine', { locale: 'es' });
    view.unmount();
    await vi.waitFor(() => expect(registry.size).toBe(0));
  });

  it('makes no calls and offers no tools when the host omits permission grants', async () => {
    const call = vi.fn(async () => language);
    const languagePanel = render(LanguageSwitchSettings, { host: { call } });
    const inferencePanel = render(InferenceProviderSettings, {
      host: { call },
    });
    await tick();
    expect(call).not.toHaveBeenCalled();
    expect(registry.size).toBe(0);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    languagePanel.unmount();
    inferencePanel.unmount();
  });

  it('loads for a reader and hides organisation writes from a language member', async () => {
    const call = vi.fn(async () => language);
    const panel = render(LanguageSwitchSettings, {
      host: { call, can: (name) => name === 'get' },
    });
    await screen.findByText('Your language');
    expect(screen.queryByText('Organisation')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    await vi.waitFor(() =>
      expect([...registry.keys()]).toEqual(['language_settings_get']),
    );
    expect(call).toHaveBeenCalledExactlyOnceWith('get', undefined);
    panel.unmount();
  });

  it('sends a typed key once, shows it nowhere and hides it from the confirmation', async () => {
    const call = vi.fn(async (name: string) =>
      name.startsWith('test')
        ? { reachable: true, status: 200, durationMs: 1, detail: 'ok' }
        : inference,
    );
    const view = render(InferenceProviderSettings, {
      host: { call, can: (name: string) => !name.endsWith('Tenant') },
    });
    await screen.findByText('Your AI provider');
    expect(screen.queryByText('Organisation')).toBeNull();
    const key = screen.getByLabelText(/API key/) as HTMLInputElement;
    expect(key.type).toBe('password');
    expect(key.value).toBe('');
    // A key is stored for this provider, so none has to be typed again.
    expect(key.required).toBe(false);
    expect(screen.getByText(/leave empty to keep the stored one/)).toBeTruthy();
    await userEvent.type(key, SECRET);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(call).toHaveBeenLastCalledWith('setMine', {
      provider: 'openai',
      model: 'gpt-x',
      apiKey: SECRET,
    });
    expect(key.value).toBe('');
    await userEvent.click(
      screen.getByRole('button', { name: 'Test connection' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(call.mock.calls.map((args) => args[0])).toEqual([
      'get',
      'setMine',
      'testMine',
      'removeMine',
    ]);

    await vi.waitFor(() =>
      expect([...registry.keys()].sort()).toEqual(
        INFERENCE_SETTINGS_OPERATIONS.filter(
          (operation) => !operation.name.endsWith('Tenant'),
        )
          .map((entry) => entry.tool)
          .sort(),
      ),
    );
    const write = registry
      .get('inference_settings_set_mine')
      ?.execute({ provider: 'openai', model: 'm', apiKey: SECRET });
    const denied = expect(write).rejects.toMatchObject({ code: 'forbidden' });
    await screen.findByText('Do not allow');
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(document.body.textContent).toContain('[redacted]');
    await userEvent.click(screen.getByRole('button', { name: 'Do not allow' }));
    await denied;
    expect(call).toHaveBeenCalledTimes(4);
    view.unmount();
  });

  it('offers to keep a key only where one is stored', async () => {
    const call = vi.fn(async () => ({
      ...inference,
      mine: null,
      tenant: null,
      effective: 'application',
    }));
    const view = render(InferenceProviderSettings, {
      host: { call, can: (name: string) => !name.endsWith('Tenant') },
    });
    const key = (await screen.findByLabelText('API key')) as HTMLInputElement;
    expect(key.required).toBe(true);
    expect(screen.queryByText(/keep the stored one/)).toBeNull();
    view.unmount();
  });
});
