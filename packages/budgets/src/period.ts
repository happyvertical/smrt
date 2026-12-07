/**
 * Calendar-date window arithmetic for budget periods. Dates are UTC
 * `YYYY-MM-DD` strings (the same shape as `Expense.incurredOn`); no time zone
 * conversion happens here.
 *
 * @packageDocumentation
 */

import { BudgetError, type BudgetInterval, type BudgetTerms } from './types.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** True for a real calendar date written `YYYY-MM-DD`. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function toMs(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`);
}

function toDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const year = Math.floor(total / 12);
  const month = total - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return toDate(Date.UTC(year, month, Math.min(d, last)));
}

function shift(start: string, interval: BudgetInterval, steps: number): string {
  switch (interval) {
    case 'day':
      return toDate(toMs(start) + steps * DAY_MS);
    case 'week':
      return toDate(toMs(start) + steps * 7 * DAY_MS);
    case 'month':
      return addMonths(start, steps);
    case 'quarter':
      return addMonths(start, steps * 3);
    case 'year':
      return addMonths(start, steps * 12);
  }
}

/** The window a budget is in force for on a given day. */
export interface BudgetWindow {
  /** False when the day lies outside the budget's period entirely. */
  inPeriod: boolean;
  /** First day of the window, or empty when unbounded. */
  from: string;
  /** Last day (inclusive) of the window, or empty when unbounded. */
  to: string;
}

/**
 * The period window containing `today` (a UTC `YYYY-MM-DD`).
 *
 * One-off: `[startsOn, endsOn]`, either end may be empty (open). Recurring:
 * the interval-long window that contains `today`, counted from `startsOn`;
 * before `startsOn` nothing is in period.
 */
export function windowFor(
  terms: Pick<BudgetTerms, 'periodKind' | 'interval' | 'startsOn' | 'endsOn'>,
  today: string,
): BudgetWindow {
  if (terms.periodKind === 'one_off') {
    const from = terms.startsOn;
    const to = terms.endsOn;
    const inPeriod = (!from || today >= from) && (!to || today <= to);
    return { inPeriod, from, to };
  }
  const interval = terms.interval as BudgetInterval;
  const start = terms.startsOn;
  if (!start || !interval || today < start) {
    return { inPeriod: false, from: start, to: '' };
  }
  let step = 0;
  if (interval === 'day' || interval === 'week') {
    const span = interval === 'day' ? 1 : 7;
    step = Math.floor((toMs(today) - toMs(start)) / DAY_MS / span);
  } else {
    const months = interval === 'month' ? 1 : interval === 'quarter' ? 3 : 12;
    const [sy, sm] = start.split('-').map(Number) as [number, number];
    const [ty, tm] = today.split('-').map(Number) as [number, number];
    step = Math.floor((ty * 12 + tm - (sy * 12 + sm)) / months);
    while (step > 0 && shift(start, interval, step) > today) step -= 1;
    while (shift(start, interval, step + 1) <= today) step += 1;
  }
  const from = shift(start, interval, step);
  const next = shift(start, interval, step + 1);
  return { inPeriod: true, from, to: toDate(toMs(next) - DAY_MS) };
}

/**
 * Validate period fields, throwing `BUDGET_INVALID` on any inconsistency.
 */
export function assertPeriod(
  terms: Pick<BudgetTerms, 'periodKind' | 'interval' | 'startsOn' | 'endsOn'>,
): void {
  const { periodKind, interval, startsOn, endsOn } = terms;
  if (startsOn && !isCalendarDate(startsOn)) {
    throw new BudgetError('BUDGET_INVALID', 'startsOn must be YYYY-MM-DD.');
  }
  if (endsOn && !isCalendarDate(endsOn)) {
    throw new BudgetError('BUDGET_INVALID', 'endsOn must be YYYY-MM-DD.');
  }
  if (periodKind === 'one_off') {
    if (interval) {
      throw new BudgetError(
        'BUDGET_INVALID',
        'A one-off budget has no interval.',
      );
    }
    if (startsOn && endsOn && endsOn < startsOn) {
      throw new BudgetError('BUDGET_INVALID', 'endsOn is before startsOn.');
    }
    return;
  }
  if (periodKind !== 'recurring') {
    throw new BudgetError(
      'BUDGET_INVALID',
      "periodKind must be 'one_off' or 'recurring'.",
    );
  }
  if (!['day', 'week', 'month', 'quarter', 'year'].includes(interval)) {
    throw new BudgetError(
      'BUDGET_INVALID',
      'A recurring budget needs an interval: day, week, month, quarter or year.',
    );
  }
  if (!startsOn) {
    throw new BudgetError(
      'BUDGET_INVALID',
      'A recurring budget needs startsOn.',
    );
  }
  if (endsOn) {
    throw new BudgetError(
      'BUDGET_INVALID',
      'A recurring budget has no endsOn; close the budget instead.',
    );
  }
}
