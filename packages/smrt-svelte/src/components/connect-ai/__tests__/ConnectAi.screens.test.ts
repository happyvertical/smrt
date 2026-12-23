import { expectNoA11yViolations } from '@happyvertical/smrt-ui/test-support/a11y';
import { render, screen, waitFor, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ConnectAi from '../ConnectAi.svelte';
import {
  connectAiScreenFromUrl,
  connectAiScreenUrl,
  managedModelCanWork,
} from '../client.js';
import type {
  ConnectAiBuiltInModelState,
  ConnectAiClient,
  ConnectAiManagedModelState,
  ConnectAiState,
} from '../types.js';

afterEach(() => vi.restoreAllMocks());

function state(extra: Partial<ConnectAiState> = {}): ConnectAiState {
  return {
    engine: null,
    configured: false,
    apiReady: false,
    chatgpt: { signedIn: false, signingIn: false },
    tools: (['claude-code', 'codex'] as const).map((tool) => ({
      tool,
      installed: false,
      signedIn: false,
      login: 'idle' as const,
      installUrl: 'https://example.test/install',
    })),
    ...extra,
  };
}
function client(
  info: ConnectAiState,
  extra: Partial<ConnectAiClient> = {},
): ConnectAiClient {
  return {
    state: vi.fn(async () => structuredClone(info)),
    connect: vi.fn(async () => {}),
    choose: vi.fn(async () => {}),
    startChatGPT: vi.fn(async () => ({})),
    signOutChatGPT: vi.fn(async () => {}),
    ...extra,
  };
}
const server = (id: string, label: string, available = true) => ({
  id,
  label,
  address: `localhost:${id}`,
  available,
});
const servers = (
  found: ReturnType<typeof server>[],
  active: string | null = null,
) => ({
  localServers: vi.fn(async () => ({ servers: found, active })),
  useLocalServer: vi.fn(async () => {}),
});
const managedState = (
  extra: Partial<ConnectAiManagedModelState> = {},
  readiness: NonNullable<
    ConnectAiManagedModelState['availability']
  >['readiness']['state'] = 'license-required',
): ConnectAiManagedModelState => ({
  availability: {
    target: { id: 'fixture', label: 'Fixture 4B', kind: 'managed' },
    model: {
      revision: 'r1',
      license: { id: 'MIT', notice: 'https://example.test/LICENSE' },
      expectedBytes: 3_000_000_000,
    },
    readiness: { state: readiness },
  },
  offer: 'offer',
  selected: false,
  ...extra,
});
const managed = (value: ConnectAiManagedModelState) => ({
  managedLocalModel: {
    state: vi.fn(async () => value),
    change: vi.fn(async () => value),
  },
});
const builtIn = (
  value: ConnectAiBuiltInModelState['state'],
  selected = false,
) => ({
  builtInModel: {
    state: vi.fn(async () => ({ state: value, selected })),
    use: vi.fn(async () => ({ state: value, selected: true })),
  },
});
const show = (api: ConnectAiClient, props: Record<string, unknown> = {}) =>
  render(ConnectAi, {
    client: api,
    apiKeyHref: '/settings/inference',
    pollMs: 250,
    ...props,
  });
const options = async () => {
  const list = await screen.findByRole('list', { name: 'Your AI' });
  return within(list)
    .queryAllByRole('button')
    .map((button) => button.querySelector('strong')?.textContent);
};
const MAC = 'Use the AI built into this Mac';
const CHATGPT = 'Sign in with ChatGPT';
const LOCAL = 'Run a model on this computer';
const KEY = 'I have an API key';

describe('the first screen', () => {
  it.each([
    ['nothing extra', {}, [CHATGPT, KEY]],
    ['a downloadable model', managed(managedState()), [CHATGPT, LOCAL, KEY]],
    [
      'a model server',
      servers([server('ollama', 'Ollama')]),
      [CHATGPT, LOCAL, KEY],
    ],
    [
      'no server running',
      servers([server('ollama', 'Ollama', false)]),
      [CHATGPT, LOCAL, KEY],
    ],
    [
      'downloads that need the desktop app',
      managed(
        managedState({
          availability: null,
          blockedReason: 'desktop-required',
        }),
      ),
      [CHATGPT, KEY],
    ],
    [
      'everything, the Mac first',
      { ...builtIn('ready'), ...managed(managedState()) },
      [MAC, CHATGPT, LOCAL, KEY],
    ],
    ['Apple Intelligence turned off', builtIn('turned-off'), [CHATGPT, KEY]],
    ['Apple Intelligence preparing', builtIn('preparing'), [CHATGPT, KEY]],
    ['a Mac without it', builtIn('unsupported'), [CHATGPT, KEY]],
  ] as const)('shows only what can work here: %s', async (_, extra, expected) => {
    const api = client(state(), extra as Partial<ConnectAiClient>);
    const { container } = show(api);
    expect(await options()).toEqual(expected);
    // Nothing else: no form, licence, server list, legal text or tool cards.
    expect(
      container.querySelector('input, select, form, details, a'),
    ).toBeNull();
    expect(container.textContent).not.toMatch(
      /license|preview|localhost|Claude Code|Codex/i,
    );
    expect(api.choose).not.toHaveBeenCalled();
    await expectNoA11yViolations(container);
  });

  it('offers a server on this computer before one runs, and says how to get it', async () => {
    const found: ReturnType<typeof server>[] = [
      server('ollama', 'Ollama', false),
    ];
    const connection = client(state(), servers(found));
    const view = render(ConnectAi, { props: { client: connection } });
    await userEvent.click(
      await view.findByRole('button', { name: /Run a model on this computer/ }),
    );
    await view.findByText(/Install Ollama, download a model in it/);
    expect(
      view.getByRole('link', { name: /Get Ollama/ }).getAttribute('href'),
    ).toBe('https://ollama.com/download');
    found[0].available = true;
    await userEvent.click(view.getByRole('button', { name: 'Check again' }));
    await view.findByRole('button', { name: 'Use Ollama' });
    expect(view.queryByText(/Install Ollama/)).toBeNull();
  });

  it('hosted: only the API key, and this computer is never read', async () => {
    const extra = {
      ...servers([server('ollama', 'Ollama')]),
      ...managed(managedState()),
      ...builtIn('ready'),
    };
    const { container } = show(
      client(state({ hosted: true, tools: [] }), extra),
      { screen: 'chatgpt' },
    );
    expect(await options()).toEqual([KEY]);
    expect(container.textContent).not.toMatch(/ChatGPT|Claude Code|Codex/);
    expect(extra.localServers).not.toHaveBeenCalled();
    expect(extra.managedLocalModel.state).not.toHaveBeenCalled();
    expect(extra.builtInModel.state).not.toHaveBeenCalled();
  });

  it('says what was found and what is under way in the choice’s one line', async () => {
    const first = show(
      client(
        state(),
        servers([server('a', 'Ollama'), server('b', 'LM Studio')]),
      ),
    );
    expect(
      await screen.findByText(/Found Ollama and LM Studio\./),
    ).toBeVisible();
    first.unmount();
    show(client(state(), managed(managedState({}, 'installing'))));
    expect(await screen.findByText('A model is downloading.')).toBeVisible();
  });

  it('waits for this computer’s answers, but not forever', async () => {
    vi.useFakeTimers();
    try {
      show(
        client(state(), {
          managedLocalModel: {
            state: () => new Promise(() => {}),
            change: vi.fn(),
          },
        }),
      );
      await vi.advanceTimersByTimeAsync(100);
      expect(screen.queryByRole('list')).toBeNull();
      await vi.advanceTimersByTimeAsync(3000);
      expect(
        screen.getByRole('button', { name: new RegExp(LOCAL) }),
      ).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [
      'chatgpt',
      state({
        engine: 'chatgpt',
        chatgpt: { signedIn: true, signingIn: false },
      }),
      {},
      'ChatGPT',
      [LOCAL, KEY],
    ],
    [
      'api-key',
      state({ engine: 'api', apiReady: true }),
      {},
      'Your API key',
      [CHATGPT, LOCAL],
    ],
    [
      'local',
      state({ engine: 'api', apiReady: true }),
      servers([server('ollama', 'Ollama')], 'ollama'),
      'Ollama',
      [CHATGPT, KEY],
    ],
    [
      'local',
      state({ managedModelActive: true }),
      managed(managedState({ selected: true }, 'ready')),
      'A model on this computer',
      [CHATGPT, KEY],
    ],
  ] as const)('shows what is connected first, with Change opening its screen (%s)', async (target, info, extra, label, rest) => {
    const { container } = show(
      client(info, { ...managed(managedState()), ...extra }),
      { variant: 'settings' },
    );
    const card = await screen.findByRole('group', { name: label });
    expect(card).toHaveTextContent('Connected');
    expect(await options()).toEqual(rest);
    await expectNoA11yViolations(container);
    const change = within(card).getByRole('button', { name: 'Change' });
    expect(change).toHaveAttribute('data-screen', target);
    await userEvent.click(change);
    expect(
      screen.queryByRole('group', { name: label, hidden: false }),
    ).not.toBe(card);
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Change' })).toHaveFocus(),
    );
  });

  it('keeps other tools behind one quiet link, only when installed', async () => {
    const info = state();
    info.tools[1].installed = true;
    const { container } = show(client(info));
    expect(await options()).toEqual([CHATGPT, KEY]);
    expect(container.textContent).not.toContain('Claude Code');
    await userEvent.click(
      screen.getByRole('button', { name: 'Use Codex instead' }),
    );
    expect(
      await screen.findByRole('heading', {
        name: 'Use a tool you already have',
      }),
    ).toHaveFocus();
    expect(
      screen.getByRole('button', { name: 'Sign in with Codex' }),
    ).toBeEnabled();
    expect(container.textContent).not.toContain('Claude Code');
    expect(container).toHaveTextContent(/leaves this computer/);
    await expectNoA11yViolations(container);
  });

  it('says a chosen terminal tool cannot run here, and offers no install', async () => {
    show(client(state({ engine: 'codex', cliAvailable: false, tools: [] })));
    expect(
      await screen.findByText(
        'Codex is unavailable in this app. Choose another AI to continue.',
      ),
    ).toBeVisible();
    expect(screen.queryByText('Connected')).toBeNull();
    expect(screen.queryByRole('button', { name: /instead/ })).toBeNull();
  });
});

describe('moving between screens', () => {
  it.each([
    [MAC, 'Use the AI built into this Mac'],
    [CHATGPT, 'Sign in with ChatGPT'],
    [LOCAL, 'Run a model on this computer'],
    [KEY, 'Use an API key'],
  ])('%s: focus goes to the heading, and Back returns it to the choice', async (choice, title) => {
    const user = userEvent.setup();
    const api = client(state(), {
      ...builtIn('ready'),
      ...managed(managedState()),
    });
    const { container } = show(api, { presentation: 'compact' });
    const button = await screen.findByRole('button', {
      name: new RegExp(choice),
    });
    button.focus();
    await user.keyboard('{Enter}');
    const heading = await screen.findByRole('heading', {
      name: title,
      level: 2,
    });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.queryByRole('list', { name: 'Your AI' })).toBeNull();
    await expectNoA11yViolations(container);
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: new RegExp(choice) }),
      ).toHaveFocus(),
    );
    // Looking around chose nothing.
    expect(api.choose).not.toHaveBeenCalled();
    expect(api.connect).not.toHaveBeenCalled();
    expect(api.startChatGPT).not.toHaveBeenCalled();
    expect(api.builtInModel?.use).not.toHaveBeenCalled();
    expect(api.managedLocalModel?.change).not.toHaveBeenCalled();
  });

  it('nests headings under the host’s level, and opens where the host says without taking focus', async () => {
    const levels = () =>
      screen
        .getAllByRole('heading')
        .map((h) => `${h.tagName.toLowerCase()} ${h.textContent}`);
    const api = client(state(), {
      ...managed(managedState()),
      ...servers([server('ollama', 'Ollama')]),
    });
    const first = show(api, {
      presentation: 'compact',
      headingLevel: 3,
      screen: 'local',
    });
    await screen.findByRole('checkbox');
    await screen.findByRole('button', { name: 'Use Ollama' });
    expect(levels()).toEqual([
      'h3 Run a model on this computer',
      'h4 Download a local model',
      'h5 A model on this computer',
      'h4 Already running on this computer',
      'h5 Ollama',
    ]);
    expect(document.body).toHaveFocus();
    first.unmount();
    // With its own title, everything sits one deeper.
    show(api, { screen: 'local' });
    await screen.findByRole('checkbox');
    expect(levels().slice(0, 3)).toEqual([
      'h2 Connect AI',
      'h3 Run a model on this computer',
      'h4 Download a local model',
    ]);
  });

  it('keeps Back available when the status cannot be read, and recovers', async () => {
    const api = client(state());
    vi.mocked(api.state).mockRejectedValueOnce(new Error('sk-never-display'));
    show(api, { screen: 'api-key' });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not connect AI.',
    );
    expect(document.body.textContent).not.toContain('sk-never-display');
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(
      await screen.findByRole('heading', { name: 'Use an API key' }),
    ).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps a failed setup out of the other screens and the current AI', async () => {
    const info = state({
      engine: 'chatgpt',
      apiReady: true,
      chatgpt: { signedIn: true, signingIn: false },
    });
    const api = client(info);
    vi.mocked(api.choose).mockRejectedValue(new Error('403 secret-body'));
    const onchange = vi.fn();
    show(api, { screen: 'api-key', onchange });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Use my API key' }),
    );
    expect(await screen.findByRole('alert')).not.toHaveTextContent(
      'secret-body',
    );
    // A later status read does not hide it; leaving the screen does.
    const reads = vi.mocked(api.state).mock.calls.length;
    window.dispatchEvent(new Event('focus'));
    await waitFor(() =>
      expect(vi.mocked(api.state).mock.calls.length).toBeGreaterThan(reads),
    );
    expect(screen.getByRole('alert')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(
      await screen.findByRole('group', { name: 'ChatGPT' }),
    ).toHaveTextContent('Connected');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onchange).toHaveBeenLastCalledWith(info, true);
  });
});

