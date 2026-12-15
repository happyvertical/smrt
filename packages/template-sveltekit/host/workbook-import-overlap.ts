import type { NativeWorkbookPreview } from './workbook.js';

type Product = Pick<
  NativeWorkbookPreview['opening'][number],
  'product' | 'productKey' | 'sku'
>;

const normalized = (value: string) =>
  value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

function productKeys({ product, productKey, sku }: Product) {
  return [
    `name:${normalized(product)}`,
    ...(sku ? [`sku:${normalized(sku)}`] : []),
    ...(productKey.startsWith('external:') ? [normalized(productKey)] : []),
  ];
}

function anyShared<T>(left: readonly T[], right: readonly T[]) {
  const seen = new Set(left);
  return right.some((entry) => seen.has(entry));
}

function explicitProduct({ productKey, sku }: Product) {
  return !!sku || productKey.startsWith('external:');
}

/** A second opening or history import needs affirmative evidence of a distinct source. */
export function conflictingWorkbookEvidence(
  incoming: NativeWorkbookPreview,
  applied: NativeWorkbookPreview,
): 'opening' | 'history' | null {
  if (
    incoming.opening.length &&
    applied.opening.length &&
    (!incoming.opening.every(explicitProduct) ||
      !applied.opening.every(explicitProduct) ||
      anyShared(
        applied.opening.flatMap(productKeys),
        incoming.opening.flatMap(productKeys),
      ))
  )
    return 'opening';

  if (incoming.sales.length && applied.sales.length) {
    // Explicit receipt and line IDs both need to establish a separate import.
    // Dates and prices can be corrected, and different sales can share a date.
    const identity = (rows: NativeWorkbookPreview['sales']) =>
      rows.map(({ sourceReference, sourceLineIdentity }) => ({
        receipt: sourceReference ? normalized(sourceReference) : '',
        line: sourceLineIdentity ?? '',
      }));
    const retained = identity(applied.sales);
    const candidate = identity(incoming.sales);
    if (
      retained.some(({ receipt, line }) => !receipt || !line) ||
      candidate.some(({ receipt, line }) => !receipt || !line) ||
      anyShared(
        retained.map(({ receipt }) => receipt),
        candidate.map(({ receipt }) => receipt),
      ) ||
      anyShared(
        retained.map(({ line }) => line),
        candidate.map(({ line }) => line),
      )
    )
      return 'history';
  }

  return null;
}
