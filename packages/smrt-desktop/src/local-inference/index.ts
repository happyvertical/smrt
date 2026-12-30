/** Browser-safe contract. A target ID is independent of cloud tier selection. */
export interface LocalInferenceTarget {
  id: string;
  label: string;
  kind: 'managed' | 'system';
}

export type LocalInferenceReason =
  | 'unsupported-platform'
  | 'unsupported-os'
  | 'unsupported-hardware'
  | 'apple-intelligence-disabled'
  | 'model-not-ready'
  | 'os-refusal'
  | 'unsupported-backend'
  | 'insufficient-memory'
  /** Available memory could not be read; treated as insufficient. */
  | 'memory-unreadable'
  | 'insufficient-disk'
  | 'license-required'
  | 'runtime-unavailable'
  | 'integrity-failure'
  | 'transfer-failed'
  | 'storage-unavailable'
  | 'interrupted';

export interface LocalInferenceReadiness {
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
  reason?: LocalInferenceReason;
  progress?: {
    bytesWritten: number;
    expectedBytes: number;
    /**
     * `runtime` fetches and verifies the inference runtime before the
     * model; `downloading` and `verifying` are the model's own transfer and
     * integrity check. Byte counts cover the runtime and the model together.
     */
    phase?: 'runtime' | 'downloading' | 'verifying';
  };
}

export interface LocalInferenceAvailability {
  target: LocalInferenceTarget;
  readiness: LocalInferenceReadiness;
}

export interface LocalInferenceProvider {
  readonly target: LocalInferenceTarget;
  status(): Promise<LocalInferenceAvailability>;
}

export interface LocalTextRequest {
  system: string;
  prompt: string;
  maxOutputTokens: number;
  signal?: AbortSignal;
}

export interface LocalToolCall {
  id: string;
  name: string;
  /** The model's arguments: a JSON object, as text. */
  arguments: string;
}

export type LocalChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: LocalToolCall[] }
  | { role: 'tool'; content: string; toolCallId: string };

export interface LocalChatTool {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

export interface LocalChatRequest {
  /** One prepared image, at most 512 KiB, attached to the final user message. */
  image?: { mimeType: 'image/jpeg' | 'image/png'; bytes: Uint8Array };
  messages: readonly LocalChatMessage[];
  tools: readonly LocalChatTool[];
  maxOutputTokens: number;
  /** Without tools: the reply must be JSON of this schema. */
  schema?: Record<string, unknown>;
  signal?: AbortSignal;
}

/** A reply carries text, tool calls, or both. The caller runs the tools. */
export interface LocalChatReply {
  text: string;
  toolCalls: LocalToolCall[];
}

/** The conversation and its tools do not fit the loaded model's context. */
export class LocalContextExceededError extends Error {
  readonly code = 'context-exceeded';
  constructor() {
    super('The conversation is too long for the local model.');
    this.name = 'LocalContextExceededError';
  }
}

/** The model stopped at its limit or said nothing usable. No tool has run. */
export class LocalIncompleteReplyError extends Error {
  readonly code = 'incomplete-reply';
  constructor() {
    super('Local inference returned no complete reply.');
    this.name = 'LocalIncompleteReplyError';
  }
}

export interface LocalTextProvider extends LocalInferenceProvider {
  /** True when this provider accepts an image in chat. Check before sending. */
  readonly vision?: boolean;
  complete(input: LocalTextRequest): Promise<{ text: string }>;
  /** Tokens the model holds at once on this computer, once that is known. */
  contextTokens?(): number | undefined;
  /** Present when the model can call tools. */
  chat?(input: LocalChatRequest): Promise<LocalChatReply>;
}

export interface ManagedLocalInferenceAvailability
  extends LocalInferenceAvailability {
  model: {
    revision: string;
    license: { id: string; notice: string };
    expectedBytes: number;
  };
  /**
   * Present while the inference runtime is missing and the install will
   * fetch it first: its own licence, shown and accepted with the model's,
   * and its download size, which the total includes.
   */
  runtime?: {
    label: string;
    license: { id: string; notice: string };
    expectedBytes: number;
  };
}
