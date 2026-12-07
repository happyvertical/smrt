/**
 * Normalization and validation of a budget's terms, shared by the model's
 * save path and the service so callers see a `BudgetError` (not a wrapped
 * save failure) before anything is written.
 *
 * @packageDocumentation
 */

import { assertPeriod } from './period.js';
import { BudgetError, type BudgetInterval, type BudgetTerms } from './types.js';

/**
 * Trim and upper-case the text terms, then check every rule, returning the
 * normalized terms.
 *
 * @throws {BudgetError} `BUDGET_INVALID` on the first problem.
 */
export function normalizeTerms(input: BudgetTerms): BudgetTerms {
  const terms: BudgetTerms = {
    currency: String(input.currency ?? '')
      .trim()
      .toUpperCase(),
    plannedMinor: input.plannedMinor,
    capMinor: input.capMinor ?? 0,
    periodKind: input.periodKind ?? 'one_off',
    interval: String(input.interval ?? '').trim() as BudgetInterval | '',
    startsOn: String(input.startsOn ?? '').trim(),
    endsOn: String(input.endsOn ?? '').trim(),
  };
  if (!/^[A-Z]{3}$/.test(terms.currency)) {
    throw new BudgetError(
      'BUDGET_INVALID',
      'currency must be a three-letter ISO 4217 code.',
    );
  }
  if (!Number.isSafeInteger(terms.plannedMinor) || terms.plannedMinor < 1) {
    throw new BudgetError(
      'BUDGET_INVALID',
      'plannedMinor must be a positive integer number of minor units.',
    );
  }
  if (
    !Number.isSafeInteger(terms.capMinor) ||
    terms.capMinor < 0 ||
    (terms.capMinor > 0 && terms.capMinor < terms.plannedMinor)
  ) {
    throw new BudgetError(
      'BUDGET_INVALID',
      'capMinor must be 0 (no extra cap) or an integer of at least plannedMinor.',
    );
  }
  assertPeriod(terms);
  return terms;
}
