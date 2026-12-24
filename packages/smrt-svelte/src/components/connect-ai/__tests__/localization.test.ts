import { I18nStore } from '@happyvertical/smrt-ui/i18n';
import { describe, expect, it } from 'vitest';
import { messageCatalog } from '../../../i18n/catalog.js';
import { chatgptAction, chatgptDescription, toolAction } from '../client.js';
import type { ConnectAiState } from '../types.js';

const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  ),
});

describe('compact presentation translation', () => {
  it('resolves every authored action and description through the active request store', () => {
    const store = new I18nStore();
    const info: ConnectAiState = {
      engine: null,
      configured: false,
      apiReady: false,
      chatgpt: { signedIn: false, signingIn: false },
      tools: [],
    };
    const tool: ConnectAiState['tools'][number] = {
      tool: 'codex',
      label: '<Custom>',
      installed: false,
      signedIn: false,
      login: 'idle',
      installUrl: 'https://example.com',
    };
    expect(chatgptAction(info).label).toBe('Sign in with ChatGPT');
    store.snapshot = snapshot('es');
    expect(chatgptAction(info, store.t).label).toBe(
      'Iniciar sesión con ChatGPT',
    );
    expect(chatgptDescription(info, store.t)).toContain('código abierto');
    expect(toolAction(tool, info, store.t).label).toBe('Cómo instalar');
    tool.installed = true;
    expect(toolAction(tool, info, store.t).label).toBe(
      'Iniciar sesión con <Custom>',
    );
    tool.signedIn = null;
    expect(toolAction(tool, info, store.t).label).toBe('Comprobar de nuevo');
    tool.signedIn = true;
    tool.ready = true;
    expect(toolAction(tool, info, store.t).label).toBe('Usar <Custom>');
    info.engine = 'codex';
    expect(toolAction(tool, info, store.t).label).toBe('En uso');
    info.chatgpt.signingIn = true;
    expect(chatgptDescription(info, store.t)).toContain('navegador');
    expect(chatgptAction(info, store.t).label).toContain('Esperando');
    info.chatgpt.signedIn = true;
    info.chatgpt.account = { label: '<Account>' } as NonNullable<
      ConnectAiState['chatgpt']['account']
    >;
    expect(chatgptDescription(info, store.t)).toContain('<Account>');
    store.snapshot = snapshot('en');
    expect(chatgptDescription(info, store.t)).toBe('Signed in as <Account>.');
    info.chatgpt.signedIn = false;
    info.chatgpt.signingIn = false;
    info.chatgpt.error = { message: 'User-supplied <error>' } as NonNullable<
      ConnectAiState['chatgpt']['error']
    >;
    store.snapshot = snapshot('es');
    expect(chatgptDescription(info, store.t)).toBe('User-supplied <error>');
  });
});

import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach } from 'vitest';
import type { ConnectAiClient } from '../types.js';
import Harness from './locale-harness.svelte';

afterEach(cleanup);
it('updates mounted compact helper text and completed action status after a locale switch', async () => {
  const info: ConnectAiState = {
    engine: null,
    configured: false,
    apiReady: false,
    chatgpt: { signedIn: true, signingIn: false },
    tools: [],
  };
  const client = {
    state: async () => info,
    choose: async () => {
      info.engine = 'chatgpt';
    },
    connect: async () => {},
    startChatGPT: async () => {},
    cancelChatGPT: async () => {},
    signOutChatGPT: async () => {},
  } as ConnectAiClient;
  render(Harness, { client });
  await fireEvent.click(
    await screen.findByRole('button', { name: /Sign in with ChatGPT/ }),
  );
  await fireEvent.click(
    await screen.findByRole('button', { name: 'Use ChatGPT' }),
  );
  expect(await screen.findByText('Using ChatGPT.')).toBeTruthy();
  await fireEvent.click(
    screen.getByRole('button', { name: 'Switch language' }),
  );
  expect(await screen.findByText('Usando ChatGPT.')).toBeTruthy();
  expect(screen.queryByText('Using ChatGPT.')).toBeNull();
  expect(screen.getByText('Conectado')).toBeTruthy();
});
