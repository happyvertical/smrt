// Run an inference-settings operation as the verified owner, with the
// request's message catalog as the translator. Shared by Settings > Inference
// and the welcome step's API key form. A refusal is a 401/403 page error.
import {
  loadError,
  type NativePresentationEvent,
  nativeSnapshot,
} from './http.ts';
import { asOwner } from './inference.ts';
import { PolicyError } from './owner.ts';

type Locals = Parameters<typeof asOwner>[0];
type OwnerRun<T> = Parameters<typeof asOwner<T>>[1];

export async function ownedInference<T>(
  locals: Locals,
  run: OwnerRun<T>,
  event: NativePresentationEvent,
): Promise<T> {
  try {
    return await asOwner(locals, async (owner, session) => {
      const { messages } = await nativeSnapshot(event);
      return run(owner, {
        ...session,
        translate: (key, variables = {}) =>
          (messages[key] ?? key).replace(
            /\{([A-Za-z_][\w]*)\}/g,
            (token, name) =>
              Object.hasOwn(variables, name) ? String(variables[name]) : token,
          ),
      });
    });
  } catch (cause) {
    if (cause instanceof PolicyError) return loadError(cause, event);
    throw cause;
  }
}
