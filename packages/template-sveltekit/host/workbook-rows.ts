import { createHash } from 'node:crypto';
import type {
  NativeWorkbookPreview,
  WorkbookHistoricalSaleRow,
  WorkbookOpeningRow,
} from './workbook.js';

/** Bind a review to its exact content. */
export function withPreviewDigest(
  facts: Omit<NativeWorkbookPreview, 'previewDigest'>,
): NativeWorkbookPreview {
  return {
    ...facts,
    previewDigest: createHash('sha256')
      .update(JSON.stringify(facts))
      .digest('hex'),
  };
}

/** The codes a row gives its product, whichever column they came from. */
export function productCodes({
  productKey,
  sourceProductKey = productKey,
  sku,
}: Pick<
  WorkbookOpeningRow,
  'productKey' | 'sourceProductKey' | 'sku'
>): string[] {
  // Matching can change the key; only the one from the workbook holds its code.
  const external = /^external:(.*)$/su.exec(sourceProductKey)?.[1];
  return [...new Set([sku, external].filter((code) => code !== undefined))];
}

/** Totals of exactly the rows an import adds. */
export function summarizeWorkbookRows(
  opening: readonly WorkbookOpeningRow[],
  sales: readonly WorkbookHistoricalSaleRow[],
): NativeWorkbookPreview['summary'] {
  const totals = new Map<string, number>();
  for (const { currency, amountMinor } of sales)
    totals.set(currency, (totals.get(currency) ?? 0) + amountMinor);
  return {
    openingRows: opening.length,
    products: new Set(
      [...opening, ...sales].map(({ productKey }) => productKey),
    ).size,
    saleLines: sales.length,
    saleTransactions: new Set(sales.map(({ transactionKey }) => transactionKey))
      .size,
    salesTotalsMinor: Object.fromEntries(
      [...totals].sort(([a], [b]) => a.localeCompare(b)),
    ),
  };
}
