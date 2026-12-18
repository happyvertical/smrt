import { createHash } from 'node:crypto';
import type { AppDefinition } from './definition.ts';
import { canonical } from './publish.ts';
import { MAX_SALE_LINES } from './sale-posting.ts';
import {
  loadTransactionReferences,
  projectTransactionDocument,
  type TransactionDocument,
  transactionBindingFor,
  transactionReferenceCandidates,
} from './transaction-projection.ts';

export const MAX_TRANSACTION_DOCUMENT_LINES = 500;
type Row = Record<string, unknown>;
type RecordReader = {
  get(model: string, id: string): Promise<Row>;
  related(
    model: string,
    parentField: string,
    parentId: string,
    max: number,
  ): Promise<{ rows: Row[]; overflow: boolean }>;
  references(model: string, ids: string[]): Promise<Row[]>;
  postingState(
    model: string,
    id: string,
  ): Promise<TransactionDocument['postingState']>;
};

/** The reader runs every query on the current authorized worker transaction. */
export async function readRuntimeDocument(
  def: AppDefinition,
  reader: RecordReader,
  model: string,
  id: string,
  counterpartyFallback?: string,
) {
  const binding = transactionBindingFor(def, model);
  if (!binding) return null;
  const row = await reader.get(model, id);
  if (row.id !== id) return null;
  const protectedSale = def.salePosting?.sale.model === model;
  const related = await reader.related(
    binding.lines.model,
    binding.lines.parentField,
    id,
    protectedSale ? MAX_SALE_LINES : MAX_TRANSACTION_DOCUMENT_LINES,
  );
  const postingState = protectedSale
    ? await reader.postingState(model, id)
    : undefined;
  const references = await loadTransactionReferences(
    transactionReferenceCandidates(def, binding, row, related),
    (target, ids) => reader.references(target, ids),
  );
  const document = projectTransactionDocument({
    def,
    binding,
    row,
    related,
    references,
    id,
    postingState,
    counterpartyFallback,
  });
  return { binding, row, related, references, document };
}

/** Bind the review to the scoped projection and the binding it will issue. */
export function documentDraftRevision(
  projection: NonNullable<Awaited<ReturnType<typeof readRuntimeDocument>>>,
) {
  const { binding, row, related, document } = projection;
  return createHash('sha256')
    .update(canonical({ binding, row, related, document }))
    .digest('hex');
}

/** Use a confirmed rule only when the draft lacks its own tax amount. */
export function resolveInvoiceTax(
  subtotal: NonNullable<TransactionDocument['totals']['subtotal']>,
  setting: { mode: 'none' } | { mode: 'rate'; basisPoints: number } | undefined,
): TransactionDocument['totals']['tax'] {
  if (!setting) return;
  const amount = BigInt(subtotal.amountMinor);
  if (amount < 0n) return;
  if (setting.mode === 'none') return { ...subtotal, amountMinor: '0' };
  if (
    !Number.isSafeInteger(setting.basisPoints) ||
    setting.basisPoints < 0 ||
    setting.basisPoints > 10_000
  )
    return;
  return {
    ...subtotal,
    amountMinor: String(
      (amount * BigInt(setting.basisPoints) + 5_000n) / 10_000n,
    ),
  };
}
