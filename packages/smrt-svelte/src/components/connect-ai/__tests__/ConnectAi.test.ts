import { expectNoA11yViolations } from '@happyvertical/smrt-ui/test-support/a11y';
import { render, screen, waitFor, within } from '@testing-library/svelte';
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

afterEach(() => vi.restoreAllMocks());

describe('managed model onboarding', () => {
  const title = 'Download a local model';
  type Availability = NonNullable<ConnectAiManagedModelState['availability']>;
  type State = Availability['readiness']['state'];
  const availability = (
    state: State,
    extra: {
      id?: string;
      label?: string;
      bytes?: number;
      reason?: string;
      phase?: 'runtime' | 'downloading' | 'verifying';
    } = {},
  ): Availability => ({
    target: {
      id: extra.id ?? 'fixture-local',
      label: extra.label ?? 'Fixture qualified 4B',
      kind: 'managed',
    },
    model: {
      revision: 'fixture-r1',
      license: {
        id: 'Fixture license',
        notice: 'https://example.test/license',
      },
      expectedBytes: extra.bytes ?? 3_413_000_000,
    },
    readiness: {
      state,
      ...(extra.reason ? { reason: extra.reason } : {}),
      ...(state === 'installing'
        ? {
            progress: {
              bytesWritten: 1_000_000_000,
              expectedBytes: extra.bytes ?? 3_413_000_000,
              ...(extra.phase ? { phase: extra.phase } : {}),
            },
          }
        : {}),
    },
  });
  /** A legacy single-pack response: no `availabilities`. */
  const qualified = (
    state: State,
    extra: Parameters<typeof availability>[1] = {},
  ): ConnectAiManagedModelState => ({
    availability: availability(state, extra),
    offer: `fixture-${state}`,
    selected: false,
  });
  const pack = (
    id: string,
    label: string,
    bytes: number,
    state: State,
    extra: Partial<
      NonNullable<ConnectAiManagedModelState['availabilities']>[number]
    > & {
      reason?: string;
      phase?: 'runtime' | 'downloading' | 'verifying';
    } = {},
  ): NonNullable<ConnectAiManagedModelState['availabilities']>[number] => {
    const { reason, phase, ...rest } = extra;
    return {
      availability: availability(state, { id, label, bytes, reason, phase }),
      selected: false,
      offer: `${id}-${state}`,
      memory: { requiredBytes: 8 * 1024 ** 3, totalBytes: 32 * 1024 ** 3 },
      disk: { requiredBytes: bytes, freeBytes: 200_000_000_000 },
      ...rest,
    };
  };
  const catalog = (
    packs: NonNullable<ConnectAiManagedModelState['availabilities']>,
  ): ConnectAiManagedModelState => ({
    availability: packs[0].availability,
    ...(packs[0].offer ? { offer: packs[0].offer } : {}),
    selected: packs.some((item) => item.selected),
    availabilities: packs,
  });
  const small = (state: State = 'license-required', extra = {}) =>
    pack('fixture-small', 'Fixture small 2B', 1_500_000_000, state, extra);
  const large = (state: State = 'license-required', extra = {}) =>
    pack('fixture-large', 'Fixture large 8B', 5_200_000_000, state, extra);
  const mount = (
    managed: { state: () => unknown; change: (...args: never[]) => unknown },
    info: ConnectAiState = state(),
    options: Record<string, unknown> = {},
  ) => {
    const api = client(info);
    const view = render(ConnectAi, {
      client: {
        ...api,
        managedLocalModel: managed as ConnectAiClient['managedLocalModel'],
      } as ConnectAiClient,
      apiKeyHref: '/settings/inference',
      screen: 'local',
      pollMs: 250,
      ...options,
    });
    return { api, ...view };
  };

  it.each([
    'desktop-required',
    'qualification-required',
  ] as const)('offers no model and no way past a %s gate, only what is already running', async (blockedReason) => {
    const managed = {
      state: vi.fn(async () => ({
        availability:
          blockedReason === 'qualification-required'
            ? availability('unavailable')
            : null,
        blockedReason,
        selected: false,
      })),
      change: vi.fn(),
    };
    const api = client(state());
    const view = render(ConnectAi, {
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
      screen: 'local',
      apiKeyHref: '/settings/inference',
    });
    expect(
      await screen.findByRole('button', { name: /Use Ollama/ }),
    ).toBeEnabled();
    await waitFor(() => expect(screen.queryByText(title)).toBeNull());
    expect(managed.state).toHaveBeenCalled();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(
      screen.queryByRole('button', { name: /Download|Use this local model/ }),
    ).toBeNull();
    expect(managed.change).not.toHaveBeenCalled();
    expect(api.choose).not.toHaveBeenCalled();
    await expectNoA11yViolations(view.container);
  });

  it.each([
    [
      'runtime',
      'Model download progress',
      /Downloading the software that runs the model first/,
    ],
    ['downloading', 'Model download progress', /Downloading model files/],
    [
      'verifying',
      'Model verification progress',
      /Checking the downloaded files/,
    ],
  ] as const)('shows the %s phase distinctly', async (phase, label, words) => {
    const managed = {
      state: vi.fn(async () => catalog([small('installing', { phase })])),
      change: vi.fn(),
    };
    mount(managed, state());
    const bar = await screen.findByRole('progressbar', { name: label });
    expect(bar).toHaveAttribute('value', '1000000000');
    expect(screen.getByText(words)).toBeVisible();
    expect(screen.getByText('1 GB of 1.5 GB downloaded')).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Cancel download' }),
    ).toBeEnabled();
  });

  it('offers Resume for an interrupted download, still behind the licence acknowledgement', async () => {
    const user = userEvent.setup();
    let current = catalog([large('not-installed', { reason: 'interrupted' })]);
    const managed = {
      state: vi.fn(async () => current),
      change: vi.fn(async () => {
        current = catalog([large('installing', { phase: 'downloading' })]);
        return current;
      }),
    };
    mount(managed, state());
    await screen.findByText('Fixture large 8B');
    expect(
      await screen.findByText(
        'The download was interrupted. Resume to continue where it stopped.',
      ),
    ).toBeVisible();
    const resume = screen.getByRole('button', { name: 'Resume download' });
    expect(resume).toBeDisabled();
    await user.click(
      screen.getByRole('checkbox', { name: 'I accept the model license' }),
    );
    await user.click(resume);
    expect(managed.change).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        action: 'download',
        targetId: 'fixture-large',
        acceptLicense: true,
      }),
      expect.any(AbortSignal),
    );
    expect(await screen.findByRole('progressbar')).toBeInTheDocument();
  });

  it('surfaces a 409 download_in_progress clearly and refreshes the state', async () => {
    const user = userEvent.setup();
    const managed = {
      state: vi.fn(async () => catalog([small(), large()])),
      change: vi.fn(async () => {
        throw Object.assign(new Error('Connect AI request failed.'), {
          code: 'download_in_progress',
        });
      }),
    };
    mount(managed, state());
    await user.click(
      await screen.findByRole('checkbox', {
        name: 'I accept the model license',
      }),
    );
    const calls = managed.state.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Download model' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Another model is already downloading. Wait for it to finish or cancel it, then try again.',
    );
    await waitFor(() =>
      expect(managed.state.mock.calls.length).toBeGreaterThan(calls),
    );
    // Still shown after the refresh.
    expect(screen.getByRole('alert')).toBeVisible();
  });

  it('keeps the previously selected AI shown as selected when a download fails or is cancelled', async () => {
    const user = userEvent.setup();
    const info = state();
    info.engine = 'chatgpt';
    info.configured = true;
    info.chatgpt = { signedIn: true, signingIn: false };
    let current = catalog([small()]);
    const managed = {
      state: vi.fn(async () => current),
      change: vi.fn(async (request: ConnectAiManagedModelAction) => {
        if (request.action === 'download') {
          current = catalog([small('failed')]);
          return current;
        }
        throw new Error('nope');
      }),
    };
    const { api } = mount(managed, info);
    await user.click(
      await screen.findByRole('checkbox', {
        name: 'I accept the model license',
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Download model' }));
    expect(
      await screen.findByText(/The download or verification failed/),
    ).toBeVisible();
    expect(screen.queryByText('Connected')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(
      await screen.findByRole('group', { name: 'ChatGPT' }),
    ).toHaveTextContent('Connected');
    expect(api.choose).not.toHaveBeenCalled();
  });

  it('offers the same card and gating in Settings', async () => {
    const user = userEvent.setup();
    let current = catalog([small(), large()]);
    const managed = {
      state: vi.fn(async () => current),
      change: vi.fn(async () => {
        current = catalog([
          small('installing', { phase: 'downloading' }),
          large(),
        ]);
        return current;
      }),
    };
    const { api, container } = mount(managed, state(), { variant: 'settings' });
    const download = await screen.findByRole('button', {
      name: 'Download model',
    });
    expect(download).toBeDisabled();
    await user.click(
      screen.getByRole('checkbox', { name: 'I accept the model license' }),
    );
    await user.click(download);
    expect(managed.change).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        action: 'download',
        targetId: 'fixture-small',
        acceptLicense: true,
      }),
      expect.any(AbortSignal),
    );
    expect(
      await screen.findByRole('progressbar', {
        name: 'Model download progress',
      }),
    ).toBeVisible();
    expect(api.choose).not.toHaveBeenCalled();
    await expectNoA11yViolations(container);
  });

  it.each([
    'onboarding',
    'settings',
  ] as const)('a hosted deployment never shows or reads a local model (%s)', async (variant) => {
    const info = state();
    info.hosted = true;
    const managed = {
      state: vi.fn(async () => qualified('ready')),
      change: vi.fn(),
    };
    const view = mount(managed, info, { variant });
    // The local screen does not exist there: the choices show instead.
    await screen.findByRole('button', { name: /I have an API key/ });
    expect(managed.state).not.toHaveBeenCalled();
    expect(view.container.textContent).not.toMatch(/model on this computer/i);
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

  it('passes only the fixed download_in_progress code through the transport, never server text', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json(
        { code: 'download_in_progress', message: 'secret path' },
        { status: 409 },
      ),
    );
    const transport = createConnectAiClient({
      endpoint: '/api/connect-ai',
      managedLocalModel: true,
      fetch: fetcher,
    }).managedLocalModel;
    const failure = await transport
      ?.change({
        action: 'use',
        targetId: 'a',
        revision: 'r',
        offer: 'o',
      })
      .catch((error: Error) => error);
    expect(failure).toMatchObject({ code: 'download_in_progress' });
    expect((failure as Error).message).toBe('Connect AI request failed.');
  });
});
