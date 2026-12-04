import {
  formatLocalizedDate,
  formatLocalizedNumber,
} from '@happyvertical/smrt-ui/i18n/format';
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

export function formatNumber(value: number, locale = 'en'): string {
  return formatLocalizedNumber(value, { locale, fallback: '—' });
}

export function formatPercent(value: number, locale = 'en'): string {
  return formatLocalizedNumber(value, {
    locale,
    fallback: '—',
    options: { style: 'percent', maximumFractionDigits: 1 },
  });
}

function parseScheduleDate(value: string): Date | undefined {
  const parts =
    /^(?<day>(?:[+-]\d{6}|\d{4})-\d{2}-\d{2})(?:[T ](?<time>\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?<zone>Z|[+-]\d{2}:?\d{2})?)?$/i.exec(
      value,
    )?.groups;
  if (!parts) {
    // Accept the standard reduced-precision ISO and explicitly zoned Date strings.
    if (
      /^(?:[+-]\d{6}|\d{4})(?:-\d{2})?$/.test(value) ||
      / (?:GMT|UTC)(?:[+-]\d{4})?(?: \([^()]*\))?$/i.test(value)
    )
      return new Date(value);
    return;
  }
  const { day, time, zone } = parts;
  const calendarDate = new Date(`${day}T00:00:00.000Z`);
  if (
    !Number.isFinite(calendarDate.getTime()) ||
    calendarDate.toISOString().split('T')[0] !== day
  )
    return;
  return time ? new Date(`${day}T${time}${zone ?? 'Z'}`) : calendarDate;
}

export function formatDate(value: DateLike, locale = 'en'): string {
  const date = typeof value === 'string' ? parseScheduleDate(value) : value;
  return formatLocalizedDate(date, {
    locale,
    fallback: '—',
    options: { dateStyle: 'medium' },
    timeZone: 'UTC',
  });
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
