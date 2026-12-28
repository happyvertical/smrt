/**
 * Product knowledge base model
 *
 * SMRT auto-generates REST APIs, MCP tools, and TypeScript clients from this class.
 */

import type { Asset } from '@happyvertical/smrt-assets';
import {
  assertValidOwnedAssetRelationship,
  assertValidOwnedAssetSortOrder,
  resolveOwnedAssetsById,
} from '@happyvertical/smrt-assets';
import {
  crossPackageRef,
  field,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import {
  getCurrentTenant,
  TenantScoped,
  tenantId,
} from '@happyvertical/smrt-tenancy';
import { ProductType } from './types';

/**
 * Options for Product initialization
 */
export interface ProductOptions extends SmrtObjectOptions {
  tenantId?: string | null;
  productType?: ProductType;
  name?: string;
  description?: string;
  category?: string;
  manufacturer?: string;
  model?: string;
  price?: number;
  defaultSalesTaxCodeId?: string;
  defaultPurchaseTaxCodeId?: string;
  inStock?: boolean;
  stockCounted?: boolean | null;
  specifications?: Record<string, unknown>;
  tags?: string[];
}

/**
 * Product information for knowledge base queries.
 *
 * STI base — subclasses (e.g. `Material` upstream, `Style`/`Makeup` in the
 * apparel template) share this table via the `_meta_type` discriminator
 * and `productType` field. Optional tenancy lets the same package serve
 * shared global catalogs OR per-merchant catalogs.
 */
@TenantScoped({ mode: 'optional' })
@smrt({
  tableStrategy: 'sti',
  // No `conflictColumns` override: since smrt#2360 a tenant-scoped STI base
  // keys on `(tenant_id, slug, context, _meta_type)` by default — schema
  // index and runtime upsert alike — so two tenants can each own the same
  // slug + type, and a re-save within one tenant still updates in place.
  api: {
    include: ['list', 'get', 'create', 'update'], // Standard CRUD except delete
  },
  mcp: {
    include: ['list', 'get'], // AI tools for product discovery
  },
  cli: { skipApiCheck: true }, // Enable CLI commands for admin
})
export class Product extends SmrtObject {
  /**
   * Tenant ID for multi-tenant isolation.
   * Nullable to support both tenant-scoped and global catalogs.
   */
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  /**
   * STI discriminator. Subclasses override this with their type.
   */
  productType: ProductType = ProductType.PRODUCT;

  @field({
    description: 'The product name, as customers see it.',
    descriptionKey: 'products.fields.product.name.description',
  })
  name = '';
  @field({
    description: 'A few words on what the product is and who it is for.',
    descriptionKey: 'products.fields.product.description.description',
  })
  description = '';
  category = ''; // Reference to category
  manufacturer = '';
  model = '';
  /**
   * Catalog price in **integer minor units** (cents, satoshis).
   *
   * Money is exact, so it is stored as minor units and never as a float —
   * `$19.99` is `1999`. An integer literal is what maps this to an INTEGER
   * column; writing `19.99` here is the bug, and PostgreSQL rejects it with
   * `22P02` while SQLite's affinity silently stores it (#2361).
   *
   * `Material.costPerUnit` is a `Meta<number>` decimal in `_meta_data` rather
   * than a column, so it is unaffected by this rule.
   */
  @field({
    description:
      'The price in minor units (cents), for example 1999 for 19.99.',
    descriptionKey: 'products.fields.product.price.description',
  })
  price = 0;

  /** Default tax code when this product is sold. */
  @crossPackageRef('@happyvertical/smrt-commerce:TaxCode', {
    description: 'The tax code normally used when this product is sold.',
    descriptionKey: 'products.fields.product.defaultsalestaxcodeid.description',
  })
  defaultSalesTaxCodeId = '';

  /** Default tax code when this product is purchased. */
  @crossPackageRef('@happyvertical/smrt-commerce:TaxCode', {
    description: 'The tax code normally used when this product is purchased.',
    descriptionKey:
      'products.fields.product.defaultpurchasetaxcodeid.description',
  })
  defaultPurchaseTaxCodeId = '';
  inStock = true;

  /**
   * Whether stock is counted for this product. Off for labour, services, fees
   * and goods nobody counts: such a product is sold like any other, and no
   * stock is received, counted or issued for it.
   *
   * Counted is the default and what an unset value means, so a row written
   * before this column existed behaves as it always did. Test for
   * `stockCounted === false`.
   */
  @field({
    description:
      'Turn this off for labour, services and fees. They are sold like any other product, and no stock is counted for them.',
    descriptionKey: 'products.fields.product.stockcounted.description',
  })
  stockCounted = true;
  specifications: Record<string, unknown> = {};
  tags: string[] = [];

  constructor(options: ProductOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    // Treat `null` like `undefined`: existing product rows written
    // before the `product_type` column existed hydrate with the field
    // as SQL `NULL`, and without this guard the SmrtObject loader would
    // overwrite the `ProductType.PRODUCT` initializer with `null`. The
    // STI discriminator `_meta_type` still identifies the row's
    // subtype; `productType` is the secondary human-readable label and
    // should fall back to the base default for legacy rows.
    if (options.productType !== undefined && options.productType !== null) {
      this.productType = options.productType;
    }
    this.name = options.name || '';
    this.description = options.description || '';
    this.category = options.category || '';
    this.manufacturer = options.manufacturer || '';
    this.model = options.model || '';
    this.price = options.price || 0;
    if (options.defaultSalesTaxCodeId !== undefined)
      this.defaultSalesTaxCodeId = options.defaultSalesTaxCodeId;
    if (options.defaultPurchaseTaxCodeId !== undefined)
      this.defaultPurchaseTaxCodeId = options.defaultPurchaseTaxCodeId;
    this.inStock = options.inStock !== undefined ? options.inStock : true;
    // Only an explicit `false` turns counting off; see `initialize()`.
    this.stockCounted = options.stockCounted !== false;
    this.specifications = options.specifications || {};
    this.tags = options.tags || [];
  }

  /**
   * The framework applies the loaded columns after the constructor, and a row
   * from before `stock_counted` existed holds SQL `NULL` there. Restate the
   * rule here so such a row stays counted.
   */
  override async initialize(): Promise<this> {
    await super.initialize();
    this.stockCounted = this.stockCounted !== false;
    return this;
  }

  async getSpecification(key: string): Promise<unknown> {
    return this.specifications[key];
  }

  async updateSpecification(key: string, value: unknown): Promise<void> {
    this.specifications[key] = value;
  }

  private async getProductAssetCollection() {
    const { ProductAssetCollection } = await import(
      '../collections/ProductAssetCollection'
    );
    return ProductAssetCollection.create({ db: this.db });
  }
  async getAssets(relationship?: string): Promise<Asset[]> {
    if (!this.id) {
      return [];
    }

    const productAssets = await this.getProductAssetCollection();
    // Don't pass `this.tenantId` here. ProductAsset is @TenantScoped, so the
    // tenancy interceptor auto-filters the underlying list() by the active
    // context. Passing `this.tenantId` would apply a second explicit filter on
    // TOP of the interceptor's — and when this Product is a global/shared row
    // (`tenantId === null`), that second filter would drop every per-tenant
    // link to it. The interceptor is the right boundary: in a tenant scope it
    // returns that tenant's links; outside any scope it returns everything. See
    // the `ProductAsset` model comment about cross-tenant linking.
    const linkedAssets = await productAssets.byLeft(
      this.id,
      relationship ? { relationship } : {},
    );

    // Use the ACTIVE tenant context's tenantId, not `this.tenantId`,
    // when resolving the underlying assets. `resolveOwnedAssetsById`
    // treats its `tenantId` arg as the caller's identity: when set, it
    // enters `withSystemContext` to bypass the interceptor and then
    // includes both that-tenant-owned AND global (tenantId === null)
    // assets in the visible set. Passing `this.tenantId` would force
    // a global Product (`tenantId === null`) running inside a tenant
    // request into the "no caller tenant" branch — the interceptor
    // would then filter to only the tenant's own assets and drop
    // every global asset linked to the shared product. Reading the
    // active context fixes both directions: tenant requests see
    // tenant + global assets; system requests see everything.
    const ctxTenantId = getCurrentTenant()?.tenantId ?? null;
    return resolveOwnedAssetsById(
      this.db,
      linkedAssets.map((link) => link.assetId),
      ctxTenantId,
    );
  }

  async addAsset(
    asset: Asset,
    relationship = 'attachment',
    sortOrder = 0,
  ): Promise<void> {
    if (!this.id || !asset.id) {
      throw new Error('Cannot associate unsaved product or asset');
    }

    assertValidOwnedAssetRelationship(relationship);
    assertValidOwnedAssetSortOrder(sortOrder);

    const productAssets = await this.getProductAssetCollection();
    // Same rationale as `getAssets` — the interceptor's auto-populate sets the
    // new row's `tenantId` from the active context, so we don't hard-wire
    // `this.tenantId`. When this Product is global (`tenantId === null`) but a
    // tenant is linking it, the link should land under that tenant, not under
    // the global namespace.
    await productAssets.attach(this.id, asset.id, {
      relationship,
      sortOrder,
    });
  }

  async removeAsset(assetId: string, relationship?: string): Promise<void> {
    if (!this.id) {
      return;
    }

    const productAssets = await this.getProductAssetCollection();
    // Tenant-scoped delete: pass only the relationship filter and let the
    // interceptor scope the underlying list() to the active tenant, rather
    // than constraining to `this.tenantId` (which on a global product would
    // never match a tenant-owned link). System-style callers without a tenant
    // context sweep every matching row — the existing `detach` semantics.
    await productAssets.detach(
      this.id,
      assetId,
      relationship ? { relationship } : {},
    );
  }
}
