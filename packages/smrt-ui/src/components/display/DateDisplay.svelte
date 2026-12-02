<script lang="ts">
/**
 * DateDisplay - Formats and displays dates
 *
 * Supports various format options and relative time display.
 */

import { formatLocalizedDate } from '../../i18n/format.js';
import { useI18n } from '../../i18n/use-i18n.js';

const i18n = useI18n();

/** Props for DateDisplay component */
export interface Props {
  /** Date to display (Date, ISO string, or timestamp) */
  date: Date | string | number | null | undefined;
  /** Display format */
  format?: 'short' | 'medium' | 'long' | 'relative';
  /** Fallback text when date is null/undefined */
  fallback?: string;
  /** Show time along with date */
  showTime?: boolean;
  /** Explicit formatting locale (defaults to the active interface locale) */
  locale?: string;
  /** IANA zone for timestamps and relative calendar-day boundaries. */
  timeZone?: string;
  /** Optional CSS class */
  class?: string;
}

const {
  date,
  format = 'medium',
  fallback = '–',
  showTime = false,
  locale,
  timeZone,
  class: className = '',
}: Props = $props();

const isCalendarDate = $derived(
  typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date),
);

// Bare dates denote a calendar day, never a browser-local instant.
const parsedDate = $derived.by(() => {
  if (date === null || date === undefined) return null;
  if (date instanceof Date) return Number.isNaN(date.getTime()) ? null : date;
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  if (isCalendarDate && d.toISOString().slice(0, 10) !== date) return null;
  return d;
});

// Format options for Intl.DateTimeFormat
const dateOptions: Record<string, Intl.DateTimeFormatOptions> = {
  short: { month: 'short', day: 'numeric' },
  medium: { year: 'numeric', month: 'short', day: 'numeric' },
  long: { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' },
};

// Convert zone-local Gregorian dates to ordinals so DST does not alter day counts.
function calendarDay(d: Date, zone?: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(d);
  const part = (type: string) =>
    Number(parts.find((entry) => entry.type === type)?.value);
  const midnight = new Date(0);
  midnight.setUTCFullYear(part('year'), part('month') - 1, part('day'));
  return midnight.getTime() / 86400000;
}

function relative(amount: number, unit: Intl.RelativeTimeFormatUnit): string {
  return new Intl.RelativeTimeFormat(locale ?? i18n.locale, {
    numeric: 'auto',
    style: 'short',
  }).format(amount, unit);
}

function formatCalendarRelative(d: Date): string {
  const now = new Date();
  const days =
    calendarDay(now, timeZone) -
    (isCalendarDate ? d.getTime() / 86400000 : calendarDay(d, timeZone));
  if (days === 0) {
    if (isCalendarDate || d > now) return relative(0, 'day');
    const minutes = Math.floor((now.getTime() - d.getTime()) / 60000);
    if (minutes === 0) return relative(0, 'second');
    return minutes < 60
      ? relative(-minutes, 'minute')
      : relative(-Math.floor(minutes / 60), 'hour');
  }
  if (days === 1) return relative(-1, 'day');
  if (days === -1) return relative(1, 'day');
  const count = Math.abs(days);
  const [amount, unit] =
    count < 7
      ? [count, 'days']
      : count < 30
        ? [Math.floor(count / 7), 'weeks']
        : count < 365
          ? [Math.floor(count / 30), 'months']
          : [Math.floor(count / 365), 'years'];
  return relative(
    days < 0 ? amount : -amount,
    unit as Intl.RelativeTimeFormatUnit,
  );
}

// Preserve duration-based relative defaults for instant inputs without a zone.
function formatRelative(d: Date): string {
  if (timeZone !== undefined || isCalendarDate)
    return formatCalendarRelative(d);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHours = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHours / 24);
  const diffWeeks = Math.floor(diffDays / 7);
  const diffMonths = Math.floor(diffDays / 30);
  const diffYears = Math.floor(diffDays / 365);

  // Future dates
  if (diffMs < 0) {
    const absDiffDays = Math.abs(diffDays);
    if (absDiffDays === 0) return relative(0, 'day');
    if (absDiffDays === 1) return relative(1, 'day');
    if (absDiffDays < 7) return relative(absDiffDays, 'day');
    if (absDiffDays < 30) return relative(Math.abs(diffWeeks), 'week');
    if (absDiffDays < 365) return relative(Math.abs(diffMonths), 'month');
    return relative(Math.abs(diffYears), 'year');
  }

  // Past dates
  if (diffSec < 60) return relative(0, 'second');
  if (diffMin < 60) return relative(-diffMin, 'minute');
  if (diffHours < 24) return relative(-diffHours, 'hour');
  if (diffDays === 1) return relative(-1, 'day');
  if (diffDays < 7) return relative(-diffDays, 'day');
  if (diffWeeks < 4) return relative(-diffWeeks, 'week');
  if (diffMonths < 12) return relative(-diffMonths, 'month');
  return relative(-diffYears, 'year');
}

// Format the date
const formatted = $derived.by(() => {
  if (!parsedDate) return fallback;

  try {
    if (format === 'relative') return formatRelative(parsedDate);

    const options = {
      ...dateOptions[format],
      timeZone: isCalendarDate ? 'UTC' : timeZone,
    };
    if (showTime && !isCalendarDate) {
      options.hour = 'numeric';
      options.minute = '2-digit';
    }
    return formatLocalizedDate(parsedDate, {
      locale: i18n.locale,
      formatLocale: locale,
      options,
      fallback,
    });
  } catch (error) {
    if (error instanceof RangeError) return fallback;
    throw error;
  }
});

// ISO string for datetime attribute
const isoString = $derived(
  isCalendarDate && parsedDate
    ? String(date)
    : (parsedDate?.toISOString() ?? ''),
);
</script>

{#if parsedDate}
  <time class="smrt-date-display__root {className}" datetime={isoString} data-smrt-component="DateDisplay">
    {formatted}
  </time>
{:else}
  <span class="smrt-date-display__root smrt-date-display__fallback {className}" data-smrt-component="DateDisplay">
    {fallback}
  </span>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-date-display__root {
    white-space: nowrap;
  }
}

@layer smrt.theme {
  .smrt-date-display__fallback {
    color: var(--smrt-color-on-surface-variant);
    font-style: italic;
  }
}

</style>
