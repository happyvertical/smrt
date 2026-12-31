/** As many products as one workbook sheet can hold. */
export const MAX_STOCK_PRODUCTS = 20_000;

interface Row {
  productKey: string;
  unit: string;
}
interface ImportedWorkbook {
  preview: { opening: Row[]; sales: Row[] };
  receipt?: { products: { key: string; skuId: string }[] } | null;
}

/**
 * Each imported product's unit, by SKU, as the person approved it with the
 * workbook. Only a suggestion: it is saved through the usual review. Stock
 * units win over sales units, and nothing is offered before the import is done.
 */
export function importedUnits(
  saved: ImportedWorkbook | null | undefined,
): Record<string, string> {
  if (!saved?.receipt) return {};
  const units = new Map(
    [...saved.preview.sales, ...saved.preview.opening].map(
      ({ productKey, unit }) => [productKey, unit.trim()],
    ),
  );
  return Object.fromEntries(
    saved.receipt.products
      .flatMap(({ key, skuId }) => {
        const unit = units.get(key);
        return unit ? [[skuId, unit]] : [];
      })
      .slice(0, MAX_STOCK_PRODUCTS),
  );
}
