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

  it('is open at once: name, one download size, licence and a gated download', async () => {
    const managed = {
      state: vi.fn(async () => qualified('license-required')),
      change: vi.fn(),
    };
    mount(managed);
    expect(await screen.findByText('Fixture qualified 4B')).toBeVisible();
    expect(screen.getByText('Download: 3.4 GB.')).toBeVisible();
    expect(
      screen.getByText('Runs on this computer. Your data stays here.'),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Download model' }),
    ).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Set up/ })).toBeNull();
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
    const download = await screen.findByRole('button', {
      name: 'Download model',
    });
    expect(download).toBeDisabled();
    expect(managed.change).not.toHaveBeenCalled();
    // What is downloaded and the licence sit above the acknowledgement.
    const contents = screen.getByText('This downloads the model files.');
    const accept = screen.getByRole('checkbox', {
      name: 'I accept the model license',
    });
    expect(
      contents.compareDocumentPosition(accept) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /Read the Fixture license license/ }),
    ).toHaveAttribute('href', 'https://example.test/license');
    await user.click(accept);
    await user.click(download);
    expect(
      await screen.findByRole('progressbar', {
        name: 'Model download progress',
      }),
    ).toHaveAttribute('value', '1000000000');
    expect(
      screen.getByRole('heading', {
        name: 'A model on this computer',
        level: 5,
      }),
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
    const { container } = mount(managed, state());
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
    expect(radios[0]).toHaveAccessibleDescription(
      'Runs on this computer: needs 8 GB of memory; it has 32 GB. Download: 1.5 GB. You have 200 GB free.',
    );
    const sentence = (name: RegExp) =>
      radios
        .map((radio) =>
          document.getElementById(radio.getAttribute('aria-describedby') ?? ''),
        )
        .map((facts) => `${facts?.parentElement?.textContent}`)
        .find((text) => name.test(text));
    expect(sentence(/Fixture xl/)).toContain(
      'Too large for this computer: needs about 48 GB of memory; it has 16 GB.',
    );
    expect(sentence(/Fixture big/)).toContain(
      'There is not enough disk space for this model.',
    );
    expect(sentence(/Fixture big/)).toContain('You have 12.5 GB free.');
    expect(sentence(/Fixture legacy/)).toContain(
      "This computer's hardware or system is not supported.",
    );
    expect(sentence(/Fixture pending/)).toContain(
      'Not available on this computer yet.',
    );
    expect(sentence(/Fixture odd/)).toContain(
      'Not available on this computer right now.',
    );
    // Among more than two, a plain name for some would only confuse.
    expect(screen.queryByText('Smaller model')).toBeNull();
    expect(screen.queryByText('Larger model')).toBeNull();
    // A blocked model offers no way to download, and says why in the panel too.
    await user.click(radios[1]);
    expect(
      await screen.findByRole('heading', { name: 'Fixture xl 32B', level: 5 }),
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
      disk: { requiredBytes: 1_785_000_000, freeBytes: 200_000_000_000 },
      licenseTextUrl: 'https://example.test/LICENSE',
      fit: fit('comfortable', { verified: true }),
    });
    first.availability = { ...first.availability, runtime };
    const managed = {
      state: vi.fn(async () =>
        catalog([
          first,
          large('license-required', {
            fit: fit('tight', { requiredBytes: 12 * GiB }),
            grade: 'basic',
          }),
        ]),
      ),
      change: vi.fn(),
    };
    const { container } = mount(managed, state(), {});
    const group = await screen.findByRole('group', { name: 'Models' });
    // Both state the same facts, in the same units.
    expect(
      within(group).getByRole('radio', { name: 'Smaller model' }),
    ).toHaveAccessibleDescription(
      'Fixture small 2B Fits comfortably: needs about 8 GB of memory; this computer has 16 GB. Tested on this kind of computer. Download: 1.5 GB. Needs 1.8 GB of free space; you have 200 GB.',
    );
    expect(
      within(group).getByRole('radio', { name: 'Larger model' }),
    ).toHaveAccessibleDescription(
      'Fixture large 8B Will be tight: needs about 12 GB of memory; this computer has 16 GB. Other apps may slow down while it runs. Download: 5.2 GB. You have 200 GB free. Graded Basic: can do everything, and asks before each change.',
    );
    expect(
      screen.getByText(
        'This downloads the model and the program that runs it, Fixture runtime b1 (17 MB). The download size includes both.',
      ),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: /Read the Fixture license license/ }),
    ).toHaveAttribute('href', 'https://example.test/LICENSE');
    // A page that is not the licence itself is not called one.
    expect(
      screen.getByRole('link', { name: /Open the page that states/ }),
    ).toHaveAttribute('href', 'https://example.test/runtime-license');
    expect(
      screen.getByRole('checkbox', {
        name: 'I accept both licenses',
      }),
    ).toBeEnabled();
    await expectNoA11yViolations(container);
  });

  it('shows the model that fits when the default one does not', async () => {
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
    mount(managed, state());
    expect(
      await screen.findByRole('heading', { name: 'Smaller model', level: 5 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Download model' }),
    ).toBeDisabled();
  });

  it('says plainly that nothing here can run when no model can ever fit', async () => {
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
    mount(managed, state());
    expect(
      await screen.findByText(
        'No local model can run on this computer right now.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('checkbox')).toBeNull();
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
    mount(managed, state());
    expect(
      await screen.findByText(
        'The software that runs the model is missing or could not be verified.',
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
    mount(managed, state());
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
    const { container } = mount(managed, state());
    const busy =
      'Not enough free memory right now. Close some apps, then check again.';
    expect(await screen.findByText(busy)).toBeVisible();
    expect(screen.queryByText(/this computer has/)).toBeNull();
    expect(
      await screen.findByRole('heading', {
        name: 'A model on this computer',
        level: 5,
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
    mount(managed, state());
    await user.click(
      await screen.findByRole('checkbox', {
        name: 'I accept the model license',
      }),
    );
    expect(
      screen.getByRole('button', { name: 'Download model' }),
    ).toBeEnabled();
    // The other model is a different offer and a different licence decision.
    await user.click(screen.getByRole('radio', { name: 'Larger model' }));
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
    mount(managed, state());
    expect(
      await screen.findByRole('progressbar', {
        name: 'Model download progress',
      }),
    ).toBeVisible();
    await user.click(screen.getByRole('radio', { name: 'Smaller model' }));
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

  it('sends an expired offer again once, only while the model shown is unchanged', async () => {
    const stale = () => Response.json({ code: 'stale_offer' }, { status: 409 });
    const run = async (
      action: 'use' | 'download',
      renewed: ConnectAiManagedModelState,
      ...after: Response[]
    ) => {
      const shown = action === 'use' ? small('ready') : small();
      const replies = [
        Response.json(catalog([shown])),
        stale(),
        Response.json(renewed),
        ...after,
      ];
      const fetcher = vi.fn<typeof fetch>(
        async () => replies.shift() as Response,
      );
      const transport = createConnectAiClient({
        endpoint: '/api/connect-ai',
        managedLocalModel: true,
        fetch: fetcher,
      }).managedLocalModel;
      await transport?.state();
      const { target, model } = shown.availability;
      const binding = {
        targetId: target.id,
        revision: model.revision,
        offer: 'expired',
      };
      const result = await transport
        ?.change(
          action === 'use'
            ? { ...binding, action }
            : {
                ...binding,
                action,
                licenseId: model.license.id,
                acceptLicense: true,
              },
        )
        .then(
          () => 'done',
          () => 'refused',
        );
      return {
        result,
        sent: fetcher.mock.calls.map(([, init]) =>
          init?.body ? JSON.parse(String(init.body)).offer : init?.method,
        ),
      };
    };
    for (const [action, state] of [
      ['use', 'ready'],
      ['download', 'license-required'],
    ] as const) {
      const renewed = catalog([small(state, { offer: 'new' })]);
      expect(await run(action, renewed, Response.json(renewed))).toEqual({
        result: 'done',
        sent: ['GET', 'expired', 'GET', 'new'],
      });
      // Never a loop.
      expect(await run(action, renewed, stale())).toEqual({
        result: 'refused',
        sent: ['GET', 'expired', 'GET', 'new'],
      });
      // Another licence, state or model needs the owner's own press.
      const other = small(state, { offer: 'new' });
      other.availability.model.license = { id: 'Other', notice: 'Other' };
      for (const changed of [
        other,
        small('failed', { offer: 'new' }),
        small(state, { offer: undefined }),
      ])
        expect(await run(action, catalog([changed]))).toEqual({
          result: 'refused',
          sent: ['GET', 'expired', 'GET'],
        });
    }
  });

  it('reads the Mac’s own AI and accepts its one-time offer, renewing one that expired', async () => {
    const envelope = (offer: string | undefined, readiness: object) => ({
      availability: {
        target: { id: 'mac', label: 'Mac', kind: 'system' },
        model: {
          revision: 'r1',
          license: { id: 'macOS', notice: '' },
          expectedBytes: 0,
        },
        readiness,
      },
      selected: false,
      offer,
    });
    const replies = [
      Response.json(envelope('one', { state: 'ready' })),
      Response.json({ code: 'stale_offer' }, { status: 409 }),
      Response.json(envelope('two', { state: 'ready' })),
      Response.json({
        ...envelope('three', { state: 'ready' }),
        selected: true,
      }),
    ];
    const fetcher = vi.fn<typeof fetch>(
      async () => replies.shift() as Response,
    );
    const mac = createConnectAiClient({
      endpoint: '/api/connect-ai',
      builtInModel: true,
      fetch: fetcher,
    }).builtInModel;
    expect(await mac?.state()).toEqual({ state: 'ready', selected: false });
    expect(await mac?.use()).toEqual({ state: 'ready', selected: true });
    const sent = fetcher.mock.calls.map(([path, init]) => [
      path,
      init?.body ? JSON.parse(String(init.body)).offer : init?.method,
    ]);
    expect(sent).toEqual(
      ['GET', 'one', 'GET', 'two'].map((value) => [
        '/api/connect-ai/built-in-model',
        value,
      ]),
    );
    for (const [value, expected] of [
      [
        envelope(undefined, {
          state: 'unavailable',
          reason: 'apple-intelligence-disabled',
        }),
        'turned-off',
      ],
      [
        envelope(undefined, {
          state: 'unavailable',
          reason: 'model-not-ready',
        }),
        'preparing',
      ],
      [
        envelope(undefined, {
          state: 'unavailable',
          reason: 'runtime-unavailable',
        }),
        'unsupported',
      ],
      [
        {
          availability: null,
          blockedReason: 'desktop-required',
          selected: false,
        },
        'unsupported',
      ],
    ] as const) {
      replies.push(Response.json(value));
      expect(await mac?.state()).toMatchObject({ state: expected });
    }
  });
});
