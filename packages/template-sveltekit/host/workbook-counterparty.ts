import type { NativeWorkbookMapping } from './workbook.js';

export const conflictingCounterpartyMessage =
  'Grouped sales rows name different counterparties. Correct the mapped values or group the rows as separate sales.';

export function workbookBuyerKey(value: string): string {
  return value.normalize('NFKC').trim().replace(/ +/g, ' ').toLowerCase();
}

export function conflictingWorkbookCounterparties(
  sales: NativeWorkbookMapping['sales'],
  first: string | undefined,
  next: string | undefined,
): boolean {
  if (!first || !next) return false;
  const grouping = sales?.transaction;
  // Implicit buyer labels already use this equivalence for buyer/date grouping.
  if (
    sales?.counterparty === undefined &&
    grouping &&
    'mode' in grouping &&
    grouping.mode === 'buyer-date'
  )
    return workbookBuyerKey(first) !== workbookBuyerKey(next);
  return first !== next;
}
