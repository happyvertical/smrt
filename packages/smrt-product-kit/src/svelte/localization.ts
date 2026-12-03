import type { I18nStore } from '@happyvertical/smrt-ui/i18n';
import { SupportClientError } from './api.js';

const codes = new Set([
  'invalid_request',
  'unauthorized',
  'forbidden',
  'not_found',
  'rate_limited',
  'support_unavailable',
]);
/** Server/driver messages are not interface templates; display a stable localized error class. */
export function supportError(
  error: unknown,
  t: I18nStore['t'],
  fallback: string,
) {
  return error instanceof SupportClientError
    ? t(
        'product_kit.error.' +
          (codes.has(error.code) ? error.code : 'request_failed'),
      )
    : fallback;
}

const categories: Record<string, string> = {
  bug: 'bug',
  feature_request: 'feature_request',
  question: 'question',
  account: 'account',
  other: 'other',
};
export function supportCategoryKey(value: string): string {
  return 'product_kit.category.' + (categories[value] ?? 'other');
}
export function formatSupportDate(
  value: string,
  locale: string,
  timeZone: string,
  t: I18nStore['t'],
): string {
  try {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return t('product_kit.date.unavailable');
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone,
    }).format(date);
  } catch {
    return t('product_kit.date.unavailable');
  }
}
