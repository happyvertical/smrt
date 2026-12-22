import type { ApiKeyChange } from './types.js';

type Address = { provider?: string; baseUrl?: string };

/** An address saved for one service must never receive another one's key. */
export function ownAddress<T extends Address>(change: T, saved: Address): T {
  return change.baseUrl &&
    change.baseUrl === saved.baseUrl &&
    change.provider !== saved.provider
    ? { ...change, baseUrl: undefined }
    : change;
}

/**
 * One request for the compact key form, which reports its choices and then the
 * typed key in two callbacks. The choices wait for the key, so neither is ever
 * saved without the other. `send` answers whether the change was accepted.
 */
export function apiKeySubmission(
  send: (change: ApiKeyChange) => Promise<boolean>,
) {
  let typed = false;
  let choices: Omit<ApiKeyChange, 'key'> | undefined;
  return {
    /** Listen for `submit` in the capture phase: the form then clears the key. */
    submitting(event: Event) {
      const field = (event.target as HTMLFormElement).elements.namedItem(
        'apiKey',
      );
      typed = field instanceof HTMLInputElement && !!field.value.trim();
      choices = undefined;
    },
    async saveDefaults(change: Omit<ApiKeyChange, 'key'>) {
      choices = change;
      if (!typed) await send(change);
    },
    async saveKey(change: ApiKeyChange) {
      // A refusal has to throw: only then does the form not call the key saved.
      if (!(await send({ ...choices, ...change })))
        throw new Error('The key was not saved.');
    },
  };
}

/** Bring the field a refusal is about into view, and put the cursor there. */
export async function showApiKeyProblem(
  root: HTMLElement | undefined,
  key: string | undefined,
  rendered: () => Promise<void>,
) {
  const name = key?.startsWith('ui.connect_ai.key_address')
    ? 'baseUrl'
    : key?.startsWith('ui.connect_ai.key_model')
      ? 'model'
      : 'apiKey';
  if (name !== 'apiKey')
    root?.querySelector<HTMLElement>('[aria-expanded="false"]')?.click();
  await rendered();
  root?.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();
}
