import type { I18nStore } from '@happyvertical/smrt-ui/i18n';
import { getBrowserAIMessageKey } from '../core/error-message-key.js';

export function renderBrowserAIMessage(
  i18n: Pick<I18nStore, 'hasMessage' | 't'>,
  value: object,
  fallback: string,
): string {
  const key = getBrowserAIMessageKey(value);
  return key && i18n.hasMessage(key) ? i18n.t(key) : fallback;
}
