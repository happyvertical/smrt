import type {
  ConnectAiBuiltInModelState,
  ConnectAiClient,
  ConnectAiLocalServer,
  ConnectAiManagedModelState,
  ConnectAiManagedPack,
  ConnectAiScreen,
  ConnectAiState,
} from './types.js';

/** Same-origin JSON transport for mountConnectAiRoutes. It never exposes server error text. */
export function createConnectAiClient(options: {
  endpoint: string;
  fetch?: typeof fetch;
  /** Enable the host-mounted fixed local model choices. */
  localServers?: boolean;
  /** Enable the host's optional authenticated managed-model subroute. */
  managedLocalModel?: boolean;
  /** Enable the host's optional authenticated route for the Mac's own AI. */
  builtInModel?: boolean;
}): ConnectAiClient {
  const endpoint = options.endpoint;
  if (
    !/^\/(?!\/)[^?#]*$/.test(endpoint) ||
    endpoint.includes('\\') ||
    Array.from(endpoint).some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  ) {
    throw new Error('Connect AI requires a same-origin route path.');
  }
  const doFetch = options.fetch ?? fetch;
  const call = async <T>(
    body?: Record<string, unknown>,
    signal?: AbortSignal,
    path = endpoint,
  ): Promise<T> => {
    const page = globalThis.location;
    if (
      page &&
      new URL(path, globalThis.document?.baseURI ?? page.href).origin !==
        page.origin
    ) {
      throw new Error('Connect AI requires a same-origin route path.');
    }
    const response = await doFetch(path, {
      method: body ? 'POST' : 'GET',
      mode: 'same-origin',
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
      ...(body
        ? {
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }
        : {}),
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => null);
      // Only fixed, known codes cross; server text never does.
      throw Object.assign(
        new Error('Connect AI request failed.'),
        detail?.code === 'chatgpt_cancel_unavailable' ||
          detail?.code === 'download_in_progress'
          ? { code: detail.code }
          : {},
      );
    }
    return response.json() as Promise<T>;
  };
  // The one-time offer from the last state read of the Mac's own AI.
  let shown: ConnectAiManagedModelState | undefined;
  const builtIn = async (
    signal?: AbortSignal,
    body?: Record<string, unknown>,
  ): Promise<ConnectAiManagedModelState> => {
    shown = undefined;
    const next = await call<ConnectAiManagedModelState>(
      body,
      signal,
      `${endpoint}/built-in-model`,
    );
    shown = next;
    return next;
  };
  return {
    state: (signal) => call<ConnectAiState>(undefined, signal),
    ...(options.builtInModel
      ? {
          builtInModel: {
            state: async (signal) => builtInModelState(await builtIn(signal)),
            use: async (signal) => {
              // A refused offer is spent, so the next try reads a new one.
              const { availability, offer } = shown?.offer
                ? shown
                : await builtIn(signal);
              if (!availability || !offer)
                throw new Error('Connect AI has no offer to accept.');
              return builtInModelState(
                await builtIn(signal, {
                  action: 'use',
                  targetId: availability.target.id,
                  revision: availability.model.revision,
                  offer,
                }),
              );
            },
          } satisfies NonNullable<ConnectAiClient['builtInModel']>,
        }
      : {}),
    ...(options.managedLocalModel
      ? {
          managedLocalModel: {
            state: (signal) =>
              call<ConnectAiManagedModelState>(
                undefined,
                signal,
                `${endpoint}/managed-local-model`,
              ),
            change: (action, signal) =>
              call<ConnectAiManagedModelState>(
                action,
                signal,
                `${endpoint}/managed-local-model`,
              ),
          } satisfies NonNullable<ConnectAiClient['managedLocalModel']>,
        }
      : {}),
    ...(options.localServers
      ? {
          localServers: (signal?: AbortSignal) =>
            call<{ servers: ConnectAiLocalServer[]; active: string | null }>(
              { action: 'local-servers' },
              signal,
            ),
          useLocalServer: async (id: string, signal?: AbortSignal) => {
            await call({ action: 'use-local-server', id }, signal);
          },
        }
      : {}),
    connect: async (tool, signal) => {
      await call({ action: 'connect', tool }, signal);
    },
    choose: async (engine, signal, localRevision) => {
      await call(
        {
          action: 'select',
          engine,
          ...(localRevision === undefined ? {} : { localRevision }),
        },
        signal,
      );
    },
    stopUsing: async (selection, signal) => {
      await call({ action: 'stop', selection }, signal);
    },
    startChatGPT: (signal) => call({ action: 'chatgpt-start' }, signal),
    cancelChatGPT: async (signal) => {
      await call({ action: 'chatgpt-cancel' }, signal);
    },
    signOutChatGPT: async (signal) => {
      await call({ action: 'chatgpt-sign-out' }, signal);
    },
  };
}

/** The host's on-device envelope, as the only facts the Mac's screen needs. */
function builtInModelState({
  availability,
  selected,
}: ConnectAiManagedModelState): ConnectAiBuiltInModelState {
  const { state, reason } = availability?.readiness ?? {};
  return {
    state:
      state === 'ready'
        ? 'ready'
        : reason === 'apple-intelligence-disabled'
          ? 'turned-off'
          : reason === 'model-not-ready'
            ? 'preparing'
            : 'unsupported',
    selected,
  };
}

// Presentation decisions shared with compact hosts and saved shell UI tests.
type ToolInfo = ConnectAiState['tools'][number];
type OnboardingInfo = Pick<
  ConnectAiState,
  'engine' | 'apiReady' | 'tools' | 'managedModelActive'
> & {
  chatgpt?: ConnectAiState['chatgpt'];
};
/** Whether the engine in effect can answer right now. */
export function engineReady(info: OnboardingInfo): boolean {
  if (info.managedModelActive === true) return true;
  if (info.engine === 'api') return info.apiReady;
  if (info.engine === 'chatgpt') return info.chatgpt?.signedIn === true;
  const tool = info.tools.find((t) => t.tool === info.engine);
  return !!tool?.installed && tool.signedIn === true && tool.ready === true;
}

const SCREEN_PARAM = 'ai';
const SCREENS: readonly ConnectAiScreen[] = [
  'built-in',
  'chatgpt',
  'local',
  'api-key',
  'tools',
];
/** The Connect AI screen a page address names (`?ai=chatgpt`), else the choices. */
export function connectAiScreenFromUrl(
  url: Pick<URL, 'href'>,
): ConnectAiScreen {
  const value = new URL(url.href).searchParams.get(SCREEN_PARAM);
  return SCREENS.find((screen) => screen === value) ?? 'choices';
}
/** The same address with that screen open; other parameters are kept. */
export function connectAiScreenUrl(
  url: Pick<URL, 'href'>,
  screen: ConnectAiScreen,
): string {
  const next = new URL(url.href);
  if (screen === 'choices') next.searchParams.delete(SCREEN_PARAM);
  else next.searchParams.set(SCREEN_PARAM, screen);
  return `${next.pathname}${next.search}${next.hash}`;
}

/** Nothing the owner does here would make this pack run on this computer. */
function neverRuns(pack: ConnectAiManagedPack): boolean {
  return (
    pack.blockedReason === 'unsupported-platform' ||
    pack.blockedReason === 'qualification-required' ||
    (pack.blockedReason === 'insufficient-memory' &&
      pack.availability.readiness.state === 'incompatible')
  );
}
/**
 * Whether a downloadable model could run on this computer. A passing shortage
 * (memory in use, a full disk) still counts, and so does a state that could
 * not be read: the screen says what is wrong.
 */
export function managedModelCanWork(
  state: ConnectAiManagedModelState | undefined,
): boolean {
  if (!state) return true;
  if (
    state.blockedReason === 'desktop-required' ||
    state.blockedReason === 'qualification-required'
  )
    return false;
  if (state.availabilities?.length)
    return state.availabilities.some(
      (pack) => pack.selected || !neverRuns(pack),
    );
  return (
    !!state.availability &&
    state.availability.readiness.state !== 'incompatible'
  );
}

/**
 * The API-key line under the tools: "in-use" only when the API engine is the
 * one in effect AND a key resolves; "available" when a key resolves but
 * another engine is chosen (or the chosen one is not working); "none" when
 * nothing works yet. Covers every engine: with `chatgpt` chosen and signed in,
 * the API key is "available", never "in use".
 */
export function apiRow(info: OnboardingInfo): 'in-use' | 'available' | 'none' {
  if (!info.apiReady) return 'none';
  return info.engine === 'api' ? 'in-use' : 'available';
}

/**
 * CLI rows before and after the recommended ChatGPT option, in either host.
 * The legacy `advanced` DTO field now supplies the visible Codex alternative.
 */
export function visibleTools(
  info: OnboardingInfo,
  variant: 'welcome' | 'onboarding' | 'settings',
): { main: ToolInfo[]; advanced: ToolInfo[] } {
  if (variant === 'settings')
    return {
      main: info.tools.filter((t) => t.tool !== 'codex'),
      advanced: info.tools.filter((t) => t.tool === 'codex'),
    };
  return {
    main: info.tools.filter((t) => t.tool !== 'codex'),
    advanced: info.tools.filter((t) => t.tool === 'codex'),
  };
}

export type ChatGPTAction =
  | { kind: 'in-use'; label: string }
  | { kind: 'use'; label: string }
  | { kind: 'sign-in'; label: string }
  | { kind: 'waiting'; label: string };

/** A request-local presentation translator; tool/account values stay literal. */
export type ConnectAiTranslator = (
  key: string,
  variables?: Record<string, unknown>,
) => string;
function words(
  translate: ConnectAiTranslator | undefined,
  key: string,
  fallback: string,
  variables?: Record<string, unknown>,
): string {
  const value = translate?.(key, variables);
  return value === undefined || value === key ? fallback : value;
}
/** The one button the ChatGPT row gets, and its words. */
export function chatgptAction(
  info: OnboardingInfo,
  translate?: ConnectAiTranslator,
): ChatGPTAction {
  const chatgpt = info.chatgpt;
  if (chatgpt?.signedIn)
    return info.engine === 'chatgpt'
      ? {
          kind: 'in-use',
          label: words(translate, 'ui.connect_ai.in_use', 'In use'),
        }
      : {
          kind: 'use',
          label: words(translate, 'ui.connect_ai.compact_use', 'Use ChatGPT', {
            tool: 'ChatGPT',
          }),
        };
  if (chatgpt?.signingIn)
    return {
      kind: 'waiting',
      label: words(translate, 'ui.connect_ai.waiting', 'Waiting for sign-in…'),
    };
  return {
    kind: 'sign-in',
    label: words(translate, 'ui.connect_ai.sign_in', 'Sign in with ChatGPT', {
      tool: 'ChatGPT',
    }),
  };
}
/** The line under the ChatGPT row's name. */
export function chatgptDescription(
  info: OnboardingInfo,
  translate?: ConnectAiTranslator,
): string {
  const chatgpt = info.chatgpt;
  if (chatgpt?.signedIn)
    return chatgpt.account
      ? words(
          translate,
          'ui.connect_ai.compact_signed_in_as',
          `Signed in as ${chatgpt.account.label}.`,
          { account: chatgpt.account.label },
        )
      : words(translate, 'ui.connect_ai.chatgpt_signed_in', 'Signed in.');
  if (chatgpt?.signingIn)
    return words(
      translate,
      'ui.connect_ai.compact_finish',
      'Finish signing in in your browser.',
    );
  if (chatgpt?.error?.message) return chatgpt.error.message;
  return words(
    translate,
    'ui.connect_ai.compact_description',
    'Use your own ChatGPT plan. A preview for open source apps.',
  );
}
export type ToolAction = {
  kind: 'in-use' | 'use' | 'sign-in' | 'waiting' | 'install' | 'retry';
  label: string;
};
/** The one button a tool gets, and its words. */
export function toolAction(
  tool: ToolInfo,
  info: OnboardingInfo,
  translate?: ConnectAiTranslator,
): ToolAction {
  const label = tool.label ?? (tool.tool === 'codex' ? 'Codex' : 'Claude Code');
  if (!tool.installed)
    return {
      kind: 'install',
      label: words(
        translate,
        'ui.connect_ai.compact_install',
        'How to install',
      ),
    };
  if (tool.signedIn === null || (tool.signedIn === true && tool.ready !== true))
    return {
      kind: 'retry',
      label: words(translate, 'ui.connect_ai.retry', 'Check again'),
    };
  if (tool.signedIn === false)
    return tool.login === 'running'
      ? {
          kind: 'waiting',
          label: words(
            translate,
            'ui.connect_ai.waiting',
            'Waiting for sign-in…',
          ),
        }
      : {
          kind: 'sign-in',
          label: words(
            translate,
            'ui.connect_ai.sign_in',
            `Sign in with ${label}`,
            { tool: label },
          ),
        };
  return info.engine === tool.tool
    ? {
        kind: 'in-use',
        label: words(translate, 'ui.connect_ai.in_use', 'In use'),
      }
    : {
        kind: 'use',
        label: words(translate, 'ui.connect_ai.compact_use', `Use ${label}`, {
          tool: label,
        }),
      };
}
