import type { DateLike } from './types.js';

export function formatCents(
  cents: number,
  currency: string,
  locale?: string,
): string {
  if (!Number.isFinite(cents)) return '—';
  const sign = cents < 0 ? -1 : 1;
  const major = (sign * Math.round(Math.abs(cents))) / 100;
  try {
    return new Intl.NumberFormat(locale ?? 'en', {
      style: 'currency',
      currency,
    }).format(major);
  } catch {
    return `${major.toFixed(2)} ${currency}`.trim();
  }
}

export function formatNumber(value: number, locale?: string): string {
  return new Intl.NumberFormat(locale ?? 'en').format(value);
}

export function formatPercent(value: number, locale?: string): string {
  return new Intl.NumberFormat(locale ?? 'en', {
    style: 'percent',
    maximumFractionDigits: 1,
  }).format(value);
}

export function formatDate(value: DateLike, locale?: string): string {
  if (value == null) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(locale ?? 'en', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(date);
}

export function formatDateRange(
  startAt: DateLike,
  endAt: DateLike,
  locale?: string,
): string {
  if (startAt == null && endAt == null) return 'No fixed schedule';
  return `${formatDate(startAt, locale)} – ${formatDate(endAt, locale)}`;
}

export function humanizeKey(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/^\w/, (letter) => letter.toUpperCase());
}
