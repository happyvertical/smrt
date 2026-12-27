import type { DatabaseConfig } from '@happyvertical/smrt-core';
import {
  ProductCollection,
  SkuCollection,
} from '@happyvertical/smrt-products/collections';

/**
 * Whether stock is counted for a SKU's product (#6503).
 *
 * Products owns the marker: `Product.stockCounted === false` means labour, a
 * service, a fee or goods nobody counts. Anything else is counted, including
 * a SKU with no readable product, so stock that was posted before the marker
 * existed behaves as it did.
 */
export async function isStockCountedProduct(
  database: DatabaseConfig,
  tenantId: string,
  productId: string | null | undefined,
): Promise<boolean> {
  if (!productId) return true;
  const products = await ProductCollection.create({ db: database });
  const product = await products.get(
    { id: productId, tenantId },
    { cache: false },
  );
  return product?.stockCounted !== false;
}

/**
 * A per-SKU answer for stock-level reads, on the caller's tenant-scoped
 * executor. Hand it to {@link StockLevelsReader.isStockCounted}. A list of
 * levels is not filtered for the caller; this answers which rows to leave
 * out. Each SKU is read once.
 */
export function stockCountedReader({
  database,
  tenantId,
}: {
  database: DatabaseConfig;
  tenantId: string;
}): (skuId: string) => Promise<boolean> {
  const known = new Map<string, Promise<boolean>>();
  return (skuId) => {
    let counted = known.get(skuId);
    if (!counted) {
      counted = (async () => {
        const skus = await SkuCollection.create({ db: database });
        const sku = await skus.get({ id: skuId, tenantId }, { cache: false });
        return isStockCountedProduct(database, tenantId, sku?.productId);
      })();
      known.set(skuId, counted);
    }
    return counted;
  };
}
