// @vitest-environment jsdom
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spanishMessages } from '../../../i18n/catalog.es.js';
import {
  INFERENCE_SETTINGS_OPERATIONS,
  InferenceProviderSettings,
  LANGUAGE_SWITCH_OPERATIONS,
  LanguageSwitchSettings,
} from '../index.js';
import LocalizedInferenceSettings from './localized-inference-settings.svelte';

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
    const view = render(LanguageSwitchSettings, { host: { call } });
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
    expect(screen.getByText('Organisation')).toBeTruthy();
    expect(screen.getByText('No provider is saved here.')).toBeTruthy();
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
      expect(registry.size).toBe(INFERENCE_SETTINGS_OPERATIONS.length),
    );
    const write = registry
      .get('inference_settings_set_tenant')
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

  it('shows both actual stored layers to a read-only caller without controls', async () => {
    const call = vi.fn(async () => ({
      ...inference,
      tenant: {
        ...stored,
        provider: 'openai-compatible',
        baseUrl: 'https://old.example.test/v1',
        model: 'custom-model',
        hasApiKey: false,
        usable: false,
        managed: true,
        off: true,
      },
    }));
    render(InferenceProviderSettings, {
      host: { call, can: (name) => name === 'get' },
    });
    await screen.findByText('Your AI provider');
    expect(screen.getByText('Organisation')).toBeTruthy();
    expect(screen.getByText('OpenAI')).toBeTruthy();
    expect(screen.getByText('gpt-x')).toBeTruthy();
    expect(screen.getByText('openai-compatible')).toBeTruthy();
    expect(screen.getByText('https://old.example.test/v1')).toBeTruthy();
    expect(screen.getByText('custom-model')).toBeTruthy();
    expect(screen.getAllByText('Read-only settings.')).toHaveLength(2);
    expect(screen.getByText('A key is stored.')).toBeTruthy();
    expect(screen.getByText(/Managed by the platform/)).toBeTruthy();
    expect(
      screen.getByText(/This server address is no longer allowed/),
    ).toBeTruthy();
    expect(screen.getByText(/AI is switched off here/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByLabelText(/API key/)).toBeNull();
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('drops the previous principal’s read-only settings when the new get is denied', async () => {
    const call = vi.fn(async () => inference);
    const view = render(InferenceProviderSettings, {
      host: { call, can: (name) => name === 'get' },
    });
    await screen.findByText('gpt-x');
    const denied = vi.fn(async () => {
      throw Object.assign(new Error('denied'), { code: 'forbidden' });
    });
    await view.rerender({
      host: { call: denied, can: (name) => name === 'get' },
    });
    await screen.findByText('You do not have permission to do this.');
    expect(screen.queryByText('gpt-x')).toBeNull();
    expect(screen.queryByText('Your AI provider')).toBeNull();
    expect(denied).toHaveBeenCalledTimes(1);
  });

  it('discards an old host’s unfinished read after a principal change', async () => {
    let finish: (result: typeof inference) => void = () => {};
    const oldRead = new Promise<typeof inference>((resolve) => {
      finish = resolve;
    });
    const previous = vi.fn(() => oldRead);
    const view = render(InferenceProviderSettings, {
      host: { call: previous, can: (name) => name === 'get' },
    });
    await vi.waitFor(() => expect(previous).toHaveBeenCalledTimes(1));
    const next = vi.fn(async () => ({
      ...inference,
      mine: { ...stored, model: 'next-principal-model' },
    }));
    await view.rerender({
      host: { call: next, can: (name) => name === 'get' },
    });
    await screen.findByText('next-principal-model');
    // The successor read completed while the old request was still pending.
    finish(inference);
    await oldRead;
    await tick();
    expect(screen.getByText('next-principal-model')).toBeTruthy();
    expect(screen.queryByText('gpt-x')).toBeNull();
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('localizes read-only captions while keeping stored model values literal', async () => {
    const call = vi.fn(async () => inference);
    render(LocalizedInferenceSettings, {
      host: { call, can: (name) => name === 'get' },
      snapshot: { locale: 'es', messages: spanishMessages },
    });
    await screen.findByText('Su proveedor de IA');
    expect(screen.getByText('Organización')).toBeTruthy();
    expect(screen.getAllByText('Ajustes de solo lectura.')).toHaveLength(2);
    expect(
      screen.getByText('No hay ningún proveedor guardado aquí.'),
    ).toBeTruthy();
    expect(screen.getByText('gpt-x')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(call).toHaveBeenCalledTimes(1);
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
