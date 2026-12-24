import { deserialize } from '$app/forms';
import { invalidateAll } from '$app/navigation';
import { refreshAssistantStatus } from './layout.ts';
export interface SettingOutcome {
  ok: boolean;
  /** The action's success data (probe results, discovery). */
  data?: Record<string, unknown>;
  /** A message safe to show: server failures name no key or secret. */
  error?: string;
  /** The message key of `error`, where the action names one. */
  errorKey?: string;
}

import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
/** Request-local presentation helpers. Canonical persisted command grammar stays unchanged. */
export function createLocalizedSettingsClient(
  shellTranslate: InterfaceTranslator = englishTranslate,
  _locale = 'en',
) {
  async function postSetting(
    action: string,
    payload: unknown,
    options: { reload?: boolean; path?: string } = {},
  ): Promise<SettingOutcome> {
    const body = new FormData();
    body.set('payload', JSON.stringify(payload));
    let response: Response;
    try {
      response = await fetch(`${options.path ?? ''}?/${action}&target=live`, {
        method: 'POST',
        body,
        headers: { 'x-sveltekit-action': 'true' },
      });
    } catch {
      return {
        ok: false,
        error: shellTranslate(
          'app_shell.settings_client.the_app_could_not_be_reached_30fdcd',
        ),
      };
    }
    const result = deserialize(await response.text());
    if (result.type === 'success') {
      if (options.reload !== false) refreshAssistantStatus();
      if (options.reload !== false) await invalidateAll();
      return { ok: true, data: result.data as Record<string, unknown> };
    }
    if (result.type === 'failure') {
      const { key } =
        (result.data as { errorPresentation?: { key?: unknown } } | undefined)
          ?.errorPresentation ?? {};
      return {
        ok: false,
        ...(typeof key === 'string' ? { errorKey: key } : {}),
        error: String(
          (result.data as { error?: unknown } | undefined)?.error ??
            shellTranslate(
              'app_shell.settings_client.the_change_was_refused_fa8fe8',
            ),
        ),
      };
    }
    return {
      ok: false,
      error: shellTranslate(
        'app_shell.settings_client.the_change_failed_a1894a',
      ),
    };
  }
  return { postSetting };
}
export const { postSetting } = createLocalizedSettingsClient();