describe('the ChatGPT screen', () => {
  const open = (api: ConnectAiClient, props = {}) =>
    show(api, { screen: 'chatgpt', ...props });

  it('has the approved button, where the data goes, and the legal text', async () => {
    const { container } = open(client(state()));
    const button = await screen.findByRole('button', {
      name: 'Continue with ChatGPT',
    });
    expect(button).toHaveAttribute('data-oai-siwc-button');
    expect(button.querySelector('svg')).not.toBeNull();
    expect(
      screen.getByText(/leaves this computer and goes to OpenAI/),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: /preview/i })).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    );
  });

  it.each([
    true,
    false,
  ])('waits for a verified sign-in, then uses it (browser opened: %s)', async (opened) => {
    const info = state();
    const api = client(info);
    const authorizationUrl = 'https://auth.openai.com/fixture';
    vi.mocked(api.startChatGPT).mockImplementation(async () => {
      info.chatgpt.signingIn = true;
      return opened ? { opened } : { opened, authorizationUrl };
    });
    vi.mocked(api.choose).mockImplementation(async () => {
      info.engine = 'chatgpt';
    });
    const onchange = vi.fn();
    open(api, { onchange });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Continue with ChatGPT' }),
    );
    expect(
      await screen.findByText(/Waiting for sign-in….*ten minutes/),
    ).toBeVisible();
    const link = screen.queryByRole('link', {
      name: /Open the ChatGPT sign-in page/,
    });
    if (opened) expect(link).toBeNull();
    else expect(link).toHaveAttribute('href', authorizationUrl);
    expect(api.choose).not.toHaveBeenCalled();
    expect(onchange).toHaveBeenLastCalledWith(expect.anything(), false);
    info.chatgpt = { signedIn: true, signingIn: false };
    await waitFor(() =>
      expect(onchange).toHaveBeenLastCalledWith(
        expect.objectContaining({ engine: 'chatgpt' }),
        true,
      ),
    );
    expect(api.choose).toHaveBeenCalledExactlyOnceWith(
      'chatgpt',
      expect.any(AbortSignal),
    );
    expect(await screen.findByText('Connected')).toBeVisible();
  });

  it('recovers a pending sign-in after a reload, with Cancel', async () => {
    const info = state({ chatgpt: { signedIn: false, signingIn: true } });
    const api = client(info, {
      cancelChatGPT: vi.fn(async () => {
        info.chatgpt.signingIn = false;
      }),
    });
    vi.mocked(api.startChatGPT).mockResolvedValue({
      authorizationUrl: 'https://auth.openai.com/authorize',
    });
    open(api);
    const name = /Open the ChatGPT sign-in page/;
    expect(await screen.findByRole('link', { name })).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Cancel sign-in' }),
    );
    expect(api.cancelChatGPT).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(screen.queryByRole('link', { name })).toBeNull(),
    );
    expect(api.choose).not.toHaveBeenCalled();
  });

  it.each([
    ['another choice', { engine: 'api' as const, selection: 'b' }],
    ['the same choice again', { engine: 'api' as const, selection: 'a' }],
  ])('completes a sign-in without selecting it after %s', async (_name, later) => {
    const info = state({ engine: 'api', selection: 'a' });
    const api = client(info, {
      ...servers([server('ollama', 'Ollama')]),
      useLocalServer: vi.fn(async () => {
        Object.assign(info, later);
      }),
    });
    vi.mocked(api.startChatGPT).mockImplementation(async () => {
      info.chatgpt.signingIn = true;
      return {};
    });
    const { rerender } = open(api);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Continue with ChatGPT' }),
    );
    await waitFor(() => expect(api.startChatGPT).toHaveBeenCalled());
    await rerender({ screen: 'local' });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Use Ollama' }),
    );
    await waitFor(() => expect(api.useLocalServer).toHaveBeenCalledOnce());
    info.chatgpt = { signedIn: true, signingIn: false };
    await rerender({ screen: 'chatgpt' });
    // Signed in, and offered: only the owner's next press uses it.
    const use = await screen.findByRole('button', { name: 'Use ChatGPT' });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(api.choose).not.toHaveBeenCalled();
    await userEvent.click(use);
    expect(api.choose).toHaveBeenCalledOnce();
  });

  it.each([
    ['uses a recovered sign-in when no AI was chosen', {}, 1],
    [
      'keeps the AI already chosen over a recovered sign-in',
      { engine: 'api' as const, apiReady: true, selection: 'a' },
      0,
    ],
    [
      'signs in but selects nothing after the owner stopped using an AI',
      { stopped: true as const },
      0,
    ],
  ])('%s', async (_name, chosen, times) => {
    const info = state({
      chatgpt: { signedIn: false, signingIn: true },
      ...chosen,
    });
    const api = client(info);
    open(api);
    await waitFor(() => expect(api.startChatGPT).toHaveBeenCalled());
    info.chatgpt = { signedIn: true, signingIn: false };
    await screen.findByRole('button', { name: 'Use ChatGPT' });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(api.choose).toHaveBeenCalledTimes(times);
  });

  it('refuses a foreign sign-in link and aborts requests on unmount', async () => {
    const api = client(state());
    vi.mocked(api.startChatGPT).mockResolvedValue({
      authorizationUrl: 'https://evil.test/token',
    });
    const { unmount } = open(api);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Continue with ChatGPT' }),
    );
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByRole('link', { name: /Open the ChatGPT/ })).toBeNull();
    const signal = vi.mocked(api.state).mock.calls[0][0];
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it('waits for the first status read before signing in', async () => {
    const info = state();
    const api = client(info);
    let resolve!: (value: ConnectAiState) => void;
    vi.mocked(api.state).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    open(api, { initialState: info });
    await userEvent.click(
      screen.getByRole('button', { name: 'Continue with ChatGPT' }),
    );
    expect(api.startChatGPT).not.toHaveBeenCalled();
    resolve(info);
    await waitFor(() => expect(api.startChatGPT).toHaveBeenCalledOnce());
  });

  it('shows a failed sign-in in fixed words', async () => {
    open(
      client(
        state({
          chatgpt: {
            signedIn: false,
            signingIn: false,
            error: { code: 'timed_out' },
          },
        }),
      ),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Sign-in did not finish.',
    );
  });

  it('signed in: an explicit Use, the model preference in Settings, and sign out', async () => {
    const user = userEvent.setup();
    const api = client(
      state({
        chatgpt: {
          signedIn: true,
          signingIn: false,
          account: { label: 'owner@example.test' },
        },
      }),
      {
        modelState: vi.fn(async () => ({
          model: null,
          models: [{ id: 'test-model', label: 'Test model' }],
        })),
        chooseModel: vi.fn(async () => {}),
      },
    );
    open(api, { variant: 'settings' });
    expect(
      await screen.findByText('Signed in as owner@example.test.'),
    ).toBeVisible();
    expect(api.choose).not.toHaveBeenCalled();
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Model' }),
      'test-model',
    );
    expect(api.chooseModel).toHaveBeenCalledWith(
      'test-model',
      expect.any(AbortSignal),
    );
    await user.click(screen.getByRole('button', { name: /Use.*ChatGPT/ }));
    expect(api.choose).toHaveBeenCalledWith('chatgpt', expect.any(AbortSignal));
    await user.click(
      screen.getByRole('button', { name: 'Sign out of ChatGPT' }),
    );
    expect(api.signOutChatGPT).toHaveBeenCalledOnce();
  });
});

