import type {
  LocalInferenceReadiness,
  LocalTextProvider,
} from '../local-inference/index.js';
import type { ManagedLlamaProvider } from './runtime.js';

export interface OnDemandLlamaProvider extends LocalTextProvider {
  stop(): Promise<void>;
}

export function withOnDemandStart(
  runtime: ManagedLlamaProvider,
  preflight: () => Promise<LocalInferenceReadiness>,
): OnDemandLlamaProvider {
  // A catalog or Help screen can poll while verification is in progress.
  // Concurrent callers can share verification without caching file readiness.
  let checking: Promise<LocalInferenceReadiness> | undefined;
  return {
    target: runtime.target,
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
      const started = await runtime.start(input.signal);
      if (started.readiness.state !== 'ready') {
        throw new Error('Local inference is unavailable.');
      }
      return runtime.complete(input);
    },
    stop: () => runtime.stop(),
  };
}
