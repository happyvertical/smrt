import type {
  AgentCliStatus,
  AgentTool,
  ChatGPTPlanStatus,
  InferenceEngineId,
  LoginSnapshot,
} from '@happyvertical/smrt-inference/server';

/** Key-free status DTO from the authenticated Connect AI route. */
/** One API key screen, saved whole. No `key`: keep this service's stored one. */
export interface ApiKeyChange {
  provider: string;
  key?: string;
  preset?: string;
  baseUrl?: string;
  model?: string;
  defaultTier?: 'cheap' | 'good' | 'great' | 'best';
  /** The service was chosen together with this key, and is saved with it. */
  mode?: 'byo';
}

/** A model a service offers for one key. */
export interface ApiKeyModel {
  id: string;
  label: string;
}

export interface ConnectAiState {
  engine: InferenceEngineId | null;
  configured: boolean;
  /**
   * Opaque revision of the owner's saved choice, for `stopUsing`. Absent when
   * nothing is chosen, or the host cannot stop using an AI.
   */
  selection?: string;
  /** The owner chose to use no AI: nothing may be chosen for them. */
  stopped?: true;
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
  /**
   * Present while this Mac's built-in AI is the owner's saved choice: whether
   * it can answer now. `managedModelActive` says the same for `engineReady`.
   */
  builtInModelActive?: boolean;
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

/** One model pack's bank view. Mirrors the host's managed-model route. */
export interface ConnectAiManagedAvailability {
  target: { id: string; label: string; kind: 'managed' | 'system' };
  model: {
    revision: string;
    license: { id: string; notice: string };
    expectedBytes: number;
  };
  /**
   * The local model runtime the download fetches first, when it is missing:
   * its licence is accepted with the model's and its size adds to the total.
   */
  runtime?: {
    label: string;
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
    /** For example `interrupted` on a not-installed pack that can resume. */
    reason?: string;
    progress?: {
      bytesWritten: number;
      expectedBytes: number;
      /** The runtime (when fetched), the model transfer, then its check. */
      phase?: 'runtime' | 'downloading' | 'verifying';
    };
  };
}

/**
 * Why one pack cannot be offered on this computer. `insufficient-memory`
 * with readiness state `unavailable` is a transient shortage of free memory;
 * with `incompatible` the computer has too little memory in total.
 * `memory-unreadable` means free memory could not be checked.
 * `runtime-unavailable` is a local model runtime that could not be fetched
 * or verified. `qualification-required` is kept for older hosts; current
 * hosts never send it.
 */
export type ConnectAiManagedPackBlockedReason =
  | 'qualification-required'
  | 'insufficient-memory'
  | 'memory-unreadable'
  | 'runtime-unavailable'
  | 'unsupported-platform'
  | 'insufficient-disk'
  | 'unavailable';

/** One entry of the privileged `availabilities` list. */
export interface ConnectAiManagedPack {
  availability: ConnectAiManagedAvailability;
  selected: boolean;
  offer?: string;
  blockedReason?: ConnectAiManagedPackBlockedReason;
  memory?: { requiredBytes: number; totalBytes: number };
  disk?: { requiredBytes: number; freeBytes: number };
  /** Page with the licence's full text; without it the notice is linked. */
  licenseTextUrl?: string;
  /** How well it did in the application's own test, for a host that has one. */
  grade?: 'strong' | 'good' | 'basic' | 'ungraded';
  /** Estimated fit on this computer, shown before download. */
  fit?: {
    verdict: 'comfortable' | 'tight' | 'too-large';
    estimatedBytes: number;
    requiredBytes: number;
    availableFloorBytes: number;
    contextTokens: number;
    totalMemoryBytes: number;
    availableMemoryBytes: number | null;
    freeDiskBytes: number;
    requiredDiskBytes: number;
    /** This computer matches a configuration tested end to end. */
    verified?: true;
  };
}

/**
 * Safe projection of the host's managed-model bank. Browser code imports no
 * runtime. The top-level `availability`, `offer`, `blockedReason` and
 * `selected` describe one pack (the selected one, else the default) for hosts
 * that predate the chooser; `availabilities` lists every pack. A
 * `desktop-required` response carries neither `availabilities` nor hardware
 * numbers.
 */
export interface ConnectAiManagedModelState {
  availability: ConnectAiManagedAvailability | null;
  blockedReason?: 'desktop-required' | 'qualification-required' | 'unavailable';
  planned?: { label: string; expectedBytes: number };
  offer?: string;
  selected: boolean;
  availabilities?: ConnectAiManagedPack[];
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

/**
 * Connect AI's screens: the list of choices, then one per method. `built-in`
 * is the computer's own AI, `local` a model run on this computer, `tools` the
 * installed Claude Code or Codex.
 */
export type ConnectAiScreen =
  | 'choices'
  | 'built-in'
  | 'chatgpt'
  | 'local'
  | 'api-key'
  | 'tools';

/**
 * The AI built into this Mac. Only `ready` is a choice. `turned-off` (Apple
 * Intelligence is off) and `preparing` show one sentence with what to do;
 * `unsupported` shows nothing, unless it is the AI in use.
 */
export interface ConnectAiBuiltInModelState {
  state: 'ready' | 'turned-off' | 'preparing' | 'unsupported';
  /** It is the AI in use. */
  selected: boolean;
}

export interface ConnectAiBuiltInModelClient {
  state(signal?: AbortSignal): Promise<ConnectAiBuiltInModelState>;
  /** The owner's explicit choice; resolves with the confirmed state. */
  use(signal?: AbortSignal): Promise<ConnectAiBuiltInModelState>;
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
  /**
   * Optional: go back to no AI. Only the choice goes; downloads, keys and
   * sign-ins stay. Rejects when `selection` is no longer the saved choice.
   */
  stopUsing?(selection: string, signal?: AbortSignal): Promise<void>;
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
  /**
   * Optional: the AI built into this Mac. Without it the choice never shows.
   * Once it is selected the host must also report its readiness from `state()`
   * (`managedModelActive` and `builtInModelActive`).
   */
  builtInModel?: ConnectAiBuiltInModelClient;
}