describe('the local screen', () => {
  it('puts the download first and running servers below it, each an explicit choice', async () => {
    const api = client(state(), {
      ...managed(managedState()),
      ...servers([
        server('ollama', 'Ollama'),
        server('lemonade', 'Lemonade', false),
      ]),
    });
    show(api, { screen: 'local' });
    const use = await screen.findByRole('button', { name: 'Use Ollama' });
    const accept = await screen.findByRole('checkbox');
    expect(
      accept.compareDocumentPosition(use) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Lemonade/ })).toBeNull();
    expect(api.useLocalServer).not.toHaveBeenCalled();
    await userEvent.click(use);
    expect(api.useLocalServer).toHaveBeenCalledWith(
      'ollama',
      expect.any(AbortSignal),
    );
    expect(await screen.findByText('Using Ollama.')).toBeVisible();
  });

  it('names a saved keyless Ollama and selects it only on click', async () => {
    const info = state({
      apiReady: true,
      apiLocalProvider: 'ollama',
      apiLocalRevision: '1'.repeat(64),
    });
    const api = client(info);
    show(api, { screen: 'local' });
    const use = await screen.findByRole('button', { name: 'Use Ollama' });
    expect(api.choose).not.toHaveBeenCalled();
    await userEvent.click(use);
    expect(api.choose).toHaveBeenCalledWith(
      'api',
      expect.any(AbortSignal),
      info.apiLocalRevision,
    );
  });

  it('knows which models can never run here from those that only cannot now', () => {
    const pack = (
      blockedReason: NonNullable<
        ConnectAiManagedModelState['availabilities']
      >[number]['blockedReason'],
      readiness: 'incompatible' | 'unavailable',
    ) => {
      const { availability } = managedState({}, readiness);
      return managedState({
        availabilities: [
          {
            availability: availability as NonNullable<typeof availability>,
            selected: false,
            blockedReason,
          },
        ],
      });
    };
    expect(managedModelCanWork(undefined)).toBe(true);
    expect(
      managedModelCanWork(pack('unsupported-platform', 'incompatible')),
    ).toBe(false);
    expect(
      managedModelCanWork(pack('insufficient-memory', 'incompatible')),
    ).toBe(false);
    expect(
      managedModelCanWork(pack('insufficient-memory', 'unavailable')),
    ).toBe(true);
    expect(managedModelCanWork(pack('insufficient-disk', 'unavailable'))).toBe(
      true,
    );
  });
});

