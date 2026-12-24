import { AssistantTurnUserError } from '@happyvertical/smrt-chat';
import type {
  LocalTextProvider,
  ManagedLocalInferenceAvailability,
} from '@happyvertical/smrt-desktop/local-inference';
import type { DesktopManagedLocalModel } from '@happyvertical/smrt-desktop/managed-local-model';

/**
 * The AI built into this Mac (Apple Foundation Models), saved the way a
 * downloaded model is. macOS owns and updates the model, so the revision names
 * this app's contract with it: raise it when an owner must choose again.
 */
export const BUILT_IN_MODEL = {
  id: 'apple-foundation-models',
  revision: 'macos-system-1',
} as const;
/** The helper's own limits; it refuses anything above them. */
export const BUILT_IN_LIMITS = {
  inputBytes: 8 * 1024,
  outputTokens: 512,
} as const;
/** The codes of this file's fixed sentences, which chat shows as written. */
export const BUILT_IN_ERRORS = [
  'built_in_ai_unavailable',
  'built_in_ai_too_long',
  'built_in_ai_refused',
  'built_in_ai_busy',
] as const;
/** Below the three seconds Connect AI waits before it shows its choices. */
const STATUS_WAIT_MS = 2_000;

type State = 'ready' | 'turned-off' | 'preparing' | 'unavailable';

export type BuiltInModel = ReturnType<typeof createBuiltInModel>;

/** Readiness comes only from the helper's own answer, never from the OS version. */
export function createBuiltInModel(
  provider: LocalTextProvider,
  waitMs: number = STATUS_WAIT_MS,
) {
  let last: State | undefined;
  let running: Promise<State> | undefined;
  /** One helper check at a time, however many requests ask. */
  const check = (): Promise<State> => {
    running ??= (async (): Promise<State> => {
      try {
        const { readiness } = await provider.status();
        if (readiness.state === 'ready') return 'ready';
        if (readiness.reason === 'apple-intelligence-disabled')
          return 'turned-off';
        return readiness.reason === 'model-not-ready'
          ? 'preparing'
          : 'unavailable';
      } catch {
        return 'unavailable';
      }
    })().then((state) => {
      running = undefined;
      last = state;
      return state;
    });
    return running;
  };
  /** A fresh answer. A helper that does not reply in time is not available. */
  const state = async (): Promise<State> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<State>((resolve) => {
      timer = setTimeout(() => {
        last = 'unavailable';
        resolve(last);
      }, waitMs);
    });
    try {
      return await Promise.race([check(), late]);
    } finally {
      clearTimeout(timer);
    }
  };
  const matches = (id: string, revision: string) =>
    id === BUILT_IN_MODEL.id && revision === BUILT_IN_MODEL.revision;
  const availability = async (): Promise<ManagedLocalInferenceAvailability> => {
    const current = await state();
    return {
      target: {
        id: BUILT_IN_MODEL.id,
        label: provider.target.label,
        kind: 'system',
      },
      // Part of macOS: nothing to download and no licence to accept here.
      model: {
        revision: BUILT_IN_MODEL.revision,
        license: { id: 'macOS', notice: '' },
        expectedBytes: 0,
      },
      readiness:
        current === 'ready'
          ? { state: 'ready' }
          : {
              state: 'unavailable',
              reason:
                current === 'turned-off'
                  ? 'apple-intelligence-disabled'
                  : current === 'preparing'
                    ? 'model-not-ready'
                    : 'runtime-unavailable',
            },
    };
  };
  const selected = async (id: string, revision: string) =>
    matches(id, revision) && (await state()) === 'ready' ? provider : null;
  const nothingToInstall = async (): Promise<never> => {
    throw new Error('The built-in model is part of macOS.');
  };
  /** The managed-model route's control, so both share its owner-bound offer. */
  const control: DesktopManagedLocalModel = {
    status: availability,
    activate: availability,
    selected,
    acknowledgeLicense: nothingToInstall,
    install: nothingToInstall,
    cancel: async () => false,
    stop: async () => {},
  };
  return {
    control,
    selected,
    /**
     * For a page load, which never waits on the helper: the last known answer,
     * refreshed behind it. Until the first one, the owner's saved choice
     * stands; every message still checks for itself.
     */
    glance(id: string, revision: string): LocalTextProvider | null {
      void check();
      return matches(id, revision) && (last ?? 'ready') === 'ready'
        ? provider
        : null;
    },
    /** What to tell the person now that the chosen AI cannot answer. */
    async unavailable(): Promise<AssistantTurnUserError> {
      return builtInError(await state());
    },
    /** The same, from the last known answer. */
    unavailableNow: () => builtInError(last ?? 'unavailable'),
  };
}

// Fixed sentences: chat translates each by its exact text (`feedbackText`).
function builtInError(state: State): AssistantTurnUserError {
  return new AssistantTurnUserError(
    state === 'turned-off'
      ? "This Mac's built-in AI is turned off. Turn on Apple Intelligence in System Settings, or choose another AI in Settings."
      : state === 'preparing'
        ? 'This Mac is still getting its built-in AI ready. Try again later, or choose another AI in Settings.'
        : "This Mac's built-in AI isn't available right now. Try again, or choose another AI in Settings.",
    'built_in_ai_unavailable',
  );
}

/** Refuses work that needs the app's tools, which this AI does not have. */
export const BUILT_IN_NO_CHANGES =
  "This Mac's built-in AI can't make changes in the app for you. Choose another AI in Settings to do that.";

export function builtInTooLong(part: 'message' | 'conversation') {
  return new AssistantTurnUserError(
    part === 'message'
      ? "That message is too long for this Mac's built-in AI. Send a shorter one, or choose another AI in Settings."
      : "This conversation is now too long for this Mac's built-in AI. Start a new conversation, or choose another AI in Settings.",
    'built_in_ai_too_long',
  );
}

/** The provider's fixed code only; its message is never shown. */
export function builtInFailure(error: unknown): Error | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'invalid-request') return builtInTooLong('conversation');
  if (code === 'os-refusal')
    return new AssistantTurnUserError(
      "This Mac's built-in AI can't answer that. Ask another way, or choose another AI in Settings.",
      'built_in_ai_refused',
    );
  if (code === 'busy' || code === 'timeout')
    return new AssistantTurnUserError(
      "This Mac's built-in AI didn't finish its answer. Try again in a moment.",
      'built_in_ai_busy',
    );
  return undefined;
}
