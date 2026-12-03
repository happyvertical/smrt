import {
  formatLocalizedDate,
  formatLocalizedNumber,
  useI18n as useSharedI18n,
} from '@happyvertical/smrt-ui/i18n';

const countVariables = new Set([
  'count',
  'used',
  'extracted',
  'events',
  'corrections',
  'accepted',
  'skipped',
  'failed',
  'completed',
  'total',
]);
/** Per-component locale access; numeric display never changes persisted inputs. */
export function useI18n() {
  const store = useSharedI18n();
  const number = (value: number | bigint, options?: Intl.NumberFormatOptions) =>
    formatLocalizedNumber(value, { locale: store.locale, options });
  return {
    get locale() {
      return store.locale;
    },
    number,
    date: (value: unknown, options?: Intl.DateTimeFormatOptions) =>
      formatLocalizedDate(value, {
        locale: store.locale,
        timeZone: options?.timeZone ?? 'UTC',
        options:
          options && Object.keys(options).some((key) => key !== 'timeZone')
            ? options
            : {
                year: 'numeric',
                month: 'numeric',
                day: 'numeric',
                hour: 'numeric',
                minute: 'numeric',
                second: 'numeric',
              },
      }),
    hasMessage: (key: string) => store.hasMessage(key),
    t: Object.assign(
      (key: string, variables?: Record<string, unknown>): string =>
        store.t(
          key,
          variables
            ? Object.fromEntries(
                Object.entries(variables).map(([name, value]) => [
                  name,
                  countVariables.has(name) &&
                  (typeof value === 'number' || typeof value === 'bigint')
                    ? number(value)
                    : value,
                ]),
              )
            : undefined,
        ),
      { hasMessage: (key: string) => store.hasMessage(key) },
    ),
  };
}
