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

function historicalClues(rows: NativeWorkbookPreview['sales']) {
  return rows.flatMap((row) =>
    productKeys(row).map((product) =>
      JSON.stringify([row.date, row.currency, product]),
    ),
  );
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

  if (
    incoming.sales.length &&
    applied.sales.length &&
    (incoming.sales.some(({ sourceReference }) => !sourceReference) ||
      applied.sales.some(({ sourceReference }) => !sourceReference) ||
      anyShared(
        applied.sales.map(({ sourceReference }) =>
          normalized(sourceReference ?? ''),
        ),
        incoming.sales.map(({ sourceReference }) =>
          normalized(sourceReference ?? ''),
        ),
      ) ||
      anyShared(
        historicalClues(applied.sales),
        historicalClues(incoming.sales),
      ))
  )
    return 'history';

  return null;
}
