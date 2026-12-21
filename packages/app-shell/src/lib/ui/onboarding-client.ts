export class OnboardingError extends Error {}
export {
  apiRow,
  chatgptAction,
  chatgptDescription,
  engineReady,
  toolAction,
  visibleTools,
} from '@happyvertical/smrt-svelte/connect-ai/client';

import type { ConnectAiState } from '@happyvertical/smrt-svelte/connect-ai';
// Value imports come from the `/client` subpath: the package root re-exports
// the ConnectAi `.svelte` component, which node (non-Svelte) test and server
// graphs cannot transform. Types only come from the barrel.
import { createConnectAiClient } from '@happyvertical/smrt-svelte/connect-ai/client';
import type { AssistantEngineId } from '../assistant/events.ts';
import { targetPath } from './target.ts';
export type ToolInfo = ConnectAiState['tools'][number] & {
  label: string;
};
export interface ChatGPTInfo {
  signedIn: boolean;
  signingIn: boolean;
  account?: { label: string };
  error?: {
    code: NonNullable<
      import('@happyvertical/smrt-svelte/connect-ai').ConnectAiState['chatgpt']['error']
    >['code'];
    message: string;
  };
}
export interface OnboardingInfo {
  onboarding: 'fresh' | 'skipped' | null;
  engine: AssistantEngineId;
  apiReady: boolean;
  /** The hosted app: only the owner's own API key is offered (no local tool, no ChatGPT). */
  hosted?: boolean;
  /** Absent from an older server: treated as not signed in. */
  chatgpt?: ChatGPTInfo;
  tools: ToolInfo[];
}
type Fetch = typeof fetch;
export type ConnectResult =
  | { result: 'ready'; engine: AssistantEngineId }
  | { result: 'login_started' | 'login_running' }
  | { result: 'missing'; installUrl: string };
export type ChatGPTStart = {
  result: 'login_started';
  /** The app opened the system browser itself (desktop). */
  opened: boolean;
  /** Set when the page must open it: a normal new-tab link. */
  authorizationUrl?: string;
};
export interface ChatGPTState {
  chatgpt: ChatGPTInfo;
  model: string | null;
  models?: { id: string; label: string }[];
}

