import {
  formatLocalizedDate,
  formatLocalizedNumber,
} from '@happyvertical/smrt-ui/i18n/format';
import { messageCatalog } from '../i18n/catalog.js';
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
    /^(?<day>(?<year>[+-]\d{6}|\d{4})-(?<month>\d{2})-(?<date>\d{2}))(?:[T ](?<time>\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?<zone>Z|[+-]\d{2}:?\d{2})?)?$/i.exec(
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
  const { date, day, month, time, year, zone } = parts;
  const calendarDate = new Date(`${day}T00:00:00.000Z`);
  if (
    !Number.isFinite(calendarDate.getTime()) ||
    calendarDate.getUTCFullYear() !== Number(year) ||
    calendarDate.getUTCMonth() + 1 !== Number(month) ||
    calendarDate.getUTCDate() !== Number(date)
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

const emptyScheduleMessages = new Map(
  messageCatalog.messages
    .filter(({ key }) => key === 'marketing.schedule.no_fixed_schedule')
    .map(({ locale, template }) => [locale, template]),
);

function formatEmptySchedule(locale = 'en'): string {
  const english = emptyScheduleMessages.get('en') ?? '—';
  try {
    const { language } = new Intl.Locale(locale);
    return emptyScheduleMessages.get(language) ?? english;
  } catch {
    return english;
  }
}

export function formatDateRange(
  startAt: DateLike,
  endAt: DateLike,
  locale?: string,
): string {
  if (startAt == null && endAt == null) return formatEmptySchedule(locale);
  return `${formatDate(startAt, locale)} – ${formatDate(endAt, locale)}`;
}

export function humanizeKey(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/^\w/, (letter) => letter.toUpperCase());
}
