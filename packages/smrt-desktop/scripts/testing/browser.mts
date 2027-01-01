// The harness substitutes the selected target in both fixture files.
import {
  LocalContextExceededError,
  type LocalInferenceReadiness,
} from '@happyvertical/smrt-linux/local-inference';

export const contextError = new LocalContextExceededError().code;
export function ready(readiness: LocalInferenceReadiness) {
  return readiness.state === 'ready';
}
