import { formatLocalizedDate } from '@happyvertical/smrt-ui/i18n/format';

const OFFSET_FREE_TIMESTAMP =
  /^(?:[+-]\d{6}|\d{4})-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/i;

/** Offset-free ISO timestamps represent UTC before any display-zone conversion. */
export function formatAnalyticsTimestamp(
  value: string | Date | number,
  locale: string,
  timeZone: string,
  fallback: string,
): string {
  const timestamp =
    typeof value === 'string' && OFFSET_FREE_TIMESTAMP.test(value)
      ? `${value.replace(' ', 'T')}Z`
      : value;
  return formatLocalizedDate(timestamp, {
    locale,
    timeZone,
    fallback,
    options: {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    },
  });
}
