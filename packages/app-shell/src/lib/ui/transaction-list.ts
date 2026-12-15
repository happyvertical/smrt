import type { TransactionBinding } from '../../engine/definition.ts';
import { selectColumns } from './columns.ts';
import type { ModelInfo } from './types.ts';

/** Official document first cells display the counterparty independently of
 * the document title/number and its editable reference ID. */
export function documentCounterpartyField(
  transaction?: TransactionBinding,
): string | undefined {
  if (transaction?.kind === 'invoice' || transaction?.kind === 'purchase-order')
    return transaction.header.counterparty;
}

/** Bound transaction fields are listed in reading order before extra columns. */
export function transactionListColumns(
  info: Pick<ModelInfo, 'fields'>,
  transaction: TransactionBinding | undefined,
  max = 5,
) {
  if (!transaction) return selectColumns(info, max);
  const { counterparty, date, total, reference, status } = transaction.header;
  const fields = selectColumns(info, Infinity);
  const primary = [
    ...new Set([counterparty, date, total, reference, status]),
  ].flatMap((name) => fields.filter((field) => field.name === name));
  return [
    ...primary,
    ...fields.filter((field) => !primary.includes(field)),
  ].slice(0, max);
}
