/** Pure Intl formatting for request-local interfaces; no process-wide locale. */
import { ISO_4217_MINOR_UNITS } from '../components/display/currency-metadata.js';

/** Request-local locale preferences and invalid-value display. */
export interface LocaleFormatOptions {
  /** Active interface locale. */
  locale: string;
  /** Explicit user formatting preference takes precedence over interface locale. */
  formatLocale?: string;
  /** Returned for missing/malformed values or invalid Intl settings. */
  fallback?: string;
}

/** Numeric display options, without persistence coercion. */
export interface NumberFormatOptions extends LocaleFormatOptions {
  options?: Intl.NumberFormatOptions;
}

/** Instant display options with an optional explicit user/application zone. */
export interface DateFormatOptions extends LocaleFormatOptions {
  timeZone?: string;
  options?: Intl.DateTimeFormatOptions;
}

/** Currency display options for safe integer ISO minor units. */
export interface MoneyFormatOptions extends LocaleFormatOptions {
  /** Explicit ISO currency; never inferred from interface language. */
  currency: string;
  options?: Omit<Intl.NumberFormatOptions, 'style' | 'currency'>;
}

/** Format numbers without converting strings or changing persisted values. */
export function formatLocalizedNumber(
  value: unknown,
  settings: NumberFormatOptions,
): string {
  const { locale, formatLocale, fallback = '–', options } = settings;
  if (
    typeof value !== 'bigint' &&
    (typeof value !== 'number' || !Number.isFinite(value))
  )
    return fallback;
  try {
    return new Intl.NumberFormat(formatLocale ?? locale, options).format(value);
  } catch {
    return fallback;
  }
}

/** Format an instant; callers supply the application/user zone for stable SSR. */
export function formatLocalizedDate(
  value: unknown,
  settings: DateFormatOptions,
): string {
  const { locale, formatLocale, timeZone, fallback = '–', options } = settings;
  if (
    !(value instanceof Date) &&
    typeof value !== 'string' &&
    typeof value !== 'number'
  )
    return fallback;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return fallback;
  if (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    date.toISOString().slice(0, 10) !== value
  )
    return fallback;
  try {
    return new Intl.DateTimeFormat(formatLocale ?? locale, {
      ...options,
      ...(timeZone === undefined ? {} : { timeZone }),
    }).format(date);
  } catch {
    return fallback;
  }
}

/** Format safe integer ISO minor units without a floating point division. */
export function formatLocalizedMoney(
  value: unknown,
  settings: MoneyFormatOptions,
): string {
  const { locale, formatLocale, currency, fallback = '–', options } = settings;
  if (typeof value !== 'number' || !Number.isSafeInteger(value))
    return fallback;
  const code =
    typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  const digits = ISO_4217_MINOR_UNITS.get(code);
  if (digits == null) return fallback;
  const minor = BigInt(value);
  const negative = minor < 0n;
  const absolute = negative ? -minor : minor;
  const scale = 10n ** BigInt(digits);
  const exact =
    `${negative ? '-' : ''}${absolute / scale}.${(absolute % scale).toString().padStart(digits, '0')}` as Intl.StringNumericLiteral;
  try {
    return new Intl.NumberFormat(formatLocale ?? locale, {
      ...options,
      style: 'currency',
      currency: code,
    }).format(digits === 0 ? minor : exact);
  } catch {
    return fallback;
  }
}
