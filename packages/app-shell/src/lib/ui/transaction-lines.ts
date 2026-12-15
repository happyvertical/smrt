import { transactionLineParents } from '../../engine/transaction-document.ts';
import type { Description } from './types.ts';

type TransactionLineBindings = Pick<
  Description,
  'salePosting' | 'transactions'
>;

export function isTransactionLineModel(
  source: TransactionLineBindings,
  model: string,
): boolean {
  return transactionLineParents(source, model).length > 0;
}

export function isTransactionParentField(
  source: TransactionLineBindings,
  lineModel: string,
  field: string,
  parentModel: string,
): boolean {
  return transactionLineParents(source, lineModel).some(
    (parent) => parent.model === parentModel && parent.field === field,
  );
}
