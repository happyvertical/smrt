import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { getTenantId, isSystemContext } from '@happyvertical/smrt-tenancy';

/** Saved provider choice and approved location and units for this stock binding. */
export interface CommerceRecipeStockBinding {
  id: string;
  locationId: string;
  skuUnits: Readonly<Record<string, string>>;
}

interface StockLocationTarget {
  database: DatabaseInterface;
  tenantId: string;
  locationId: string;
}

/** The installed stock provider checks its own tenant location on this executor. */
export type CommerceStockLocationValidator = (
  target: StockLocationTarget,
) => boolean | Promise<boolean>;

const NATIVE_BINDING_ID = 'stock-market-v1';

function ownData(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  );
}

function field(value: Record<string, unknown>, name: string): unknown {
  return Object.getOwnPropertyDescriptor(value, name)?.value;
}

function nonempty(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.trim() === value
  );
}

function stockBinding(
  value: unknown,
  id: unknown,
): CommerceRecipeStockBinding | null {
  if (!ownData(value) || !nonempty(id)) return null;
  const locationId = field(value, 'locationId');
  const units = field(value, 'skuUnits');
  if (!nonempty(locationId) || !ownData(units)) return null;
  const keys = Object.keys(units);
  if (!keys.length) return null;
  const entries: [string, string][] = [];
  for (const skuId of keys) {
    const unit = field(units, skuId);
    if (!nonempty(skuId) || !nonempty(unit)) return null;
    entries.push([skuId, unit]);
  }
  return { id, locationId, skuUnits: Object.fromEntries(entries) };
}

/** Read durable native cookbook settings without changing their binding identity. */
export function normalizeCommerceStockBindingSettings(
  settings: unknown,
): CommerceRecipeStockBinding | null {
  return stockBinding(settings, NATIVE_BINDING_ID);
}

/** Read a package caller's already-named binding without changing its identity. */
export function normalizeCommerceRecipeStockBinding(
  value: unknown,
): CommerceRecipeStockBinding | null {
  return ownData(value) ? stockBinding(value, field(value, 'id')) : null;
}

type StockCatalogTarget = {
  id?: string | null;
  tenantId?: string | null;
};

/** This tenant's stock item, hidden or not. New lines also need it active. */
export function isTenantCommerceStockSku<
  T extends StockCatalogTarget & { productId: string },
>(sku: T | null | undefined, tenantId: string, skuId: string): sku is T {
  return (
    sku?.id === skuId && sku.tenantId === tenantId && nonempty(sku.productId)
  );
}

export function isCurrentCommerceStockProduct<T extends StockCatalogTarget>(
  product: T | null | undefined,
  tenantId: string,
  productId: string,
): product is T & { id: string } {
  return product?.id === productId && product.tenantId === tenantId;
}

interface CommerceStockTargets {
  database: DatabaseInterface;
  tenantId: string;
  validateLocation: CommerceStockLocationValidator;
}

/** Check a selected provider location and its current tenant SKU/product targets. */
export async function validateCommerceStockBindingTargets({
  database,
  tenantId,
  validateLocation,
  binding,
}: CommerceStockTargets & {
  binding: CommerceRecipeStockBinding;
}): Promise<boolean> {
  const activeTenant = getTenantId();
  const normalized = normalizeCommerceRecipeStockBinding(binding);
  if (
    !normalized ||
    !nonempty(tenantId) ||
    isSystemContext() ||
    (activeTenant && activeTenant !== tenantId)
  )
    return false;
  if (
    !(await validateLocation({
      database,
      tenantId,
      locationId: normalized.locationId,
    }))
  )
    return false;

  const { ProductCollection, SkuCollection } = await import(
    '@happyvertical/smrt-products/collections'
  );
  const skus = await SkuCollection.create({ db: database });
  const skuIds = Object.keys(normalized.skuUnits);
  const rows = await skus.list({ where: { id: skuIds, tenantId } });
  const found = new Map(rows.map((sku) => [sku.id, sku]));
  const productIds = new Set<string>();
  for (const skuId of skuIds) {
    const sku = found.get(skuId);
    // A hidden product keeps its approved unit: its open and posted orders may
    // still need it, and hiding one product must not turn recording off.
    if (!isTenantCommerceStockSku(sku, tenantId, skuId)) return false;
    productIds.add(sku.productId);
  }

  // Product.inStock is availability. A purchase receipt may replenish an empty product.
  const products = await ProductCollection.create({ db: database });
  const current = await products.list({
    where: { id: [...productIds], tenantId },
  });
  const byId = new Map(current.map((product) => [product.id, product]));
  return [...productIds].every((id) =>
    isCurrentCommerceStockProduct(byId.get(id), tenantId, id),
  );
}

/** Validate serialized native settings at review on the host's admitted executor. */
export async function validateCommerceStockBindingSettings({
  settings,
  ...target
}: CommerceStockTargets & { settings: unknown }): Promise<boolean> {
  const binding = normalizeCommerceStockBindingSettings(settings);
  return (
    binding !== null &&
    validateCommerceStockBindingTargets({ ...target, binding })
  );
}

/**
 * Why a stock item's code cannot change now, or nothing when it can. Posting
 * and issuing check the code copied onto the order against the catalog.
 */
export async function openOrderCodeReason({
  database,
  tenantId,
  skuId,
}: {
  database: DatabaseInterface;
  tenantId: string;
  skuId: string;
}): Promise<string | undefined> {
  const { ContractCollection } = await import(
    './collections/ContractCollection.js'
  );
  const { ContractLineItemCollection } = await import(
    './collections/ContractLineItemCollection.js'
  );
  const lines = await (
    await ContractLineItemCollection.create({ db: database })
  ).list({ where: { skuId, tenantId } });
  const ids = [...new Set(lines.map(({ contractId }) => contractId))];
  const contracts = await ContractCollection.create({ db: database });
  for (let at = 0; at < ids.length; at += 500) {
    const [open] = await contracts.list({
      where: {
        tenantId,
        'id in': ids.slice(at, at + 500),
        status: 'draft',
        'contractType in': ['order', 'purchase_order'],
      },
      limit: 1,
    });
    if (open)
      return 'This product is on an order that is still a draft. Finish or cancel that draft first, then change the code. You can change the name now.';
  }
  return undefined;
}
