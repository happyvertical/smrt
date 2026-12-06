import type { I18nStore } from '@happyvertical/smrt-ui/i18n';
import { M } from '../i18n/messages.js';
import { SupportClientError } from './api.js';

export type SupportAlertKey = keyof typeof M;

const errorKeys = new Map<string, SupportAlertKey>([
  ['invalid_request', M['product_kit.error.invalid_request']],
  ['unauthorized', M['product_kit.error.unauthorized']],
  ['forbidden', M['product_kit.error.forbidden']],
  ['not_found', M['product_kit.error.not_found']],
  ['rate_limited', M['product_kit.error.rate_limited']],
  ['support_unavailable', M['product_kit.error.support_unavailable']],
]);

/** Keep the owning key until render so catalog edits and locale switches stay live. */
export function supportErrorKey(
  error: unknown,
  fallback: SupportAlertKey,
): SupportAlertKey {
  return error instanceof SupportClientError
    ? (errorKeys.get(error.code) ?? M['product_kit.error.request_failed'])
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
