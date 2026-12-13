const target = Object.freeze({
  id: 'apple-foundation-models',
  label: 'Apple Foundation Models',
  kind: 'system' as const,
});

const availabilityCodes = [
  'unsupported-platform',
  'unsupported-os',
  'unsupported-hardware',
  'apple-intelligence-disabled',
  'model-not-ready',
  'os-refusal',
  'runtime-unavailable',
] as const;
type UnavailableReason = (typeof availabilityCodes)[number];

export interface AppleFoundationModelsAvailability {
  target: typeof target;
  readiness:
    | { state: 'ready' }
    | { state: 'unavailable'; reason: UnavailableReason };
}

export type AppleFoundationModelsErrorCode =
  | UnavailableReason
  | 'invalid-request'
  | 'busy'
  | 'cancelled'
  | 'timeout';

export class AppleFoundationModelsError extends Error {
  constructor(readonly code: AppleFoundationModelsErrorCode) {
    super(`Apple Foundation Models: ${code}`);
    this.name = 'AppleFoundationModelsError';
  }
}

interface CompletionRequest {
  system: string;
  prompt: string;
  maxOutputTokens: number;
}

export interface AppleFoundationModelsProvider {
  readonly target: typeof target;
  status(): Promise<AppleFoundationModelsAvailability>;
  complete(input: CompletionRequest & { signal?: AbortSignal }): Promise<{
    text: string;
  }>;
}

export type BridgeRequest =
  | { operation: 'status' }
  | ({ operation: 'complete' } & CompletionRequest);

interface BridgeReply {
  code: string;
  text?: string;
}

export type AppleBridge = (
  request: BridgeRequest,
  signal?: AbortSignal,
) => Promise<unknown>;

export const MAX_TEXT_BYTES = 16 * 1024;
const MAX_PROMPT_BYTES = 8 * 1024;
const MAX_OUTPUT_TOKENS = 512;

function isUnavailable(code: string): code is UnavailableReason {
  return availabilityCodes.some((reason) => reason === code);
}

function unavailableForPlatform(
  platform: NodeJS.Platform,
  arch: string,
  darwinRelease: string,
): UnavailableReason | undefined {
  if (platform !== 'darwin') return 'unsupported-platform';
  // macOS 26 is Darwin 25. Check before touching the 26+ Swift executable.
  const major = Number(darwinRelease.split('.')[0]);
  if (!Number.isInteger(major) || major < 25) return 'unsupported-os';
  if (arch !== 'arm64') return 'unsupported-hardware';
  return undefined;
}

async function callBridge(
  bridge: AppleBridge,
  request: BridgeRequest,
  signal?: AbortSignal,
): Promise<BridgeReply> {
  try {
    const reply = await bridge(request, signal);
    if (
      typeof reply === 'object' &&
      reply !== null &&
      'code' in reply &&
      typeof reply.code === 'string'
    ) {
      const text = 'text' in reply ? reply.text : undefined;
      if (
        text === undefined ||
        (typeof text === 'string' && Buffer.byteLength(text) <= MAX_TEXT_BYTES)
      ) {
        return { code: reply.code, text };
      }
    }
  } catch (error) {
    if (error instanceof AppleFoundationModelsError) throw error;
  }
  throw new AppleFoundationModelsError('runtime-unavailable');
}

export function appleProvider(options: {
  platform: NodeJS.Platform;
  arch: string;
  darwinRelease: string;
  bridge?: AppleBridge;
}): AppleFoundationModelsProvider {
  const { bridge } = options;
  const platformReason = unavailableForPlatform(
    options.platform,
    options.arch,
    options.darwinRelease,
  );
  let completing = false;
  return {
    target,
    async status() {
      if (!bridge || platformReason) {
        return {
          target,
          readiness: {
            state: 'unavailable',
            reason: platformReason ?? 'runtime-unavailable',
          },
        };
      }
      try {
        const { code } = await callBridge(bridge, { operation: 'status' });
        if (code === 'ready') return { target, readiness: { state: 'ready' } };
        return {
          target,
          readiness: {
            state: 'unavailable',
            reason: isUnavailable(code) ? code : 'runtime-unavailable',
          },
        };
      } catch {
        return {
          target,
          readiness: { state: 'unavailable', reason: 'runtime-unavailable' },
        };
      }
    },
    async complete({ system, prompt, maxOutputTokens, signal }) {
      if (signal?.aborted) throw new AppleFoundationModelsError('cancelled');
      if (!bridge || platformReason) {
        throw new AppleFoundationModelsError(
          platformReason ?? 'runtime-unavailable',
        );
      }
      if (
        typeof system !== 'string' ||
        typeof prompt !== 'string' ||
        !prompt.trim() ||
        Buffer.byteLength(system) + Buffer.byteLength(prompt) >
          MAX_PROMPT_BYTES ||
        !Number.isInteger(maxOutputTokens) ||
        maxOutputTokens < 1 ||
        maxOutputTokens > MAX_OUTPUT_TOKENS
      ) {
        throw new AppleFoundationModelsError('invalid-request');
      }
      if (completing) throw new AppleFoundationModelsError('busy');
      completing = true;
      try {
        const { code, text } = await callBridge(
          bridge,
          {
            operation: 'complete',
            system,
            prompt,
            maxOutputTokens,
          },
          signal,
        );
        if (code === 'completed' && text?.trim()) return { text };
        throw new AppleFoundationModelsError(
          isUnavailable(code) || code === 'invalid-request' || code === 'busy'
            ? code
            : 'runtime-unavailable',
        );
      } finally {
        completing = false;
      }
    },
  };
}
