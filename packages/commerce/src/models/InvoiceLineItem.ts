/**
 * InvoiceLineItem model - individual items on an invoice
 * @packageDocumentation
 */

import {
  crossPackageRef,
  field,
  foreignKey,
  SmrtObject,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import {
  DOCUMENT_MONEY_READ_REBIND,
  DOCUMENT_MONEY_WRITE,
  type DocumentMoneyReadRebindCapability,
  type DocumentMoneyWriteCapability,
} from '../document-money-internal.js';
import { MoneyValidationError } from '../money.js';
import type {
  InvoiceCreditCalculationBasis,
  InvoiceLineItemOptions,
  InvoiceTaxComponentSnapshot,
} from '../types/index.js';

/**
 * InvoiceLineItem represents a single line item on an invoice.
 *
 * Line items contain details of what is being billed, including
 * quantity, pricing, and optional source tracking (e.g., from ad campaigns).
 *
 * @example
 * ```typescript
 * const lineItem = await lineItems.create({
 *   invoiceId: invoice.id,
 *   description: 'Display Advertising - Summer Campaign',
 *   quantity: 50000,  // impressions
 *   unitPrice: 1,     // 1 cent per impression (minor units)
 *   taxRate: 0.05,
 *   sourceType: 'campaign',
 *   sourceId: 'campaign-uuid',
 *   periodStart: new Date('2025-06-01'),
 *   periodEnd: new Date('2025-06-30')
 * });
 * ```
 */
@TenantScoped({ mode: 'optional' })
@smrt({
  api: {
    include: ['list', 'get', 'create', 'update', 'delete'],
    writable: [
      'invoiceId',
      'description',
      'sku',
      'productId',
      'quantity',
      'unitPrice',
      'discount',
      'discountType',
      'discountRate',
      'taxRate',
      'taxMode',
      'taxCodeId',
      'sourceType',
      'sourceId',
      'periodStart',
      'periodEnd',
      'revenueAccountId',
      'sortOrder',
    ],
  },
  mcp: { include: ['list', 'get'] },
  cli: { skipApiCheck: true },
})
export class InvoiceLineItem extends SmrtObject {
  /** @internal Collection read guard returns this snapshot on its root DB. */
  rebindMoneyRead(
    capability: DocumentMoneyReadRebindCapability,
    db: DatabaseInterface,
  ): this {
    if (capability !== DOCUMENT_MONEY_READ_REBIND)
      throw new MoneyValidationError(
        'FROZEN_DOCUMENT',
        'Invoice line read rebinding requires the owning capability',
      );
    this._db = db;
    this.options.db = db;
    return this;
  }

  /**
   * Tenant ID for multi-tenant isolation
   * Nullable to support both tenant-scoped and global invoice line items
   */
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  /**
   * Parent invoice
   */
  @field({
    description: 'The invoice this line belongs to.',
    descriptionKey: 'commerce.fields.invoicelineitem.invoiceid.description',
  })
  @foreignKey('Invoice', { role: 'items' })
  invoiceId: string = '';

  @foreignKey('InvoiceLineItem', { nullable: true })
  creditedLineId: string | null = null;

  @field({
    description:
      'Frozen source basis used to cap and reproduce an issued credit line.',
    descriptionKey:
      'commerce.fields.invoicelineitem.creditcalculationbasisjson.description',
    ui: { hidden: true },
  })
  creditCalculationBasisJson = '';

  get creditCalculationBasis(): InvoiceCreditCalculationBasis | null {
    try {
      const value: unknown = JSON.parse(this.creditCalculationBasisJson);
      if (!value || typeof value !== 'object' || !('kind' in value))
        return null;
      const basis = value as Record<string, unknown>;
      if (
        (basis.kind !== 'quantity' && basis.kind !== 'net_amount') ||
        typeof basis.sourceQuantity !== 'string' ||
        !Number.isSafeInteger(basis.sourceUnitPrice) ||
        (basis.sourceDiscountType !== 'none' &&
          basis.sourceDiscountType !== 'percent' &&
          basis.sourceDiscountType !== 'amount') ||
        typeof basis.sourceDiscountRate !== 'string' ||
        !Number.isSafeInteger(basis.sourceDiscountMinor) ||
        (basis.kind === 'quantity' && typeof basis.quantity !== 'string') ||
        (basis.kind === 'net_amount' && !Number.isSafeInteger(basis.netMinor))
      )
        return null;
      return basis as unknown as InvoiceCreditCalculationBasis;
    } catch {
      return null;
    }
  }

  set creditCalculationBasis(value: InvoiceCreditCalculationBasis | null) {
    this.creditCalculationBasisJson = value ? JSON.stringify(value) : '';
  }

  /**
   * Item description
   */
  @field({
    description: 'What is being billed on this line.',
    descriptionKey: 'commerce.fields.invoicelineitem.description.description',
  })
  description: string = '';

  /**
   * SKU or item code
   */
  sku: string = '';

  @crossPackageRef('@happyvertical/smrt-products:Product', { nullable: true })
  productId: string | null = null;

  /** Nonnegative decimal quantity (hours, weight, units), up to six fractional digits. */
  @field({
    description: 'How many.',
    descriptionKey: 'commerce.fields.invoicelineitem.quantity.description',
  })
  quantity: number = 1.0;

  /**
   * Unit price before discount, in **integer minor units** (cents, satoshis),
   * in the document's pricing mode: tax-inclusive when its `lineAmountType`
   * is `inclusive`.
   *
   * Money is exact, so it is stored as minor units and never as a float —
   * `$19.99` is `1999`. An integer literal is what maps this to an INTEGER
   * column (#2361).
   */
  @field({
    description:
      "The price of one, before discount; includes tax when the document's prices include tax.",
    descriptionKey: 'commerce.fields.invoicelineitem.unitprice.description',
    ui: { format: 'money' },
  })
  unitPrice: number = 0;

  /**
   * Discount amount (flat, not percentage), in integer minor units (#2361).
   */
  @field({ ui: { format: 'money' } })
  discount: number = 0;

  discountType: 'none' | 'percent' | 'amount' = 'none';

  @field({ type: 'decimal' })
  discountRate = '0.0';

  /**
   * Tax rate as a decimal fraction (e.g., 0.05 for 5%).
   *
   * A genuine rate, not money: it is inherently fractional, so the `0.0`
   * initializer is load-bearing and maps it to a DECIMAL column. INTEGER would
   * truncate every rate to 0 (#2361).
   */
  @field({
    description:
      'The stored fractional tax rate for this line (0.05 means 5%).',
    descriptionKey: 'commerce.fields.invoicelineitem.taxrate.description',
  })
  taxRate: number = 0.0;

  taxMode: 'inherit' | 'override' = 'inherit';

  @foreignKey('TaxCode', { nullable: true })
  taxCodeId: string | null = null;

  @field({ ui: { hidden: true } })
  taxCodeCode: string | null = null;

  @field({ ui: { hidden: true } })
  taxCodeName: string | null = null;

  @field({ ui: { hidden: true } })
  taxComponentsJson: string | null = null;

  get taxComponents(): InvoiceTaxComponentSnapshot[] {
    if (this.taxComponentsJson === null) return [];
    try {
      const value: unknown = JSON.parse(this.taxComponentsJson);
      if (!Array.isArray(value)) return [];
      return value.filter(
        (entry): entry is InvoiceTaxComponentSnapshot =>
          !!entry &&
          typeof entry === 'object' &&
          typeof (entry as InvoiceTaxComponentSnapshot).taxComponentId ===
            'string' &&
          typeof (entry as InvoiceTaxComponentSnapshot).name === 'string' &&
          typeof (entry as InvoiceTaxComponentSnapshot).percent === 'string' &&
          Number.isSafeInteger((entry as InvoiceTaxComponentSnapshot).taxMinor),
      );
    } catch {
      return [];
    }
  }

  set taxComponents(value: InvoiceTaxComponentSnapshot[]) {
    this.taxComponentsJson = JSON.stringify(value);
  }

  /** Exact sum of frozen component taxes, in integer minor units. */
  @field({ ui: { format: 'money' } })
  taxAmount = 0;

  /** Stable document snapshot identity; ordinary lifecycle saves do not change it. */
  @field({ ui: { hidden: true } })
  moneySnapshotId = '';

  /**
   * Calculated line amount, in integer minor units (#2361): net of discount
   * and before tax for `exclusive` / `none` documents, and tax-inclusive for
   * `inclusive` ones; {@link taxAmount} holds the tax.
   */
  @field({
    description:
      "The line amount: net of discount, and including tax only when the document's prices include tax.",
    descriptionKey: 'commerce.fields.invoicelineitem.amount.description',
    ui: { format: 'money' },
  })
  amount: number = 0;

  // ============================================================================
  // Source Tracking
  // ============================================================================

  /**
   * Type of source ('campaign' | 'contract' | 'manual' | etc.)
   */
  sourceType: string = '';

  /**
   * ID of the source (e.g., campaign ID, contract ID)
   */
  sourceId: string = '';

  /** Command-owned pointer to the source package's existing reservation. */
  @field({ type: 'text', nullable: true, readonly: true })
  sourceReservationId: string | null = null;

  /**
   * Service period start (for time-based billing)
   */
  periodStart: Date | null = null;

  /**
   * Service period end (for time-based billing)
   */
  periodEnd: Date | null = null;

  // ============================================================================
  // Accounting
  // ============================================================================

  /**
   * Revenue account ID (cross-package ref to smrt-ledgers)
   * Used for revenue recognition to specific accounts
   */
  @crossPackageRef('@happyvertical/smrt-ledgers:Account', { nullable: true })
  revenueAccountId: string | null = null;

  /**
   * Sort order within the invoice
   */
  sortOrder: number = 0;

  constructor(options: InvoiceLineItemOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.invoiceId !== undefined) this.invoiceId = options.invoiceId;
    if (options.creditedLineId !== undefined)
      this.creditedLineId = options.creditedLineId;
    if (options.creditCalculationBasisJson !== undefined)
      this.creditCalculationBasisJson = options.creditCalculationBasisJson;
    if (options.creditCalculationBasis !== undefined)
      this.creditCalculationBasis = structuredClone(
        options.creditCalculationBasis,
      );
    if (options.description !== undefined)
      this.description = options.description;
    if (options.sku !== undefined) this.sku = options.sku;
    if (options.productId !== undefined) this.productId = options.productId;
    if (options.quantity !== undefined) this.quantity = options.quantity;
    if (options.unitPrice !== undefined) this.unitPrice = options.unitPrice;
    if (options.discount !== undefined) this.discount = options.discount;
    if (options.discountType !== undefined)
      this.discountType = options.discountType;
    if (options.discountRate !== undefined)
      this.discountRate = options.discountRate;
    if (options.taxRate !== undefined) this.taxRate = options.taxRate;
    if (options.taxMode !== undefined) this.taxMode = options.taxMode;
    if (options.taxCodeId !== undefined) this.taxCodeId = options.taxCodeId;
    if (options.taxCodeCode !== undefined)
      this.taxCodeCode = options.taxCodeCode;
    if (options.taxCodeName !== undefined)
      this.taxCodeName = options.taxCodeName;
    if (options.taxComponentsJson !== undefined)
      this.taxComponentsJson = options.taxComponentsJson;
    if (options.taxComponents !== undefined)
      this.taxComponents = structuredClone(options.taxComponents);
    if (options.taxAmount !== undefined) this.taxAmount = options.taxAmount;
    if (options.moneySnapshotId !== undefined)
      this.moneySnapshotId = options.moneySnapshotId;
    if (options.amount !== undefined) this.amount = options.amount;
    if (options.sourceType !== undefined) this.sourceType = options.sourceType;
    if (options.sourceId !== undefined) this.sourceId = options.sourceId;
    if (options.sourceReservationId !== undefined)
      this.sourceReservationId = options.sourceReservationId;
    if (options.periodStart !== undefined)
      this.periodStart = options.periodStart;
    if (options.periodEnd !== undefined) this.periodEnd = options.periodEnd;
    if (options.revenueAccountId !== undefined)
      this.revenueAccountId = options.revenueAccountId;
    if (options.sortOrder !== undefined) this.sortOrder = options.sortOrder;
  }

  /** Refuse an old-format row read from the database. */
  override async initialize(): Promise<this> {
    await super.initialize();
    // A row read from the database must not be old-format money data.
    if (this.isPersisted) {
      const { assertHydratedMoneyRowCurrent } = await import(
        '../upgrade/detect.js'
      );
      await assertHydratedMoneyRowCurrent(this);
    }
    return this;
  }

  /** Persist through the invoice money aggregate. */
  override async save(options?: SmrtSaveOptions): Promise<this> {
    const { saveInvoiceLineItem } = await import('../document-money.js');
    return (await saveInvoiceLineItem(this, options)) as this;
  }

  /** @internal Aggregate persistence only. */
  async saveDerived(
    capability: DocumentMoneyWriteCapability,
    options?: SmrtSaveOptions,
  ): Promise<this> {
    if (capability !== DOCUMENT_MONEY_WRITE)
      throw new Error('Invoice line money write capability is required');
    // Money is integer minor units: refuse a major-unit price before it can
    // reach the database (#2401), ahead of the aggregate recompute.
    for (const [field, value] of [
      ['unitPrice', this.unitPrice],
      ['discount', this.discount],
    ] as const)
      if (!Number.isSafeInteger(value))
        throw new MoneyValidationError(
          'UNSAFE_MONEY',
          `Invoice line ${field} ${value} must be a safe integer number of minor units`,
        );
    return (await super.save(options)) as this;
  }

  override async delete(
    options: { expectedUpdatedAt?: Date | string } = {},
  ): Promise<void> {
    const { deleteInvoiceLineItem } = await import('../document-money.js');
    await deleteInvoiceLineItem(this, options);
  }

  /** @internal Aggregate persistence only. */
  async deleteDerived(
    capability: DocumentMoneyWriteCapability,
    options: { expectedUpdatedAt?: Date | string } = {},
  ): Promise<void> {
    if (capability !== DOCUMENT_MONEY_WRITE)
      throw new Error('Invoice line money write capability is required');
    await super.delete(options);
  }

  /**
   * Check if line item has source tracking
   */
  hasSource(): boolean {
    return !!this.sourceType && !!this.sourceId;
  }

  /**
   * Check if line item has a service period
   */
  hasPeriod(): boolean {
    return !!this.periodStart && !!this.periodEnd;
  }
}

export default InvoiceLineItem;
