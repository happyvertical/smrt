import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { MoneyValidationError } from './money.js';

/**
 * Order lines the stock recipes carry without moving stock (#6503).
 *
 * A product says so itself: `Product.stockCounted === false` (labour, a
 * service, a fee, goods nobody counts). A line that names no SKU at all is
 * the same case. Both are priced, taxed and totalled like any other line.
 * Only a counted line reaches the stock provider.
 */

type CountedProduct = { stockCounted?: boolean | null } | null | undefined;

/** Unset means counted, as it did before the marker existed. */
export function isStockCounted(product: CountedProduct): boolean {
  return product?.stockCounted !== false;
}

/**
 * Whether stock is counted for a product, read once per product on the
 * caller's transaction. A product that cannot be read is counted, so its line
 * meets the same checks as before.
 */
export async function stockCountedReader(
  db: DatabaseInterface,
  tenantId: string,
): Promise<(productId: string | null | undefined) => Promise<boolean>> {
  const { ProductCollection } = await import(
    '@happyvertical/smrt-products/collections'
  );
  const products = await ProductCollection.create({ db });
  const known = new Map<string, boolean>();
  return async (productId) => {
    if (!productId) return true;
    let counted = known.get(productId);
    if (counted === undefined) {
      counted = isStockCounted(
        await products.get({ id: productId, tenantId }, { cache: false }),
      );
      known.set(productId, counted);
    }
    return counted;
  };
}

/** What a draft line records about stock: its unit, and the marker if not counted. */
export type DraftLineStock = { unit: string; stockCounted?: false };

/**
 * Decide a new draft line's unit. A counted product needs the unit the owner
 * approved. A sale takes a product that is not counted without one; a
 * purchase order exists to receive stock, so it refuses such a product.
 */
export function draftLineStock(
  kind: 'market-order-draft' | 'purchase-order-draft',
  approvedUnit: string | undefined,
  product: CountedProduct,
): DraftLineStock {
  if (isStockCounted(product)) {
    if (!approvedUnit)
      throw new MoneyValidationError(
        'INVALID_MONEY_INPUT',
        'A product on this order has no unit in your recording settings. Set the unit there, or choose another product',
      );
    return { unit: approvedUnit };
  }
  if (kind !== 'market-order-draft')
    throw new MoneyValidationError(
      'INVALID_MONEY_INPUT',
      'Stock is not counted for this product, so it cannot go on a purchase order that receives stock',
    );
  return { unit: approvedUnit ?? '', stockCounted: false };
}

/** Stock sales carry lines without stock; purchase orders do not. */
export type StockLinePolicy = 'with-uncounted-lines' | 'counted-lines-only';

/**
 * Whether an order's split into stock lines and other lines is acceptable.
 * A negative count is a receipt saved before the split was recorded.
 */
export function acceptsLineSplit(
  policy: StockLinePolicy,
  stockLineCount: number,
  otherLineCount: number,
): boolean {
  return policy === 'with-uncounted-lines'
    ? otherLineCount >= 0 && stockLineCount + otherLineCount > 0
    : stockLineCount > 0 && otherLineCount === 0;
}
