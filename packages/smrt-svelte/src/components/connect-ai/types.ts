import type {
  AgentCliStatus,
  AgentTool,
  ChatGPTPlanStatus,
  InferenceEngineId,
  LoginSnapshot,
} from '@happyvertical/smrt-inference/server';

/** Key-free status DTO from the authenticated Connect AI route. */
export interface ConnectAiState {
  engine: InferenceEngineId | null;
  configured: boolean;
  tools: Array<
    Pick<
      AgentCliStatus,
      'tool' | 'installed' | 'signedIn' | 'installUrl' | 'ready' | 'startError'
    > & {
      login: LoginSnapshot['state'];
      label?: string;
      version?: string;
    }
  >;
  chatgpt: Pick<ChatGPTPlanStatus, 'signedIn' | 'signingIn'> & {
    error?: {
      code: NonNullable<ChatGPTPlanStatus['error']>['code'];
      message?: string;
    };
    account?: { label: string };
  };
  apiReady: boolean;
  /** The explicit managed-model selection is ready on this device. */
  managedModelActive?: boolean;
  /** This host cannot run a terminal assistant. Existing selections are still shown. */
  cliAvailable?: false;
  /** A ready, owner-configured keyless local API engine. */
  apiLocalProvider?: 'ollama';
  /** Opaque revision of the local target shown for this explicit choice. */
  apiLocalRevision?: string;
  /**
   * A hosted deployment: the server has no CLI to find and no browser to sign
   * in with, so only the owner's own API key is offered (no ChatGPT row, no
   * ChatGPT preview note). Absent is the desktop.
   */
  hosted?: boolean;
}

/** A local model server the onboarding step can offer (name and address only). */
export interface ConnectAiLocalServer {
  id: string;
  /** Plain-text product name. Brand logos are a later, separate slot. */
  label: string;
  /** The server's own localhost address, shown next to its name. */
  address: string;
  /** It answered on its default address a moment ago. */
  available: boolean;
}

/** Safe projection of the host's managed-model bank. Browser code imports no runtime. */
export interface ConnectAiManagedModelState {
  availability: {
    target: { id: string; label: string; kind: 'managed' };
    model: {
      revision: string;
      license: { id: string; notice: string };
      expectedBytes: number;
    };
    readiness: {
      state:
        | 'ready'
        | 'unavailable'
        | 'not-installed'
        | 'installing'
        | 'license-required'
        | 'incompatible'
        | 'insufficient-disk'
        | 'cancelled'
        | 'failed';
      reason?: string;
      progress?: { bytesWritten: number; expectedBytes: number };
    };
  } | null;
  blockedReason?: 'desktop-required' | 'qualification-required' | 'unavailable';
  planned?: { label: string; expectedBytes: number };
  offer?: string;
  selected: boolean;
}

export type ConnectAiManagedModelAction = {
  targetId: string;
  revision: string;
  offer: string;
} & (
  | { action: 'download'; licenseId: string; acceptLicense: true }
  | { action: 'cancel' | 'use' }
);

export interface ConnectAiManagedModelClient {
  state(signal?: AbortSignal): Promise<ConnectAiManagedModelState>;
  change(
    action: ConnectAiManagedModelAction,
    signal?: AbortSignal,
  ): Promise<ConnectAiManagedModelState>;
}

/** Browser transport; keys and credentials are handled by inference settings, never this API. */
export interface ConnectAiClient {
  state(signal?: AbortSignal): Promise<ConnectAiState>;
  connect(tool: AgentTool, signal?: AbortSignal): Promise<void>;
  /** Optional compact-host result contract, including a CLI removed between status and click. */
  connectOutcome?(
    tool: AgentTool,
    signal?: AbortSignal,
  ): Promise<{
    result: 'ready' | 'login_started' | 'login_running' | 'missing';
  }>;
  /** Compact hosts may project their own fixed, key-free transport errors. */
  errorMessage?(error: unknown): string;
  choose(
    engine: InferenceEngineId,
    signal?: AbortSignal,
    localRevision?: string,
  ): Promise<void>;
  startChatGPT(signal?: AbortSignal): Promise<{ authorizationUrl?: string }>;
  cancelChatGPT?(signal?: AbortSignal): Promise<void>;
  signOutChatGPT(signal?: AbortSignal): Promise<void>;
  /** Optional host-owned ChatGPT model preference; no credentials. */
  modelState?(signal?: AbortSignal): Promise<{
    model: string | null;
    models?: { id: string; label: string }[];
  }>;
  chooseModel?(model: string | null, signal?: AbortSignal): Promise<void>;
  /**
   * Optional (desktop onboarding): the common local model servers, which of
   * them answer, and which one is the saved local model server.
   */
  localServers?(signal?: AbortSignal): Promise<{
    servers: ConnectAiLocalServer[];
    active: string | null;
  }>;
  /** Optional: bind this local server and use it; rejects when it is not running. */
  useLocalServer?(id: string, signal?: AbortSignal): Promise<void>;
  /** Optional authenticated managed-model endpoint. */
  managedLocalModel?: ConnectAiManagedModelClient;
}
