import type {
  LocalChatReply,
  LocalChatRequest,
  LocalInferenceReadiness,
  LocalTextProvider,
} from '../local-inference/index.js';
import type { ManagedLlamaProvider } from './runtime.js';

export interface OnDemandLlamaProvider extends LocalTextProvider {
  chat(input: LocalChatRequest): Promise<LocalChatReply>;
  stop(): Promise<void>;
}

export function withOnDemandStart(
  runtime: ManagedLlamaProvider,
  preflight: () => Promise<LocalInferenceReadiness>,
): OnDemandLlamaProvider {
  // A catalog or Help screen can poll while verification is in progress.
  // Concurrent callers can share verification without caching file readiness.
  let checking: Promise<LocalInferenceReadiness> | undefined;
  const started = async (signal?: AbortSignal, vision = false) => {
    if (vision && !runtime.vision)
      throw new Error('This local model cannot accept an image.');
    const { readiness } = await runtime.start(signal, vision);
    if (readiness.state !== 'ready')
      throw new Error('Local inference is unavailable.');
  };
  return {
    target: runtime.target,
    get vision() {
      return runtime.vision === true;
    },
    async status() {
      const current = await runtime.status();
      if (
        current.readiness.state === 'ready' ||
        current.readiness.state === 'incompatible'
      ) {
        return current;
      }
      checking ??= preflight().finally(() => {
        checking = undefined;
      });
      return { target: runtime.target, readiness: { ...(await checking) } };
    },
    async complete(input) {
      await started(input.signal);
      return runtime.complete(input);
    },
    contextTokens: () => runtime.contextTokens?.(),
    async chat(input) {
      await started(input.signal, input.image !== undefined);
      return runtime.chat(input);
    },
    stop: () => runtime.stop(),
  };
}