describe('the API key screen', () => {
  it('says where the data goes and shows the host’s form', async () => {
    const apiKeyForm = createRawSnippet(() => ({
      render: () => '<label>Key <input /></label>',
    }));
    const { container } = show(client(state()), {
      screen: 'api-key',
      apiKeyForm,
    });
    expect(await screen.findByRole('textbox', { name: 'Key' })).toBeVisible();
    expect(
      screen.getByText(/leaves this computer and goes to that company/),
    ).toBeVisible();
    expect(screen.queryByRole('link')).toBeNull();
    expect(container.textContent).not.toMatch(/ChatGPT/);
  });

  it('links to the host’s key page without a form, and uses a saved key only on click', async () => {
    const api = client(state({ apiReady: true }));
    show(api, { screen: 'api-key' });
    const use = await screen.findByRole('button', { name: 'Use my API key' });
    expect(
      screen.getByRole('link', { name: 'Save an API key' }),
    ).toHaveAttribute('href', '/settings/inference');
    expect(api.choose).not.toHaveBeenCalled();
    await userEvent.click(use);
    expect(api.choose).toHaveBeenCalledWith('api', expect.any(AbortSignal));
  });
});

describe('the Mac’s built-in AI screen', () => {
  it('selects it only on the owner’s click', async () => {
    const extra = builtIn('ready');
    show(client(state(), extra), { screen: 'built-in' });
    const use = await screen.findByRole('button', {
      name: "Use this Mac's AI",
    });
    expect(extra.builtInModel.use).not.toHaveBeenCalled();
    await userEvent.click(use);
    expect(extra.builtInModel.use).toHaveBeenCalledOnce();
  });
  it.each([
    ['turned-off', /turn on Apple Intelligence in System Settings\.$/],
    ['preparing', /finish getting ready in System Settings\.$/],
  ] as const)('%s: one sentence says what to do, with no way to select it', async (value, words) => {
    const first = show(client(state(), builtIn(value)));
    expect(await options()).not.toContain(MAC);
    expect(screen.getByText(words)).toBeVisible();
    expect(document.body).not.toHaveTextContent(/isn't available/);
    await expectNoA11yViolations(first.container);
    first.unmount();
    show(client(state(), builtIn(value)), { screen: 'built-in' });
    expect(await screen.findByText(words)).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Use/ })).toBeNull();
  });
  it('says what it cannot do before the owner chooses it', async () => {
    show(client(state(), builtIn('ready')), { screen: 'built-in' });
    expect(await screen.findByText(/good for short questions/)).toBeVisible();
    expect(
      screen.getByText(/can't see or change anything.*long documents/),
    ).toBeVisible();
    expect(document.body.textContent).not.toMatch(
      /engine|provider|token|Foundation Models/i,
    );
  });
  it('shows nothing, and no screen, where the Mac has none', async () => {
    show(client(state(), builtIn('unsupported')), { screen: 'built-in' });
    expect(await options()).toEqual([CHATGPT, KEY]);
    expect(document.body).not.toHaveTextContent(/Apple Intelligence|this Mac/);
  });
  it('is shown as connected while it is the AI in use', async () => {
    const info = state({ managedModelActive: true, builtInModelActive: true });
    show(client(info, builtIn('ready', true)));
    const card = await screen.findByRole('group', {
      name: "This Mac's built-in AI",
    });
    expect(card).toHaveTextContent('Connected');
    expect(await options()).toEqual([CHATGPT, KEY]);
  });
  it.each([
    ['unsupported', /but it isn't available right now\.$/],
    ['turned-off', /isn't available right now\. .*turn on Apple Intelligence/],
  ] as const)('says so plainly when the AI in use goes away (%s)', async (value, words) => {
    const info = state({
      managedModelActive: false,
      builtInModelActive: false,
    });
    const api = client(info, builtIn(value, true));
    show(api);
    expect(await options()).toEqual([CHATGPT, KEY]);
    expect(screen.getByText(words)).toBeVisible();
    expect(screen.queryByText('Connected')).toBeNull();
    expect(api.choose).not.toHaveBeenCalled();
  });
});

describe('the other tools screen', () => {
  const installed = (extra = {}) => {
    const info = state();
    Object.assign(info.tools[0], { installed: true, ...extra });
    return info;
  };
  const open = (api: ConnectAiClient, props = {}) =>
    show(api, { screen: 'tools', ...props });

  it('starts the vendor sign-in, then uses the tool once it is verified', async () => {
    const info = installed();
    const api = client(info);
    vi.mocked(api.connect).mockImplementation(async () => {
      if (info.tools[0].signedIn) info.engine = 'claude-code';
      else info.tools[0].login = 'running';
    });
    const onchange = vi.fn();
    open(api, { onchange });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in with Claude Code' }),
    );
    expect(
      await screen.findByRole('button', { name: 'Waiting for sign-in…' }),
    ).toBeDisabled();
    Object.assign(info.tools[0], {
      signedIn: true,
      ready: true,
      login: 'finished',
    });
    await waitFor(() =>
      expect(onchange).toHaveBeenLastCalledWith(
        expect.objectContaining({ engine: 'claude-code' }),
        true,
      ),
    );
    expect(api.connect).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('Connected')).toBeVisible();
  });

  it('completes a tool sign-in without selecting it over a later choice', async () => {
    const info = installed();
    const api = client(info);
    vi.mocked(api.connect).mockImplementation(async () => {
      info.tools[0].login = 'running';
    });
    open(api);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in with Claude Code' }),
    );
    await screen.findByRole('button', { name: 'Waiting for sign-in…' });
    // Chosen elsewhere, such as the downloaded model's card or another window.
    Object.assign(info, { engine: 'api', selection: 'b' });
    Object.assign(info.tools[0], {
      signedIn: true,
      ready: true,
      login: 'finished',
    });
    await screen.findByRole('button', { name: 'Use Claude Code' });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(api.connect).toHaveBeenCalledTimes(1);
  });

  it('keeps the host’s safe error and never the upstream exception', async () => {
    const api = client(installed(), {
      errorMessage: () => 'Claude Code did not answer. Try again.',
    });
    vi.mocked(api.connect).mockRejectedValue(new Error('private upstream'));
    open(api);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in with Claude Code' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Claude Code did not answer. Try again.',
    );
    expect(screen.queryByText('private upstream')).toBeNull();
  });

  it('says so when the tool disappeared after the status read', async () => {
    const api = client(installed(), {
      connectOutcome: vi.fn(async () => ({ result: 'missing' as const })),
    });
    open(api);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in with Claude Code' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Claude Code is not installed.',
    );
    expect(api.connect).not.toHaveBeenCalled();
  });

  it.each([
    ['working_directory', /temporary folder/],
    ['runtime_unavailable', /cannot start in this app/],
    ['cli_invocation', /safety options/],
    ['tool_host_policy', /Update Codex/],
  ] as const)('does not claim readiness when a chosen tool cannot start: %s', async (startError, words) => {
    const info = installed({ signedIn: true, ready: false, startError });
    info.engine = 'claude-code';
    info.configured = true;
    const onchange = vi.fn();
    const { container } = open(client(info), { onchange });
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(
      screen.getByText('Installed, but not usable in this app.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled();
    expect(screen.queryByText('Connected')).toBeNull();
    expect(screen.queryByText('The assistant is ready.')).toBeNull();
    await waitFor(() =>
      expect(onchange).toHaveBeenLastCalledWith(expect.anything(), false),
    );
    await expectNoA11yViolations(container);
  });

  it('says when an installed tool did not answer', async () => {
    open(client(installed({ signedIn: null })));
    expect(
      await screen.findByText('Installed, but it did not answer.'),
    ).toBeVisible();
  });
});

