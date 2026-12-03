import { goto, invalidateAll } from '$app/navigation';
import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
/** A failed request remains a failure; navigation happens only after the runtime ends the session. */
export function createLocalizedSignOut(
  translate: InterfaceTranslator = englishTranslate,
) {
  async function signOut(): Promise<void> {
    const response = await fetch('/sign-out?target=live', {
      method: 'POST',
      credentials: 'same-origin',
    });
    if (!response.ok)
      throw new Error(
        translate('app_shell.client.sign_out_failed', {
          status: response.status,
        }),
      );
    await invalidateAll();
    await goto('/');
  }
  return { signOut };
}
export const { signOut } = createLocalizedSignOut();
