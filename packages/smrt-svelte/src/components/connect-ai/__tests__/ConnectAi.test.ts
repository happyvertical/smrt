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
    // compact rows say "In use"; the card layout says "Connected"
    expect(screen.queryByText('In use')).toBeNull();
    expect(screen.queryByText(/Connected/)).toBeNull();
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
    // compact rows say "In use"; the card layout says "Connected"
    expect(screen.queryByText('In use')).toBeNull();
    expect(screen.queryByText(/Connected/)).toBeNull();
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
    // compact rows say "In use"; the card layout says "Connected"
    expect(screen.queryByText('In use')).toBeNull();
    expect(screen.queryByText(/Connected/)).toBeNull();
    await expectNoA11yViolations(container);
  });
});

afterEach(() => vi.restoreAllMocks());

describe('managed model onboarding', () => {
  const title = 'Download a local model';
  const planned = { label: 'Fixture planned 4B', expectedBytes: 3_413_000_000 };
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
  const open = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: 'Set up local model' }));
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
      pollMs: 250,
      ...options,
    });
    return { api, ...view };
  };

  it.each([
    ['desktop-required', 'Managed downloads require the desktop app.'],
    ['qualification-required', 'Not available on this computer yet.'],
  ] as const)('keeps a visibly disabled %s card in view, with its reason, and no way past the gate', async (blockedReason, explanation) => {
    const info = state();
    const api = client(info);
    const managed = {
      state: vi.fn(async () => ({
        availability:
          blockedReason === 'qualification-required'
            ? availability('unavailable')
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
    expect(await screen.findByText(explanation)).toBeVisible();
    // Read on mount, with no interaction.
    expect(managed.state).toHaveBeenCalled();
    expect(screen.getByText(title)).toBeVisible();
    expect(screen.getByText('Not available')).toBeVisible();
    const toggle = screen.getByRole('button', { name: 'Set up local model' });
    expect(toggle).toHaveAttribute('aria-disabled', 'true');
    expect(toggle).not.toHaveAttribute('aria-expanded');
    expect(toggle).toHaveAccessibleDescription(explanation);
    expect(
      screen.getByText(/Fixture planned 4B \(3.41 GB\)/),
    ).toBeInTheDocument();
    await userEvent.click(toggle);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download model' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Use this local model' }),
    ).toBeNull();
    expect(screen.queryByText('Fixture qualified 4B')).toBeNull();
    expect(
      await screen.findByRole('button', { name: /Use Ollama/ }),
    ).toBeEnabled();
    expect(managed.change).not.toHaveBeenCalled();
    expect(api.choose).not.toHaveBeenCalled();
    await expectNoA11yViolations(container);
  });

  it('shows the card face (name, size, stays-on-this-computer) without any interaction and reads state on mount', async () => {
    const managed = {
      state: vi.fn(async () => qualified('license-required')),
      change: vi.fn(),
    };
    mount(managed, state(), { presentation: 'compact' });
    await screen.findByText('Fixture qualified 4B');
    expect(managed.state).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/3.41 GB/)).toBeVisible();
    expect(
      screen.getByText('Runs on this computer. Your data stays here.'),
    ).toBeVisible();
    const toggle = screen.getByRole('button', { name: 'Set up local model' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(managed.change).not.toHaveBeenCalled();
  });

  it('requires explicit license acceptance, reports progress, and only selects after a separate verified-use action', async () => {
    const user = userEvent.setup();
    const info = state();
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
    const { api, container } = mount(managed, info, { onchange });
    await screen.findByText('Fixture qualified 4B');
    await open(user);
    const download = await screen.findByRole('button', {
      name: 'Download model',
    });
    expect(download).toBeDisabled();
    expect(managed.change).not.toHaveBeenCalled();
    // The privacy and licence disclosure sits above the acknowledgement.
    const privacy = screen.getByText(
      /Workbook contents and prompts stay on this device/,
    );
    const accept = screen.getByRole('checkbox', {
      name: 'I accept the model license',
    });
    expect(
      privacy.compareDocumentPosition(accept) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /Read license terms/ }),
    ).toHaveAttribute('href', 'https://example.test/license');
    await user.click(accept);
    await user.click(download);
    expect(
      await screen.findByRole('progressbar', {
        name: 'Model download progress',
      }),
    ).toHaveAttribute('value', '1000000000');
    expect(
      screen.getByRole('heading', { name: 'Fixture qualified 4B', level: 4 }),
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

  it('lists every model from availabilities with its size and a plain-language suitability', async () => {
    const user = userEvent.setup();
    const managed = {
      state: vi.fn(async () =>
        catalog([
          small(),
          pack('fixture-xl', 'Fixture xl 32B', 20_000_000_000, 'incompatible', {
            blockedReason: 'insufficient-memory',
            memory: {
              requiredBytes: 48 * 1024 ** 3,
              totalBytes: 16 * 1024 ** 3,
            },
            offer: undefined,
          }),
          pack(
            'fixture-big',
            'Fixture big 70B',
            40_000_000_000,
            'insufficient-disk',
            {
              blockedReason: 'insufficient-disk',
              disk: {
                requiredBytes: 40_000_000_000,
                freeBytes: 12_500_000_000,
              },
              offer: undefined,
            },
          ),
          pack(
            'fixture-os',
            'Fixture legacy 3B',
            2_000_000_000,
            'incompatible',
            {
              blockedReason: 'unsupported-platform',
              offer: undefined,
            },
          ),
          pack(
            'fixture-q',
            'Fixture pending 4B',
            3_000_000_000,
            'unavailable',
            {
              blockedReason: 'qualification-required',
              offer: undefined,
            },
          ),
          pack('fixture-u', 'Fixture odd 1B', 1_000_000_000, 'unavailable', {
            blockedReason: 'unavailable',
            offer: undefined,
          }),
        ]),
      ),
      change: vi.fn(),
    };
    const { container } = mount(managed, state(), { presentation: 'compact' });
    await screen.findByText('Choose from 6 models.');
    await open(user);
    const group = await screen.findByRole('group', { name: 'Models' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((radio) => radio.getAttribute('value'))).toEqual([
      'fixture-small',
      'fixture-xl',
      'fixture-big',
      'fixture-os',
      'fixture-q',
      'fixture-u',
    ]);
    expect(radios[0]).toBeChecked();
    expect(
      within(group).getByRole('radio', { name: /Fixture small 2B · 1.5 GB/ }),
    ).toHaveAccessibleDescription(
      'Runs on this computer: needs 8 GB of memory (you have 32 GB) and 1.5 GB of disk space (200 GB free).',
    );
    const reason = (name: RegExp) =>
      within(group)
        .getByRole('radio', { name })
        .getAttribute('aria-describedby');
    const sentence = (name: RegExp) =>
      document.getElementById(reason(name) ?? '')?.textContent;
    expect(sentence(/Fixture xl/)).toBe(
      'Too large for this computer: needs about 48 GB of memory; it has 16 GB.',
    );
    expect(sentence(/Fixture big/)).toBe(
      'Needs 40 GB of free disk space; 12.5 GB is free.',
    );
    expect(sentence(/Fixture legacy/)).toBe(
      "This computer's hardware or system is not supported.",
    );
    expect(sentence(/Fixture pending/)).toBe(
      'Not available on this computer yet.',
    );
    expect(sentence(/Fixture odd/)).toBe(
      'Not available on this computer right now.',
    );
    // A blocked model offers no way to download, and says why in the panel too.
    await user.click(within(group).getByRole('radio', { name: /Fixture xl/ }));
    expect(
      await screen.findByRole('heading', { name: 'Fixture xl 32B', level: 4 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download model' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(managed.change).not.toHaveBeenCalled();
    await expectNoA11yViolations(container);
  });

  it('says how well each model fits and names the runtime the download fetches first', async () => {
    const user = userEvent.setup();
    const GiB = 1024 ** 3;
    const fit = (
      verdict: 'comfortable' | 'tight',
      extra: Record<string, unknown> = {},
    ) => ({
      verdict,
      estimatedBytes: 5 * GiB,
      requiredBytes: 8 * GiB,
      availableFloorBytes: 2 * GiB,
      contextTokens: 8192,
      totalMemoryBytes: 16 * GiB,
      availableMemoryBytes: 10 * GiB,
      freeDiskBytes: 200_000_000_000,
      requiredDiskBytes: 1_500_000_000,
      ...extra,
    });
    const runtime = {
      label: 'Fixture runtime b1',
      license: { id: 'MIT', notice: 'https://example.test/runtime-license' },
      expectedBytes: 17_000_000,
    };
    const first = small('license-required', {
      fit: fit('comfortable', { verified: true }),
    });
    first.availability = { ...first.availability, runtime };
    const managed = {
      state: vi.fn(async () =>
        catalog([
          first,
          large('license-required', {
            fit: fit('tight', { requiredBytes: 12 * GiB }),
          }),
        ]),
      ),
      change: vi.fn(),
    };
    const { container } = mount(managed, state(), {
      presentation: 'compact',
    });
    await screen.findByText('Choose from 2 models.');
    await open(user);
    const group = await screen.findByRole('group', { name: 'Models' });
    // The size includes the runtime fetched first.
    expect(
      within(group).getByRole('radio', { name: /Fixture small 2B · 1.52 GB/ }),
    ).toHaveAccessibleDescription(
      'Fits comfortably: needs about 8 GB of memory (this computer has 16 GB) and 1.5 GB of disk space (200 GB free). Tested on this kind of computer.',
    );
    expect(
      within(group).getByRole('radio', { name: /Fixture large 8B/ }),
    ).toHaveAccessibleDescription(
      'Will be tight: needs about 12 GB of memory and this computer has 16 GB. Other apps may slow down while it runs.',
    );
    expect(
      screen.getByText(
        /Also downloads Fixture runtime b1 \(17 MB\) to run it. License: MIT./,
      ),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: /Read runtime license terms/ }),
    ).toHaveAttribute('href', 'https://example.test/runtime-license');
    expect(
      screen.getByRole('checkbox', {
        name: 'I accept the model and runtime licenses',
      }),
    ).toBeEnabled();
    await expectNoA11yViolations(container);
  });

  it('keeps the card openable when the default model does not fit but a smaller one does', async () => {
    const user = userEvent.setup();
    const managed = {
      state: vi.fn(async () =>
        catalog([
          pack('fixture-xl', 'Fixture xl 32B', 20_000_000_000, 'incompatible', {
            blockedReason: 'insufficient-memory',
            offer: undefined,
          }),
          small(),
        ]),
      ),
      change: vi.fn(),
    };
    mount(managed, state(), { presentation: 'compact' });
    const toggle = await screen.findByRole('button', {
      name: 'Set up local model',
    });
    expect(toggle).not.toHaveAttribute('aria-disabled');
    await user.click(toggle);
    // The model that fits is the one in view.
    expect(
      await screen.findByRole('heading', {
        name: 'Fixture small 2B',
        level: 4,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Download model' }),
    ).toBeDisabled();
  });

  it('says plainly that no model fits when every pack is blocked by hardware', async () => {
    const managed = {
      state: vi.fn(async () =>
        catalog([
          pack('fixture-xl', 'Fixture xl 32B', 20_000_000_000, 'incompatible', {
            blockedReason: 'insufficient-memory',
            offer: undefined,
          }),
        ]),
      ),
      change: vi.fn(),
    };
    mount(managed, state(), { presentation: 'compact' });
    expect(
      await screen.findByText('No model fits this computer right now.'),
    ).toBeVisible();
    expect(screen.queryByText(/stays here/)).toBeNull();
  });

  it('names a missing runtime instead of saying no model fits', async () => {
    const managed = {
      state: vi.fn(async () =>
        catalog([
          pack(
            'fixture-small',
            'Fixture small 2B',
            1_500_000_000,
            'unavailable',
            {
              blockedReason: 'runtime-unavailable',
              reason: 'runtime-unavailable',
              offer: undefined,
            },
          ),
          pack('fixture-xl', 'Fixture xl 32B', 20_000_000_000, 'incompatible', {
            blockedReason: 'insufficient-memory',
            offer: undefined,
          }),
        ]),
      ),
      change: vi.fn(),
    };
    mount(managed, state(), { presentation: 'compact' });
    expect(
      await screen.findByText(
        'The local model runtime is missing or could not be verified.',
      ),
    ).toBeVisible();
    expect(
      screen.queryByText('No model fits this computer right now.'),
    ).toBeNull();
  });

  it('says when free memory could not be checked, not that memory is short', async () => {
    const managed = {
      state: vi.fn(async () =>
        catalog([
          small('unavailable', {
            blockedReason: 'memory-unreadable',
            reason: 'memory-unreadable',
            offer: undefined,
          }),
        ]),
      ),
      change: vi.fn(),
    };
    mount(managed, state(), { presentation: 'compact' });
    expect(
      await screen.findByText(
        "Could not check this computer's free memory. Check again in a moment.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Close some apps/)).toBeNull();
  });

  it('calls a momentary memory shortage what it is and lets the owner check again', async () => {
    const user = userEvent.setup();
    let current = catalog([
      small('unavailable', {
        blockedReason: 'insufficient-memory',
        reason: 'insufficient-memory',
        offer: undefined,
      }),
    ]);
    const managed = { state: vi.fn(async () => current), change: vi.fn() };
    const { container } = mount(managed, state(), { presentation: 'compact' });
    const busy =
      'Not enough free memory right now. Close some apps, then check again.';
    expect(await screen.findByText(busy)).toBeVisible();
    expect(screen.queryByText(/this computer has/)).toBeNull();
    await open(user);
    expect(
      await screen.findByRole('heading', {
        name: 'Fixture small 2B',
        level: 4,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download model' })).toBeNull();
    current = catalog([small()]);
    const calls = managed.state.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    await vi.waitFor(() =>
      expect(managed.state.mock.calls.length).toBeGreaterThan(calls),
    );
    expect(
      await screen.findByRole('button', { name: 'Download model' }),
    ).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('gates the download on the licence of the model being viewed, per model', async () => {
    const user = userEvent.setup();
    let current = catalog([small(), large()]);
    const managed = {
      state: vi.fn(async () => current),
      change: vi.fn(async (request: ConnectAiManagedModelAction) => {
        current = catalog([small(), large('installing')]);
        return current;
      }),
    };
    mount(managed, state(), { presentation: 'compact' });
    await screen.findByText('Choose from 2 models.');
    await open(user);
    await user.click(
      await screen.findByRole('checkbox', {
        name: 'I accept the model license',
      }),
    );
    expect(
      screen.getByRole('button', { name: 'Download model' }),
    ).toBeEnabled();
    // The other model is a different offer and a different licence decision.
    await user.click(screen.getByRole('radio', { name: /Fixture large 8B/ }));
    expect(
      screen.getByRole('checkbox', { name: 'I accept the model license' }),
    ).not.toBeChecked();
    expect(
      screen.getByRole('button', { name: 'Download model' }),
    ).toBeDisabled();
    await user.click(
      screen.getByRole('checkbox', { name: 'I accept the model license' }),
    );
    await user.click(screen.getByRole('button', { name: 'Download model' }));
    expect(managed.change).toHaveBeenCalledExactlyOnceWith(
      {
        action: 'download',
        targetId: 'fixture-large',
        revision: 'fixture-r1',
        offer: 'fixture-large-license-required',
        licenseId: 'Fixture license',
        acceptLicense: true,
      },
      expect.any(AbortSignal),
    );
  });

  it('allows one download at a time: other models wait while one transfers', async () => {
    const user = userEvent.setup();
    const managed = {
      state: vi.fn(async () => catalog([small(), large('installing')])),
      change: vi.fn(),
    };
    mount(managed, state(), { presentation: 'compact' });
    // A download in progress opens the card so its progress is seen.
    expect(
      await screen.findByRole('progressbar', {
        name: 'Model download progress',
      }),
    ).toBeVisible();
    await user.click(screen.getByRole('radio', { name: /Fixture small 2B/ }));
    await user.click(
      screen.getByRole('checkbox', { name: 'I accept the model license' }),
    );
    expect(
      screen.getByRole('button', { name: 'Download model' }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        'Another model is downloading. Wait for it to finish or cancel it first.',
      ),
    ).toBeVisible();
  });

  it.each([
    [
      'runtime',
      'Model download progress',
      /Downloading the local model runtime first/,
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
    mount(managed, state(), { presentation: 'compact' });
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
    mount(managed, state(), { presentation: 'compact' });
    await screen.findByText('Fixture large 8B');
    await open(user);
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
    mount(managed, state(), { presentation: 'compact' });
    await screen.findByText('Choose from 2 models.');
    await open(user);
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
    const api = client(info);
    api.localServers = vi.fn(async () => ({ servers: [], active: null }));
    render(ConnectAi, {
      client: { ...api, managedLocalModel: managed },
      apiKeyHref: '/settings/inference',
      presentation: 'compact',
    });
    const chatgpt = async () =>
      within(
        (await screen.findByRole('heading', { name: 'ChatGPT' })).closest(
          '[role="group"]',
        ) as HTMLElement,
      );
    expect((await chatgpt()).getByText('Connected')).toBeVisible();
    await open(user);
    await user.click(
      await screen.findByRole('checkbox', {
        name: 'I accept the model license',
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Download model' }));
    expect(
      await screen.findByText(/The download or verification failed/),
    ).toBeVisible();
    expect((await chatgpt()).getByText('Connected')).toBeVisible();
    const local = screen
      .getByRole('heading', { name: title })
      .closest('[role="group"]') as HTMLElement;
    expect(within(local).queryByText('Connected')).toBeNull();
    expect(api.choose).not.toHaveBeenCalled();
  });

  it('shows the managed card in the full presentation too, never collapsed', async () => {
    const managed = {
      state: vi.fn(async () => qualified('license-required')),
      change: vi.fn(),
    };
    mount(managed);
    expect(
      await screen.findByRole('heading', {
        name: 'On this computer',
        level: 2,
      }),
    ).toBeVisible();
    expect(await screen.findByText('Fixture qualified 4B')).toBeVisible();
    expect(document.querySelector('details')).toBeNull();
  });

  it.each([
    [undefined, 'full'],
    ['compact', 'compact'],
  ] as const)('offers the same card, gating and behaviour in the settings variant (%s presentation)', async (presentation) => {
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
    const { api, container } = mount(managed, state(), {
      variant: 'settings',
      ...(presentation ? { presentation } : {}),
    });
    expect(
      await screen.findByRole('heading', {
        name: 'On this computer',
        level: 2,
      }),
    ).toBeVisible();
    // Read on mount, shown without opening anything, never a disclosure.
    expect(managed.state).toHaveBeenCalled();
    expect(await screen.findByText('Choose from 2 models.')).toBeVisible();
    expect(container.querySelector('details')).toBeNull();
    await open(user);
    const download = screen.getByRole('button', { name: 'Download model' });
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
    'desktop-required',
    'qualification-required',
  ] as const)('settings shows a disabled %s card, never a way to proceed', async (blockedReason) => {
    const managed = {
      state: vi.fn(async () => ({
        availability: null,
        blockedReason,
        selected: false,
      })),
      change: vi.fn(),
    };
    mount(managed, state(), { variant: 'settings', presentation: 'compact' });
    const toggle = await screen.findByRole('button', {
      name: 'Set up local model',
    });
    expect(toggle).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(toggle);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(
      screen.queryByRole('button', { name: /Download|Use this local model/ }),
    ).toBeNull();
    expect(managed.change).not.toHaveBeenCalled();
  });

  it('settings on a hosted deployment shows nothing about a local model and never reads it', async () => {
    const info = state();
    info.hosted = true;
    const managed = {
      state: vi.fn(async () => qualified('ready')),
      change: vi.fn(),
    };
    const view = mount(managed, info, {
      variant: 'settings',
      presentation: 'compact',
    });
    await screen.findByText('Nothing connected yet.');
    expect(managed.state).not.toHaveBeenCalled();
    expect(view.container.textContent).not.toMatch(/local model/i);
    expect(
      screen.queryByRole('heading', { name: 'On this computer' }),
    ).toBeNull();
  });

  it('offers no managed card on a hosted deployment, and never reads it', async () => {
    const info = state();
    info.hosted = true;
    const managed = {
      state: vi.fn(async () => qualified('ready')),
      change: vi.fn(),
    };
    const view = mount(managed, info, { presentation: 'compact' });
    await screen.findByText('Nothing connected yet.');
    expect(screen.queryByText(title)).toBeNull();
    expect(managed.state).not.toHaveBeenCalled();
    expect(view.container.textContent).not.toMatch(/local model/i);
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
  expect(await screen.findByText(/Connected/)).toBeInTheDocument();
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

it('says "Connected", not "In use", on the compact settings API row', async () => {
  const info = { ...state(), apiReady: true, engine: 'api' as const };
  render(ConnectAi, {
    props: {
      client: client(info),
      apiKeyHref: '/settings',
      presentation: 'compact',
      variant: 'settings',
    },
  });
  expect(await screen.findByText('Connected')).toBeInTheDocument();
  expect(screen.queryByText('In use')).toBeNull();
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
      await screen.findByRole('button', { name: 'Use Ollama' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/localhost:11434/)).toBeVisible();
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

  it('keeps the plain onboarding step free of the Other tools group and the extra Use my API key button when the host names no group', async () => {
    const info = state();
    info.apiReady = true;
    Object.assign(info.tools[0], {
      installed: true,
      signedIn: true,
      ready: true,
    });
    const { container } = show(simpleClient(info));
    await screen.findByRole('button', { name: 'Continue with ChatGPT' });
    expect(container.querySelector('details')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use my API key' })).toBeNull();
    // The way to the key form stays.
    expect(screen.getByRole('link', { name: 'Use an API key' })).toBeVisible();
  });

  it('keeps the settings variant on the full tool list, whether or not a group label is passed', async () => {
    for (const additionalProvidersLabel of [undefined, 'Other tools']) {
      const info = state();
      info.apiReady = true;
      Object.assign(info.tools[0], {
        installed: true,
        signedIn: true,
        ready: true,
      });
      const { container, unmount } = render(ConnectAi, {
        client: simpleClient(info),
        apiKeyHref: '/settings/inference',
        presentation: 'compact',
        variant: 'settings',
        additionalProvidersLabel,
      });
      await screen.findByRole('button', { name: /Use Claude Code/ });
      expect(container.querySelector('details')).toBeNull();
      expect(container.querySelector('.smrt-connect-ai__simple')).toBeNull();
      unmount();
    }
  });

  it('groups the choices under real headings in order, as cards with consistent status', async () => {
    const info = state();
    info.apiReady = true;
    info.engine = 'api';
    info.configured = true;
    Object.assign(info.tools[0], {
      installed: true,
      signedIn: true,
      ready: true,
    });
    const api = simpleClient(info);
    api.managedLocalModel = {
      state: vi.fn(async () => ({
        availability: null,
        blockedReason: 'desktop-required' as const,
        selected: false,
      })),
      change: vi.fn(),
    };
    const { container } = render(ConnectAi, {
      client: api,
      apiKeyHref: '/settings/inference',
      presentation: 'compact',
      additionalProvidersLabel: 'Other tools',
    });
    await screen.findByRole('button', { name: 'Continue with ChatGPT' });
    const headings = screen
      .getAllByRole('heading', { level: 2 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual(['Sign in', 'On this computer', 'Your own key']);
    // Cards inside each group, in the documented order.
    const titles = screen
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);
    expect(titles).toEqual([
      'ChatGPT',
      'Download a local model',
      'Ollama',
      'API key',
    ]);
    const regionNames = screen
      .getAllByRole('region')
      .map((r) => r.getAttribute('aria-labelledby'));
    expect(regionNames.length).toBe(3);
    // The API-key card shows the same Connected status; others do not.
    const key = screen
      .getByRole('heading', { name: 'API key' })
      .closest('[role="group"]') as HTMLElement;
    expect(within(key).getByText('Connected')).toBeVisible();
    expect(
      within(
        screen
          .getByRole('heading', { name: 'ChatGPT' })
          .closest('[role="group"]') as HTMLElement,
      ).queryByText('Connected'),
    ).toBeNull();
    // Other tools is the only collapsed part.
    const collapsed = container.querySelectorAll('details');
    expect(collapsed).toHaveLength(1);
    expect(collapsed[0].open).toBe(false);
    expect(collapsed[0].textContent).toContain('Claude Code');
    expect(collapsed[0].textContent).not.toContain('Download a local model');
    expect(
      screen.getByRole('link', { name: 'Use an API key' }),
    ).toHaveAttribute('href', '/settings/inference');
    await expectNoA11yViolations(container);
  });

  it('a local button binds that server', async () => {
    const info = state();
    const api = simpleClient(info);
    const user = userEvent.setup();
    show(api);
    await user.click(await screen.findByRole('button', { name: 'Use Ollama' }));
    expect(api.useLocalServer).toHaveBeenCalledWith(
      'ollama',
      expect.any(AbortSignal),
    );
    expect(await screen.findByText('Using Ollama.')).toBeInTheDocument();
  });

  it('with nothing detected and no managed model the On this computer section is hidden', async () => {
    show(
      simpleClient(
        state(),
        servers.map((server) => ({ ...server, available: false })),
      ),
    );
    await screen.findByRole('button', { name: 'Continue with ChatGPT' });
    expect(screen.queryByText('On this computer')).toBeNull();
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

describe('settings variant uses the same card system as onboarding', () => {
  const server = (id: string, label: string) => ({
    id,
    label,
    address: `localhost:${id}`,
    available: true,
  });
  const withLocal = (
    found: ReturnType<typeof server>[],
    extra: Partial<ConnectAiClient> = {},
  ): ConnectAiClient => ({
    ...client(state()),
    localServers: vi.fn(async () => ({ servers: found, active: null })),
    useLocalServer: vi.fn(async () => {}),
    managedLocalModel: {
      state: vi.fn(async () => ({
        availability: null,
        blockedReason: 'desktop-required' as const,
        selected: false,
      })),
      change: vi.fn(),
    },
    ...extra,
  });
  const settings = (api: ConnectAiClient, props = {}) =>
    render(ConnectAi, {
      client: api,
      apiKeyHref: '/settings/inference',
      variant: 'settings',
      ...props,
    });

  it.each([
    [undefined, 'full list'],
    ['compact', 'compact list'],
  ] as const)('lists detected local servers beside the managed card (%s)', async (presentation) => {
    const api = withLocal([server('ollama', 'Ollama')]);
    settings(api, presentation ? { presentation } : {});
    expect(
      await screen.findByRole('button', { name: 'Use Ollama' }),
    ).toBeEnabled();
    expect(
      screen.getByRole('button', { name: 'Set up local model' }),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Use Ollama' }));
    expect(api.useLocalServer).toHaveBeenCalled();
  });

  it('does not ask for local servers on a hosted deployment', async () => {
    const api = withLocal([server('ollama', 'Ollama')]);
    vi.mocked(api.state).mockResolvedValue({ ...state(), hosted: true });
    settings(api);
    await screen.findByRole('link', { name: 'Save an API key' });
    expect(api.localServers).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Use Ollama' })).toBeNull();
  });

  it('shows every choice as a card with the Connected status in the card heading row', async () => {
    const info = { ...state(), engine: 'api' as const, apiReady: true };
    const api = withLocal([server('ollama', 'Ollama')], {
      state: vi.fn(async () => info),
    });
    const { container } = settings(api);
    await screen.findByRole('button', { name: 'Use Ollama' });
    const names = screen
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);
    expect(names).toEqual([
      'Claude Code',
      'ChatGPT',
      'Codex',
      'Download a local model',
      'Ollama',
      'API key',
    ]);
    const key = screen
      .getByRole('heading', { name: 'API key' })
      .closest('[role="group"]') as HTMLElement;
    expect(within(key).getByText('Connected')).toBeVisible();
    await expectNoA11yViolations(container);
  });

  it('a lone detected server takes the whole row; an odd last one does too', async () => {
    const wideOf = (label: string) =>
      screen
        .getByRole('heading', { name: label })
        .closest('li')!
        .classList.contains('smrt-connect-ai__choice-wide');
    const first = settings(withLocal([server('ollama', 'Ollama')]));
    await screen.findByRole('button', { name: 'Use Ollama' });
    expect(wideOf('Ollama')).toBe(true);
    first.unmount();
    settings(
      withLocal([
        server('ollama', 'Ollama'),
        server('lemonade', 'Lemonade'),
        server('llamacpp', 'llama.cpp'),
      ]),
    );
    await screen.findByRole('button', { name: 'Use Lemonade' });
    expect(wideOf('Ollama')).toBe(false);
    expect(wideOf('Lemonade')).toBe(false);
    expect(wideOf('llama.cpp')).toBe(true);
  });

  it('puts the Not available status with the title, never between the text and the button', async () => {
    settings(withLocal([]));
    const toggle = await screen.findByRole('button', {
      name: 'Set up local model',
    });
    const badge = screen.getByText('Not available');
    const card = toggle.closest('[role="group"]') as HTMLElement;
    const title = within(card).getByRole('heading', {
      name: 'Download a local model',
    });
    expect(title.parentElement).toContainElement(badge);
    expect(toggle.parentElement).not.toContainElement(badge);
  });
});

describe('headingLevel nests the groups under a host heading', () => {
  const info = () => ({ ...state(), apiReady: true });
  const managedClient = (): ConnectAiClient => ({
    ...client(info()),
    localServers: vi.fn(async () => ({
      servers: [
        {
          id: 'ollama',
          label: 'Ollama',
          address: 'localhost',
          available: true,
        },
      ],
      active: null,
    })),
    managedLocalModel: {
      state: vi.fn(async () => ({
        availability: null,
        blockedReason: 'desktop-required' as const,
        selected: false,
      })),
      change: vi.fn(),
    },
  });
  const levels = () =>
    screen
      .getAllByRole('heading')
      .map(
        (heading) => `${heading.tagName.toLowerCase()} ${heading.textContent}`,
      );

  it('keeps h2 groups over h3 cards by default and moves both with the prop', async () => {
    const first = render(ConnectAi, {
      client: managedClient(),
      apiKeyHref: '/settings',
      presentation: 'compact',
    });
    await screen.findByRole('button', { name: 'Use Ollama' });
    expect(levels()).toEqual([
      'h2 Sign in',
      'h3 ChatGPT',
      'h2 On this computer',
      'h3 Download a local model',
      'h3 Ollama',
      'h2 Your own key',
      'h3 API key',
    ]);
    first.unmount();
    render(ConnectAi, {
      client: managedClient(),
      apiKeyHref: '/settings',
      presentation: 'compact',
      headingLevel: 3,
    });
    await screen.findByRole('button', { name: 'Use Ollama' });
    expect(levels()).toEqual([
      'h3 Sign in',
      'h4 ChatGPT',
      'h3 On this computer',
      'h4 Download a local model',
      'h4 Ollama',
      'h3 Your own key',
      'h4 API key',
    ]);
  });
});