it('keeps working when a host answers the server check with something else', async () => {
  const thrown: unknown[] = [];
  const keep = (error: unknown) => thrown.push(error);
  process.on('unhandledRejection', keep);
  process.on('uncaughtException', keep);
  try {
    const localServers = vi.fn(async () => state() as never);
    render(ConnectAi, {
      client: client(state({ engine: 'api', apiReady: true }), {
        localServers,
      }),
    });
    await waitFor(() => expect(localServers).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(thrown).toEqual([]);
  } finally {
    process.off('unhandledRejection', keep);
    process.off('uncaughtException', keep);
  }
});

describe('stop using the connected AI', () => {
  const selection = 'a'.repeat(64);
  const tool = {
    ...state().tools[0],
    installed: true,
    signedIn: true,
    ready: true,
  };
  it.each([
    [
      'the Mac’s AI',
      { managedModelActive: true, builtInModelActive: true },
      builtIn('ready', true),
      'Nothing is removed from your Mac.',
    ],
    [
      'the Mac’s AI while it cannot answer',
      { managedModelActive: false, builtInModelActive: false },
      builtIn('turned-off', true),
      'Nothing is removed from your Mac.',
      'built-in',
    ],
    [
      'a downloaded model',
      { managedModelActive: true },
      managed(managedState({ selected: true }, 'ready')),
      'Downloaded models and other apps on this computer stay as they are.',
    ],
    [
      'a local server',
      { engine: 'api', apiReady: true, apiLocalProvider: 'ollama' },
      servers([server('ollama', 'Ollama')], 'ollama'),
      'Downloaded models and other apps on this computer stay as they are.',
    ],
    [
      'ChatGPT',
      { engine: 'chatgpt', chatgpt: { signedIn: true, signingIn: false } },
      {},
      'You stay signed in to ChatGPT.',
    ],
    [
      'an API key',
      { engine: 'api', apiReady: true },
      {},
      'Your saved key stays.',
    ],
    [
      'an installed tool',
      { engine: 'claude-code', tools: [tool] },
      {},
      'The tool stays installed and signed in.',
    ],
  ] as Array<
    [string, Partial<ConnectAiState>, Partial<ConnectAiClient>, string, string?]
  >)('%s', async (_, extra, offered, stays, open) => {
    const user = userEvent.setup();
    let info = state({ ...extra, selection, configured: true });
    const stopUsing = vi.fn(async () => {
      info = state({
        apiReady: info.apiReady,
        chatgpt: info.chatgpt,
        tools: info.tools,
      });
      if (offered.builtInModel)
        vi.mocked(offered.builtInModel.state).mockResolvedValue({
          state: 'ready',
          selected: false,
        });
    });
    const api = client(info, {
      ...offered,
      state: vi.fn(async () => structuredClone(info)),
      stopUsing,
    });
    const onchange = vi.fn();
    show(api, { onchange, ...(open ? { screen: open } : {}) });
    if (!open)
      await user.click(await screen.findByRole('button', { name: 'Change' }));
    const button = await screen.findByRole('button', {
      name: 'Stop using this',
    });
    expect(button).toHaveAccessibleDescription(expect.stringContaining(stays));
    await user.click(button);
    expect(stopUsing).toHaveBeenCalledWith(selection, expect.any(AbortSignal));
    expect(
      await screen.findByText(
        'The assistant is off. Choose an AI to turn it back on.',
      ),
    ).toBeVisible();
    expect(await options()).toContain(KEY);
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
    expect(onchange.mock.lastCall?.[1]).toBe(false);
    expect(api.signOutChatGPT).not.toHaveBeenCalled();
  });

  it('is on the connected method’s screen only, and only where the host can', async () => {
    const info = state({ engine: 'api', apiReady: true, selection });
    const { unmount } = show(client(info, { stopUsing: vi.fn() }), {
      screen: 'chatgpt',
    });
    await screen.findByRole('heading', { name: CHATGPT });
    expect(
      screen.queryByRole('button', { name: 'Stop using this' }),
    ).toBeNull();
    unmount();
    show(client(info), { screen: 'api-key' });
    await screen.findByText('An API key is configured.');
    expect(
      screen.queryByRole('button', { name: 'Stop using this' }),
    ).toBeNull();
  });

  it('says so and shows the newer choice when it changed elsewhere', async () => {
    const user = userEvent.setup();
    let info = state({ engine: 'api', apiReady: true, selection });
    const newer = 'b'.repeat(64);
    const stopUsing = vi.fn(async () => {
      if (info.selection === newer) return;
      info = { ...info, selection: newer };
      throw new Error('409');
    });
    show(
      client(info, {
        state: vi.fn(async () => structuredClone(info)),
        stopUsing,
      }),
      { screen: 'api-key' },
    );
    const button = await screen.findByRole('button', {
      name: 'Stop using this',
    });
    await user.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not connect AI.',
    );
    await user.click(button);
    expect(stopUsing).toHaveBeenLastCalledWith(newer, expect.any(AbortSignal));
  });
});

describe('the screen in the page address', () => {
  it('reads known screens only and keeps everything else in the URL', () => {
    const url = new URL('https://app.test/onboarding?restart=1&ai=local#x');
    expect(connectAiScreenFromUrl(url)).toBe('local');
    expect(connectAiScreenUrl(url, 'chatgpt')).toBe(
      '/onboarding?restart=1&ai=chatgpt#x',
    );
    expect(connectAiScreenUrl(url, 'choices')).toBe('/onboarding?restart=1#x');
    for (const value of ['', '?ai=nope', '?ai=choices'])
      expect(connectAiScreenFromUrl(new URL(`https://app.test/${value}`))).toBe(
        'choices',
      );
  });
});
