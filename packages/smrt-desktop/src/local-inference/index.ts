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

export interface LocalTextProvider extends LocalInferenceProvider {
  complete(input: LocalTextRequest): Promise<{ text: string }>;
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
