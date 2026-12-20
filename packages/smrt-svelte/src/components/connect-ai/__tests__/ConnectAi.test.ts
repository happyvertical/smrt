import { expectNoA11yViolations } from '@happyvertical/smrt-ui/test-support/a11y';
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ConnectAi from '../ConnectAi.svelte';
import { createConnectAiClient } from '../client.js';
import type {
  ConnectAiClient,
  ConnectAiManagedModelAction,
  ConnectAiManagedModelState,
  ConnectAiState,
} from '../types.js';

function state(): ConnectAiState {
  return {
    engine: null,
    configured: false,
    apiReady: false,
    chatgpt: { signedIn: false, signingIn: false },
    tools: [
      {
        tool: 'claude-code',
        installed: false,
        signedIn: false,
        login: 'idle',
        installUrl: 'https://code.claude.com/docs/en/setup',
      },
      {
        tool: 'codex',
        installed: false,
        signedIn: false,
        login: 'idle',
        installUrl: 'https://developers.openai.com/codex/cli',
      },
    ],
  };
}
function client(info: ConnectAiState): ConnectAiClient {
  return {
    state: vi.fn(async () => info),
    connect: vi.fn(async () => {}),
    choose: vi.fn(async () => {}),
    startChatGPT: vi.fn(async () => ({})),
    signOutChatGPT: vi.fn(async () => {}),
  };
}
describe.each([
  undefined,
  'compact',
] as const)('startup readiness in %s presentation', (presentation) => {
  it('shows an existing unavailable terminal choice without offering another terminal install', async () => {
    const info: ConnectAiState = {
      ...state(),
      engine: 'codex',
      cliAvailable: false,
      tools: [],
    };
    render(ConnectAi, {
      client: client(info),
      presentation,
      apiKeyHref: '/settings',
    });
    expect(
      await screen.findByText(
        'Codex is unavailable in this app. Choose another AI to continue.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /How to install/ })).toBeNull();
    expect(screen.queryByText('In use')).toBeNull();
  });

  it('does not trust a configured snapshot without a successful per-engine preflight', async () => {
    const info = state();
    info.engine = 'claude-code';
    info.configured = true;
    Object.assign(info.tools[0], { installed: true, signedIn: true });
    const onchange = vi.fn();
    render(ConnectAi, {
      client: client(info),
      presentation,
      apiKeyHref: '/settings',
      initialState: info,
      onchange,
    });
    expect(
      await screen.findByText('Installed, but not usable in this app.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('In use')).toBeNull();
    expect(screen.queryByText('The assistant is ready.')).toBeNull();
    expect(
      await screen.findByRole('button', { name: 'Check again' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(onchange).toHaveBeenLastCalledWith(info, false));
  });
  it.each([
    'working_directory',
    'runtime_unavailable',
    'cli_invocation',
    'tool_host_policy',
  ] as const)('does not claim readiness when startup preflight fails: %s', async (startError) => {
    const info = state();
    info.engine = 'claude-code';
    Object.assign(info.tools[0], {
      installed: true,
      signedIn: true,
      ready: false,
      startError,
    });
    const onchange = vi.fn();
    const { container } = render(ConnectAi, {
      client: client(info),
      presentation,
      apiKeyHref: '/settings/inference',
      initialState: info,
      onchange,
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /temporary directory|Node installation|secure options|app tool host/,
    );
    expect(screen.queryByText('The assistant is ready.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled();
    expect(screen.queryByText('In use')).toBeNull();
    await expectNoA11yViolations(container);
  });
});

afterEach(() => vi.restoreAllMocks());

describe('managed model onboarding', () => {
  const title = 'Download a local model';
  const planned = { label: 'Fixture planned 4B', expectedBytes: 3_413_000_000 };
  const qualified = (
    state: NonNullable<
      ConnectAiManagedModelState['availability']
    >['readiness']['state'],
  ): ConnectAiManagedModelState => ({
    availability: {
      target: {
        id: 'fixture-local',
        label: 'Fixture qualified 4B',
        kind: 'managed',
      },
      model: {
        revision: 'fixture-r1',
        license: {
          id: 'Fixture license',
          notice: 'https://example.test/license',
        },
        expectedBytes: 3_413_000_000,
      },
      readiness: {
        state,
        ...(state === 'installing'
          ? {
              progress: {
                bytesWritten: 1_000_000_000,
                expectedBytes: 3_413_000_000,
              },
            }
          : {}),
      },
    },
    offer: `fixture-${state}`,
    selected: false,
  });

  it.each([
    ['desktop-required', 'Managed downloads require the desktop app.'],
    [
      'qualification-required',
      'Managed downloads are unavailable until this desktop runtime is qualified.',
    ],
  ] as const)('shows %s without an available model or download action', async (blockedReason, explanation) => {
    const user = userEvent.setup();
    const info = state();
    const api = client(info);
    const managed = {
      state: vi.fn(async () => ({
        availability:
          blockedReason === 'qualification-required'
            ? qualified('unavailable').availability
            : null,
        blockedReason,
        planned,
        selected: false,
      })),
      change: vi.fn(),
    };
    const { container } = render(ConnectAi, {
      client: {
        ...api,
        localServers: async () => ({
          servers: [
            {
              id: 'ollama',
              label: 'Ollama',
              address: 'localhost',
              available: true,
            },
          ],
          active: null,
        }),
        managedLocalModel: managed,
      },
      presentation: 'compact',
      apiKeyHref: '/settings/inference',
    });
    expect(await screen.findByRole('button', { name: /Ollama/ })).toBeEnabled();
    expect(managed.state).not.toHaveBeenCalled();
    await user.click(screen.getByText(title));
    expect(await screen.findByText(explanation)).toBeInTheDocument();
    expect(
      screen.getByText(/Fixture planned 4B \(3.41 GB\)/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Fixture qualified 4B')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download model' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Use this local model' }),
    ).toBeNull();
    expect(managed.change).not.toHaveBeenCalled();
    expect(api.choose).not.toHaveBeenCalled();
    await expectNoA11yViolations(container);
  });

  it('requires explicit license acceptance, reports progress, and only selects after a separate verified-use action', async () => {
    const user = userEvent.setup();
    const info = state();
    const api = client(info);
    let current = qualified('license-required');
    let rejectUse = true;
    const managed = {
      state: vi.fn(async () => current),
      change: vi.fn(async (request: ConnectAiManagedModelAction) => {
        if (request.action === 'download') current = qualified('installing');
        else if (request.action === 'cancel') current = qualified('cancelled');
        else {
          if (rejectUse) throw new Error('private error');
          current = { ...qualified('ready'), selected: true };
          info.managedModelActive = true;
        }
        return current;
      }),
    };
    const onchange = vi.fn();
    const { container } = render(ConnectAi, {
      client: { ...api, managedLocalModel: managed },
      apiKeyHref: '/settings/inference',
      pollMs: 250,
      onchange,
    });
    await user.click(screen.getByText(title));
    const download = await screen.findByRole('button', {
      name: 'Download model',
    });
    expect(download).toBeDisabled();
    expect(managed.change).not.toHaveBeenCalled();
    expect(screen.getByText('Fixture qualified 4B')).toBeInTheDocument();
    expect(screen.getByText(/3.41 GB/)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Read license terms/ }),
    ).toHaveAttribute('href', 'https://example.test/license');
    await user.click(
      screen.getByRole('checkbox', { name: 'I accept the model license' }),
    );
    await user.click(download);
    expect(
      await screen.findByRole('progressbar', {
        name: 'Model download progress',
      }),
    ).toHaveAttribute('value', '1000000000');
    expect(
      screen.getByRole('heading', { name: 'Managed local model' }),
    ).toHaveFocus();
    expect(managed.change).toHaveBeenCalledExactlyOnceWith(
      {
        action: 'download',
        targetId: 'fixture-local',
        revision: 'fixture-r1',
        offer: 'fixture-license-required',
        licenseId: 'Fixture license',
        acceptLicense: true,
      },
      expect.any(AbortSignal),
    );
    expect(
      screen.queryByRole('button', { name: 'Use this local model' }),
    ).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Cancel download' }));
    expect(await screen.findByText('Download cancelled.')).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Retry download' });
    expect(retry).toBeDisabled();
    await user.click(
      screen.getByRole('checkbox', { name: 'I accept the model license' }),
    );
    await user.click(retry);
    expect(await screen.findByRole('progressbar')).toBeInTheDocument();
    current = qualified('ready');
    const use = await screen.findByRole('button', {
      name: 'Use this local model',
    });
    expect(
      screen.getByText('Download verified. The model is ready to use.'),
    ).toBeInTheDocument();
    expect(managed.change).toHaveBeenCalledTimes(3);
    expect(onchange).toHaveBeenLastCalledWith(info, false);
    await user.click(use);
    expect(await screen.findByRole('alert')).not.toHaveTextContent(
      'private error',
    );
    expect(screen.queryByText('Local model connected.')).toBeNull();
    rejectUse = false;
    await user.click(
      screen.getByRole('button', { name: 'Use this local model' }),
    );
    expect(
      await screen.findByText('Local model connected.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(onchange).toHaveBeenLastCalledWith(info, true));
    expect(api.choose).not.toHaveBeenCalled();
    await expectNoA11yViolations(container);
  });

  it('uses the same-origin managed route and explicit typed action body', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json(qualified('ready')),
    );
    const client = createConnectAiClient({
      endpoint: '/api/connect-ai',
      managedLocalModel: true,
      fetch: fetcher,
    });
    const actions = client.managedLocalModel;
    if (!actions) throw new Error('Missing managed model transport');
    const signal = new AbortController().signal;
    await actions.state(signal);
    const request = {
      action: 'use',
      targetId: 'fixture-local',
      offer: 'fixture-ready',
      revision: 'fixture-r1',
    } as const;
    await actions.change(request, signal);
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      '/api/connect-ai/managed-local-model',
      expect.objectContaining({
        method: 'GET',
        credentials: 'same-origin',
        signal,
      }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      '/api/connect-ai/managed-local-model',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(request),
        credentials: 'same-origin',
        signal,
      }),
    );
  });
});

describe.each([
  'onboarding',
  'settings',
] as const)('Connect AI %s', (variant) => {
  it('offers vendor installs, ChatGPT and the existing API-key settings; accessible with legal notes', async () => {
    const info = state();
    const api = client(info);
    const { container } = render(ConnectAi, {
      props: { client: api, apiKeyHref: '/settings/inference', variant },
    });
    expect(
      await screen.findByRole('link', { name: /How to install Claude Code/ }),
    ).toHaveAttribute('href', info.tools[0].installUrl);
    expect(
      screen.getByRole('link', { name: /How to install Codex/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Sign in with ChatGPT' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Save an API key' }),
    ).toHaveAttribute('href', '/settings/inference');
    expect(
      screen.getByText(/In-app Claude subscription login is not offered/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Preview limitations apply/ }),
    ).toHaveAttribute('rel', 'noopener noreferrer');
    await expectNoA11yViolations(container);
  });
});

it('starts the installed CLI vendor login and polls, then lets the user select the signed-in engine', async () => {
  const user = userEvent.setup();
  const info = state();
  info.tools[1].installed = true;
  const api = client(info);
  const onchange = vi.fn();
  vi.mocked(api.connect).mockImplementation(async () => {
    info.tools[1].login = 'running';
  });
  render(ConnectAi, {
    props: { client: api, apiKeyHref: '/settings', pollMs: 250, onchange },
  });
  await user.click(
    await screen.findByRole('button', { name: 'Sign in with Codex' }),
  );
  expect(api.connect).toHaveBeenCalledWith('codex', expect.any(AbortSignal));
  expect(
    await screen.findByRole('button', { name: 'Waiting for sign-in…' }),
  ).toBeDisabled();
  info.tools[1].signedIn = true;
  info.tools[1].ready = true;
  info.tools[1].login = 'finished';
  // A refreshed status is a new server snapshot, not a mutated browser credential.
  vi.mocked(api.state).mockImplementation(async () => structuredClone(info));
  await user.click(await screen.findByRole('button', { name: 'Use my Codex' }));
  expect(api.connect).toHaveBeenCalledTimes(2);
  info.engine = 'codex';
  info.configured = true;
  window.dispatchEvent(new Event('focus'));
  await waitFor(() =>
    expect(onchange).toHaveBeenLastCalledWith(
      expect.objectContaining({ engine: 'codex' }),
      true,
    ),
  );
  expect(await screen.findByText('In use')).toBeInTheDocument();
});

it('selects a saved API key without handling it in the component', async () => {
  const user = userEvent.setup();
  const info = state();
  info.apiReady = true;
  const api = client(info);
  render(ConnectAi, { props: { client: api, apiKeyHref: '/settings' } });
  await user.click(
    await screen.findByRole('button', { name: 'Use my API key' }),
  );
  expect(api.choose).toHaveBeenCalledWith('api', expect.any(AbortSignal));
  expect(screen.getByText('An API key is configured.')).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});

it.each([
  undefined,
  'compact',
] as const)('names keyless Ollama and selects it only on click (%s)', async (presentation) => {
  const user = userEvent.setup();
  const info = {
    ...state(),
    apiReady: true,
    apiLocalProvider: 'ollama' as const,
    apiLocalRevision: '1'.repeat(64),
  };
  const api = client(info);
  render(ConnectAi, {
    props: { client: api, apiKeyHref: '/settings', presentation },
  });
  const use = await screen.findByRole('button', { name: 'Use Ollama' });
  expect(
    screen.getByText('Ollama is configured on this computer.'),
  ).toBeInTheDocument();
  expect(
    screen.queryByText('An API key is configured.'),
  ).not.toBeInTheDocument();
  expect(api.choose).not.toHaveBeenCalled();
  await user.click(use);
  expect(api.choose).toHaveBeenCalledWith(
    'api',
    expect.any(AbortSignal),
    info.apiLocalRevision,
  );
});

it('starts ChatGPT, shows only its validated link, selects a signed-in account and signs out', async () => {
  const user = userEvent.setup();
  const info = state();
  const api = client(info);
  vi.mocked(api.startChatGPT).mockImplementation(async () => {
    info.chatgpt.signingIn = true;
    return { authorizationUrl: 'https://auth.openai.com/authorize?state=test' };
  });
  vi.mocked(api.state).mockImplementation(async () => structuredClone(info));
  render(ConnectAi, {
    props: { client: api, apiKeyHref: '/settings', pollMs: 250 },
  });
  await user.click(
    await screen.findByRole('button', { name: 'Sign in with ChatGPT' }),
  );
  expect(
    await screen.findByRole('link', { name: /Open the ChatGPT sign-in page/ }),
  ).toHaveAttribute('target', '_blank');
  info.chatgpt = { signedIn: true, signingIn: false };
  window.dispatchEvent(new Event('focus'));
  await user.click(
    await screen.findByRole('button', { name: 'Use my ChatGPT' }),
  );
  expect(api.choose).toHaveBeenCalledWith('chatgpt', expect.any(AbortSignal));
  await user.click(screen.getByRole('button', { name: 'Sign out of ChatGPT' }));
  expect(api.signOutChatGPT).toHaveBeenCalledOnce();
});

it('shows fixed errors and offers a retry without rendering upstream tokens', async () => {
  const api = client(state());
  vi.mocked(api.state).mockRejectedValueOnce(new Error('sk-never-display'));
  render(ConnectAi, { props: { client: api, apiKeyHref: '/settings' } });
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not connect AI.',
  );
  expect(document.body.textContent).not.toContain('sk-never-display');
  await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
  expect(await screen.findByText('Nothing connected yet.')).toBeInTheDocument();
});

it('refuses a foreign ChatGPT link and aborts outstanding requests on unmount', async () => {
  const api = client(state());
  vi.mocked(api.startChatGPT).mockResolvedValue({
    authorizationUrl: 'https://evil.test/token',
  });
  const { unmount } = render(ConnectAi, {
    props: { client: api, apiKeyHref: '/settings' },
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'Sign in with ChatGPT' }),
  );
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(
    screen.queryByRole('link', { name: /Open the ChatGPT/ }),
  ).not.toBeInTheDocument();
  const signal = vi.mocked(api.state).mock.calls[0][0]!;
  unmount();
  expect(signal.aborted).toBe(true);
});

it('renders known sign-in failures and unknown CLI status using translated fixed text', async () => {
  const info = state();
  info.tools[1].installed = true;
  info.tools[1].signedIn = null;
  info.chatgpt.error = { code: 'timed_out' };
  render(ConnectAi, {
    props: { client: client(info), apiKeyHref: '/settings' },
  });
  expect(
    await screen.findByText('Installed, but it did not answer.'),
  ).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Sign-in did not finish.',
  );
  expect(
    screen.getByRole('button', { name: 'Check again' }),
  ).toBeInTheDocument();
});

it('waits for the initial status request before signing in, so a stale snapshot cannot hide polling', async () => {
  const info = state();
  const api = client(info);
  let resolveStatus!: (value: ConnectAiState) => void;
  vi.mocked(api.state).mockReturnValueOnce(
    new Promise((resolve) => {
      resolveStatus = resolve;
    }),
  );
  vi.mocked(api.state).mockImplementation(async () => structuredClone(info));
  vi.mocked(api.startChatGPT).mockImplementation(async () => {
    info.chatgpt.signingIn = true;
    return {};
  });
  render(ConnectAi, {
    props: {
      client: api,
      initialState: info,
      apiKeyHref: '/settings',
      pollMs: 250,
    },
  });
  await userEvent.click(
    screen.getByRole('button', { name: 'Sign in with ChatGPT' }),
  );
  expect(api.startChatGPT).not.toHaveBeenCalled();
  resolveStatus(structuredClone(info));
  await waitFor(() => expect(api.startChatGPT).toHaveBeenCalledOnce());
  expect(
    await screen.findByRole('button', { name: 'Waiting for sign-in…' }),
  ).toBeDisabled();
  const before = vi.mocked(api.state).mock.calls.length;
  await waitFor(() =>
    expect(vi.mocked(api.state).mock.calls.length).toBeGreaterThan(before),
  );
});

it('compact hosts offer Codex after ChatGPT and retain and the optional ChatGPT model preference', async () => {
  const info = state();
  info.chatgpt = {
    signedIn: true,
    signingIn: false,
    account: { label: 'owner@example.test' },
  };
  info.engine = 'chatgpt';
  info.configured = true;
  const api = client(info);
  api.modelState = vi.fn(async () => ({
    model: null,
    models: [{ id: 'test-model', label: 'Test model' }],
  }));
  api.chooseModel = vi.fn(async () => {});
  const user = userEvent.setup();
  const { container } = render(ConnectAi, {
    props: {
      client: api,
      apiKeyHref: '/settings/inference',
      variant: 'settings',
      presentation: 'compact',
    },
  });
  expect(
    await screen.findByText('Signed in as owner@example.test.'),
  ).toBeInTheDocument();
  expect(container.querySelector('details')).toBeNull();
  expect(container.textContent).toContain('Codex');
  const select = await screen.findByRole('combobox', { name: 'Model' });
  await user.selectOptions(select, 'test-model');
  expect(api.chooseModel).toHaveBeenCalledExactlyOnceWith(
    'test-model',
    expect.any(AbortSignal),
  );
  expect(await screen.findByText('Model saved.')).toBeInTheDocument();
});

it('compact hosts select a CLI after the vendor login finishes, including immediate completion', async () => {
  const info = state();
  info.tools[0].installed = true;
  const api = client(info);
  vi.mocked(api.state).mockImplementation(async () => structuredClone(info));
  vi.mocked(api.connect).mockImplementation(async () => {
    info.tools[0].signedIn = true;
    info.tools[0].ready = true;
    info.tools[0].login = 'finished';
    if (vi.mocked(api.connect).mock.calls.length === 2) {
      info.engine = 'claude-code';
      info.configured = true;
    }
  });
  render(ConnectAi, {
    props: { client: api, apiKeyHref: '/settings', presentation: 'compact' },
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'Sign in with Claude Code' }),
  );
  expect(await screen.findByText('In use')).toBeInTheDocument();
  expect(api.connect).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Codex')).toBeInTheDocument();
});

it('compact hosts project their established safe errors without exposing the upstream exception', async () => {
  const info = state();
  info.tools[0].installed = true;
  const api = client(info);
  vi.mocked(api.connect).mockRejectedValue(new Error('private upstream text'));
  api.errorMessage = vi.fn(() => 'Claude Code did not answer. Try again.');
  render(ConnectAi, {
    props: { client: api, apiKeyHref: '/settings', presentation: 'compact' },
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'Sign in with Claude Code' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Claude Code did not answer. Try again.',
  );
  expect(screen.queryByText('private upstream text')).toBeNull();
});

it('compact hosts preserve the missing-tool outcome when a CLI disappears after status', async () => {
  const info = state();
  info.tools[0].installed = true;
  const api = client(info);
  api.connectOutcome = vi.fn(async () => ({ result: 'missing' as const }));
  render(ConnectAi, {
    props: { client: api, apiKeyHref: '/settings', presentation: 'compact' },
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'Sign in with Claude Code' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Claude Code is not installed.',
  );
  expect(api.connect).not.toHaveBeenCalled();
});

it.each([
  undefined,
  'compact',
] as const)('orders the OpenAI plan before the CLI alternative in %s presentation', async (presentation) => {
  const info = state();
  const { container } = render(ConnectAi, {
    props: { client: client(info), apiKeyHref: '/settings', presentation },
  });
  await screen.findByText('ChatGPT');
  const rows = [...container.querySelectorAll('li')].map(
    (row) => row.textContent ?? '',
  );
  expect(rows.findIndex((row) => row.includes('Claude Code'))).toBeLessThan(
    rows.findIndex((row) => row.includes('ChatGPT')),
  );
  expect(rows.findIndex((row) => row.includes('ChatGPT'))).toBeLessThan(
    rows.findIndex((row) => row.includes('Codex')),
  );
  expect(container.textContent).toContain(
    'Recommended for using your OpenAI plan',
  );
  expect(container.textContent).toContain(
    'An alternative if you already use the Codex CLI.',
  );
});

it.each([
  undefined,
  'compact',
] as const)('keeps an engine-selection failure visible after refresh in %s', async (presentation) => {
  const info = state();
  info.chatgpt.signedIn = true;
  const api = client(info);
  vi.mocked(api.choose).mockRejectedValue(new Error('403 secret-body'));
  render(ConnectAi, {
    client: api,
    presentation,
    apiKeyHref: '/settings',
    pollMs: 250,
  });
  await userEvent.click(
    await screen.findByRole('button', { name: /Use (my )?ChatGPT/ }),
  );
  expect(await screen.findByRole('alert')).not.toHaveTextContent('secret-body');
  window.dispatchEvent(new Event('focus'));
  await waitFor(() => expect(api.state).toHaveBeenCalledTimes(2));
  expect(screen.getByRole('alert')).toBeVisible();
});

it.each([
  undefined,
  'compact',
] as const)('recovers the pending ChatGPT link after reload, inside its card, with expiry and Cancel in %s', async (presentation) => {
  const info = state();
  info.chatgpt.signingIn = true;
  const api = client(info);
  const cancelled = vi.fn(async () => {
    info.chatgpt.signingIn = false;
  });
  api.cancelChatGPT = cancelled;
  vi.mocked(api.state).mockImplementation(async () => structuredClone(info));
  vi.mocked(api.startChatGPT).mockResolvedValue({
    authorizationUrl: new URL('/authorize', 'https://auth.openai.com').href,
  });
  render(ConnectAi, {
    client: api,
    presentation,
    initialState: info,
    apiKeyHref: '/settings',
  });
  const link = await screen.findByRole('link', {
    name: /Open the ChatGPT sign-in page/,
  });
  expect(link.closest('li')).toHaveTextContent('ChatGPT');
  expect(link.closest('li')).toHaveTextContent('Waiting for sign-in');
  expect(link.closest('li')).toHaveTextContent('expires in ten minutes');
  await userEvent.click(screen.getByRole('button', { name: 'Cancel sign-in' }));
  expect(cancelled).toHaveBeenCalledOnce();
  await waitFor(() =>
    expect(
      screen.queryByRole('link', { name: /Open the ChatGPT sign-in page/ }),
    ).toBeNull(),
  );
});

describe.each([
  undefined,
  'compact',
] as const)('a hosted deployment in %s presentation', (presentation) => {
  it('offers only the owner’s own API key: no ChatGPT row, no ChatGPT preview note, no CLI', async () => {
    const info: ConnectAiState = {
      engine: 'api',
      configured: false,
      apiReady: false,
      hosted: true,
      chatgpt: { signedIn: false, signingIn: false },
      tools: [],
    };
    const { container } = render(ConnectAi, {
      client: client(info),
      presentation,
      apiKeyHref: '/settings/inference',
      initialState: info,
    });
    await waitFor(() =>
      expect(
        container.querySelector(
          'a[href="/settings/inference"], [href="/settings/inference"]',
        ),
      ).not.toBeNull(),
    );
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/ChatGPT/);
    expect(text).not.toMatch(/Claude Code|Codex/);
    expect(container.querySelector('#chatgpt')).toBeNull();
    expect(container.querySelector('a[href*="openai.com/siwc"]')).toBeNull();
  });

  it('still shows ChatGPT on the desktop (hosted unset)', async () => {
    const info = state();
    const { container } = render(ConnectAi, {
      client: client(info),
      presentation,
      apiKeyHref: '/settings/inference',
      initialState: info,
    });
    await waitFor(() =>
      expect(container.querySelector('#chatgpt')).not.toBeNull(),
    );
  });
});

describe('onboarding: ChatGPT, a local model or an API key', () => {
  const servers = [
    {
      id: 'ollama',
      label: 'Ollama',
      address: 'localhost:11434',
      available: true,
    },
    {
      id: 'lemonade',
      label: 'Lemonade',
      address: 'localhost:13305',
      available: false,
    },
  ];
  function simpleClient(info: ConnectAiState, found = servers) {
    const api = client(info);
    api.localServers = vi.fn(async () => ({ servers: found, active: null }));
    api.useLocalServer = vi.fn(async () => {});
    return api;
  }
  const show = (api: ConnectAiClient) =>
    render(ConnectAi, {
      props: {
        client: api,
        apiKeyHref: '/settings/inference?from=welcome',
        presentation: 'compact',
      },
    });

  it('shows only the three choices: no CLI rows, no trust paragraph, no status line', async () => {
    const { container } = show(simpleClient(state()));
    const button = await screen.findByRole('button', {
      name: 'Continue with ChatGPT',
    });
    expect(button).toHaveAttribute('data-oai-siwc-button');
    expect(button.querySelector('svg')).not.toBeNull();
    expect(
      await screen.findByRole('button', { name: /Ollama\s+localhost:11434/ }),
    ).toBeInTheDocument();
    // Only what is detected shows: Lemonade is not running here.
    expect(screen.queryByRole('button', { name: /Lemonade/ })).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Use an API key' }),
    ).toHaveAttribute('href', '/settings/inference?from=welcome');
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/Claude Code|Codex|Nothing connected yet/);
    expect(container.querySelector('details')).toBeNull();
    await expectNoA11yViolations(container);
  });

  it('lets the native compact host disclose installed tools and explicitly choose a saved key', async () => {
    const info = state();
    info.apiReady = true;
    Object.assign(info.tools[0], {
      installed: true,
      signedIn: true,
      ready: true,
    });
    const api = simpleClient(info);
    const { container } = render(ConnectAi, {
      client: api,
      apiKeyHref: '/settings',
      presentation: 'compact',
      additionalProvidersLabel: 'Other installed AI connections',
    });
    expect(
      await screen.findByRole('button', { name: 'Continue with ChatGPT' }),
    ).toBeInTheDocument();
    const disclosure = container.querySelector('details')!;
    expect(disclosure.open).toBe(false);
    expect(disclosure.textContent).toContain('Claude Code');
    expect(disclosure.textContent).not.toContain('Codex');
    expect(api.choose).not.toHaveBeenCalled();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Use my API key' }),
    );
    expect(api.choose).toHaveBeenCalledWith('api', expect.any(AbortSignal));
  });

  it('a local button binds that server', async () => {
    const info = state();
    const api = simpleClient(info);
    const user = userEvent.setup();
    show(api);
    await user.click(
      await screen.findByRole('button', { name: /Ollama\s+localhost:11434/ }),
    );
    expect(api.useLocalServer).toHaveBeenCalledWith(
      'ollama',
      expect.any(AbortSignal),
    );
    expect(await screen.findByText('Using Ollama.')).toBeInTheDocument();
  });

  it('with nothing detected the Local Models section is hidden', async () => {
    show(
      simpleClient(
        state(),
        servers.map((server) => ({ ...server, available: false })),
      ),
    );
    await screen.findByRole('button', { name: 'Continue with ChatGPT' });
    expect(screen.queryByText('Local Models')).toBeNull();
    expect(screen.queryByRole('button', { name: /Ollama/ })).toBeNull();
  });

  it.each([
    true,
    false,
  ])('waits for verified sign-in before reporting readiness (browser opened: %s)', async (opened) => {
    const info = state();
    const api = simpleClient(info);
    const authorizationUrl = 'https://auth.openai.com/fixture';
    vi.mocked(api.state).mockImplementation(async () => structuredClone(info));
    vi.mocked(api.startChatGPT).mockImplementation(async () => {
      info.chatgpt.signingIn = true;
      return opened ? { opened } : { opened, authorizationUrl };
    });
    vi.mocked(api.choose).mockImplementation(async () => {
      info.engine = 'chatgpt';
      info.configured = true;
    });
    const onchange = vi.fn();
    render(ConnectAi, {
      client: api,
      presentation: 'compact',
      apiKeyHref: '/settings',
      onchange,
      pollMs: 250,
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Continue with ChatGPT' }),
    );
    const linkName = /Open the ChatGPT sign-in page/;
    if (opened) {
      expect(
        await screen.findByText(
          /Finish signing in with ChatGPT in your browser/,
        ),
      ).toBeVisible();
      expect(screen.queryByRole('link', { name: linkName })).toBeNull();
    } else {
      expect(
        await screen.findByRole('link', { name: linkName }),
      ).toHaveAttribute('href', authorizationUrl);
      expect(
        await screen.findByText(/Open the ChatGPT sign-in page below/),
      ).toBeVisible();
    }
    expect(api.choose).not.toHaveBeenCalled();
    expect(onchange).toHaveBeenLastCalledWith(info, false);

    info.chatgpt = { signedIn: true, signingIn: false };
    await waitFor(() => expect(onchange).toHaveBeenLastCalledWith(info, true));
    expect(api.choose).toHaveBeenCalledExactlyOnceWith(
      'chatgpt',
      expect.any(AbortSignal),
    );
    expect(screen.queryByRole('link', { name: linkName })).toBeNull();
  });

  it('keeps the full list for a host that cannot list local servers', async () => {
    const api = client(state());
    const { container } = show(api);
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    expect(container.querySelector('[data-oai-siwc-button]')).toBeNull();
  });
});