import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
/** Request-local presentation helpers. Canonical persisted command grammar stays unchanged. */
export function createLocalizedOnboardingClient(
  shellTranslate: InterfaceTranslator = englishTranslate,
  _locale = 'en',
) {
  async function call<T>(
    path: string,
    init: RequestInit | undefined,
    doFetch: Fetch,
  ): Promise<T> {
    let response: Response;
    try {
      response = await doFetch(targetPath(path, 'live'), init);
    } catch {
      throw new OnboardingError(
        shellTranslate(
          'app_shell.onboarding_client.could_not_reach_the_app_b3c305',
        ),
      );
    }
    const body = (await response.json().catch(() => null)) as
      | (T & { error?: string })
      | null;
    if (!response.ok)
      throw new OnboardingError(
        body?.error ??
          shellTranslate('app_shell.onboarding_client.request_failed_02ce5f', {
            value1: response.status,
          }),
      );
    return body as T;
  }
  const post = (path: string, body: unknown, doFetch: Fetch) =>
    call<Record<string, unknown>>(
      path,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      doFetch,
    );
  const fetchOnboarding = (fresh = false, doFetch: Fetch = fetch) =>
    call<OnboardingInfo>(
      `/api/shell/onboarding${fresh ? '?fresh=1' : ''}`,
      undefined,
      doFetch,
    );
  const connectTool = (tool: ToolInfo['tool'], doFetch: Fetch = fetch) =>
    post(
      '/api/shell/onboarding/connect',
      { tool },
      doFetch,
    ) as Promise<ConnectResult>;
  const startChatGPT = (doFetch: Fetch = fetch) =>
    post(
      '/api/shell/onboarding/chatgpt',
      { action: 'start' },
      doFetch,
    ) as Promise<ChatGPTStart>;
  const signOutChatGPT = (doFetch: Fetch = fetch) =>
    post('/api/shell/onboarding/chatgpt', { action: 'sign-out' }, doFetch);
  const fetchChatGPT = (doFetch: Fetch = fetch) =>
    call<ChatGPTState>('/api/shell/onboarding/chatgpt', undefined, doFetch);
  const chooseChatGPTModel = (model: string | null, doFetch: Fetch = fetch) =>
    post(
      '/api/shell/onboarding/chatgpt',
      { action: 'model', model: model ?? '' },
      doFetch,
    );
  const chooseEngine = (engine: AssistantEngineId, doFetch: Fetch = fetch) =>
    post('/api/shell/onboarding/engine', { engine }, doFetch);
  const completeFresh = (doFetch: Fetch = fetch) =>
    post('/api/shell/onboarding/complete', { start: 'fresh' }, doFetch);
  const completeBlank = (doFetch: Fetch = fetch) =>
    post('/api/shell/onboarding/complete', { start: 'blank' }, doFetch);
  const completeTemplate = (attempt: string, doFetch: Fetch = fetch) =>
    post(
      '/api/shell/onboarding/complete',
      { start: 'template', attempt },
      doFetch,
    );
  const skipOnboarding = (doFetch: Fetch = fetch) =>
    post('/api/shell/onboarding/skip', {}, doFetch);

  const NO_WELCOME = /^\/(welcome|settings|setup|sign-out|approvals)(\/|$)/;
  function needsWelcome(input: {
    pathname: string;
    modelCount: number;
    onboarding: 'fresh' | 'skipped' | null;
    templatePending?: boolean;
    waitingChanges?: boolean;
  }): boolean {
    if (
      input.pathname === '/changes' &&
      (input.templatePending || input.waitingChanges)
    )
      return false;
    return (
      !NO_WELCOME.test(input.pathname) &&
      (input.templatePending === true ||
        (input.onboarding === null && input.modelCount === 0))
    );
  }
  function createShellConnectAiClient(options: {
    onchange?: (info: OnboardingInfo, ready: boolean) => void;
  }): import('@happyvertical/smrt-svelte/connect-ai').ConnectAiClient {
    const boundFetch =
      (signal?: AbortSignal): Fetch =>
      (input, init) =>
        fetch(input, { ...init, signal });
    const { managedLocalModel } = createConnectAiClient({
      endpoint: '/api/connect-ai',
      managedLocalModel: true,
    });
    return {
      managedLocalModel,
      async state(signal) {
        const info = await fetchOnboarding(true, boundFetch(signal));
        const { engineReady } = await import(
          '@happyvertical/smrt-svelte/connect-ai/client'
        );
        const configured = engineReady(info);
        options.onchange?.(info, configured);
        return {
          ...info,
          configured,
          chatgpt: info.chatgpt ?? { signedIn: false, signingIn: false },
        };
      },
      async connect(tool, signal) {
        await connectTool(tool, boundFetch(signal));
      },
      connectOutcome: (tool, signal) => connectTool(tool, boundFetch(signal)),
      async choose(engine, signal) {
        await chooseEngine(engine, boundFetch(signal));
      },
      startChatGPT: (signal) => startChatGPT(boundFetch(signal)),
      async cancelChatGPT(signal) {
        await post(
          '/api/shell/onboarding/chatgpt',
          { action: 'cancel' },
          boundFetch(signal),
        );
      },
      errorMessage: (error) =>
        error instanceof OnboardingError
          ? error.message
          : shellTranslate(
              'app_shell.onboarding_client.something_went_wrong_0c953a',
            ),
      async signOutChatGPT(signal) {
        await signOutChatGPT(boundFetch(signal));
      },
      modelState: (signal) => fetchChatGPT(boundFetch(signal)),
      localServers: (signal) =>
        call<{
          servers: {
            id: string;
            label: string;
            address: string;
            available: boolean;
          }[];
          active: string | null;
        }>('/api/shell/onboarding/local', undefined, boundFetch(signal)),
      async useLocalServer(id, signal) {
        await post(
          '/api/shell/onboarding/local',
          { server: id },
          boundFetch(signal),
        );
      },
      async chooseModel(model, signal) {
        await chooseChatGPTModel(model, boundFetch(signal));
      },
    };
  }
  return {
    OnboardingError,
    fetchOnboarding,
    connectTool,
    startChatGPT,
    signOutChatGPT,
    fetchChatGPT,
    chooseChatGPTModel,
    chooseEngine,
    completeFresh,
    completeBlank,
    completeTemplate,
    skipOnboarding,
    needsWelcome,
    createShellConnectAiClient,
  };
}
export const {
  fetchOnboarding,
  connectTool,
  startChatGPT,
  signOutChatGPT,
  fetchChatGPT,
  chooseChatGPTModel,
  chooseEngine,
  completeFresh,
  completeBlank,
  completeTemplate,
  skipOnboarding,
  needsWelcome,
  createShellConnectAiClient,
} = createLocalizedOnboardingClient();
