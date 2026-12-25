/**
 * ContractLineItem model - individual items on a contract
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
  ContractLineItemOptions,
  ContractTaxComponentSnapshot,
} from '../types/index.js';

/**
 * ContractLineItem represents a single line item on a contract.
 *
 * Line items contain the details of what is being sold/purchased,
 * including quantity, pricing, and optional subscription details.
 *
 * @example
 * ```typescript
 * const lineItem = await lineItems.create({
 *   contractId: order.id,
 *   description: 'Widget Pro',
 *   quantity: 10,
 *   unitPrice: 4999, // $49.99 in cents
 *   taxRate: 0.08
 * });
 * ```
 */
@TenantScoped({ mode: 'optional' })
@smrt({
  tableStrategy: 'sti',
  api: { include: ['list', 'get', 'create', 'update', 'delete'] },
  mcp: { include: ['list', 'get'] },
  cli: { skipApiCheck: true },
})
export class ContractLineItem extends SmrtObject {
  /** @internal Collection read guard returns this snapshot on its root DB. */
  rebindMoneyRead(
    capability: DocumentMoneyReadRebindCapability,
    db: DatabaseInterface,
  ): this {
    if (capability !== DOCUMENT_MONEY_READ_REBIND)
      throw new Error(
        'Contract line read rebinding requires the owning capability',
      );
    this._db = db;
    this.options.db = db;
    return this;
  }

  /**
   * Tenant ID for multi-tenant isolation
   * Nullable to support both tenant-scoped and global line items
   */
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  /**
   * Parent contract
   */
  @field({
    description: 'The order, quote or agreement this line belongs to.',
    descriptionKey: 'commerce.fields.contractlineitem.contractid.description',
  })
  @foreignKey('Contract', { role: 'items' })
  contractId: string = '';

  /**
   * Item description
   */
  @field({
    description: 'What is being sold or bought on this line.',
    descriptionKey: 'commerce.fields.contractlineitem.description.description',
  })
  description: string = '';

  /**
   * Quantity ordered. Decimal on purpose — contracts price fractional
   * quantities (hours, weight, bandwidth), as do invoice line items.
   */
  @field({
    description: 'How many.',
    descriptionKey: 'commerce.fields.contractlineitem.quantity.description',
  })
  quantity: number = 1.0;

  /**
   * Unit price before discount, in **integer minor units** (cents, satoshis),
   * in the document's pricing mode: tax-inclusive when its `lineAmountType`
   * is `inclusive`.
   *
   * The `= 0` initializer is load-bearing: SMRT maps an integer literal to
   * INTEGER and a decimal literal to DECIMAL. Money is exact, so `$49.99` is
   * `4999` (#2401).
   */
  @field({
    description:
      "The price of one, before discount; includes tax when the document's prices include tax.",
    descriptionKey: 'commerce.fields.contractlineitem.unitprice.description',
    ui: { format: 'money' },
  })
  unitPrice: number = 0;

  /**
   * Discount amount (flat, not percentage), in integer minor units (#2401).
   */
  @field({ ui: { format: 'money' } })
  discount: number = 0;

  discountType: 'none' | 'percent' | 'amount' = 'none';

  @field({ type: 'decimal' })
  discountRate = '0.0';

  /**
   * Tax rate as decimal (e.g., 0.08 for 8%). A rate is inherently fractional,
   * so it stays DECIMAL — INTEGER would truncate every meaningful value.
   */
  @field({
    description:
      'The stored fractional tax rate for this line (0.05 means 5%).',
    descriptionKey: 'commerce.fields.contractlineitem.taxrate.description',
  })
  taxRate: number = 0.0;

  taxMode: 'inherit' | 'override' = 'inherit';

  @foreignKey('TaxCode', { nullable: true })
  taxCodeId: string | null = null;

  @field({ readonly: true, ui: { hidden: true } })
  taxCodeCode: string | null = null;

  @field({ readonly: true, ui: { hidden: true } })
  taxCodeName: string | null = null;

  @field({ readonly: true, ui: { hidden: true } })
  taxComponentsJson: string | null = null;

  get taxComponents(): ContractTaxComponentSnapshot[] {
    if (this.taxComponentsJson === null) return [];
    try {
      const value: unknown = JSON.parse(this.taxComponentsJson);
      if (!Array.isArray(value)) return [];
      return value.filter(
        (entry): entry is ContractTaxComponentSnapshot =>
          !!entry &&
          typeof entry === 'object' &&
          typeof (entry as ContractTaxComponentSnapshot).taxComponentId ===
            'string' &&
          typeof (entry as ContractTaxComponentSnapshot).name === 'string' &&
          typeof (entry as ContractTaxComponentSnapshot).percent === 'string' &&
          Number.isSafeInteger(
            (entry as ContractTaxComponentSnapshot).taxMinor,
          ),
      );
    } catch {
      return [];
    }
  }

  set taxComponents(value: ContractTaxComponentSnapshot[]) {
    this.taxComponentsJson = JSON.stringify(value);
  }

  /** Exact sum of frozen component taxes, in integer minor units. */
  @field({ readonly: true, ui: { format: 'money' } })
  taxAmount = 0;

  /** Stable issue/freeze identity, independent of lifecycle updated_at. */
  @field({ readonly: true, ui: { hidden: true } })
  moneySnapshotId = '';

  /**
   * Line amount in integer minor units: net of discount and before tax for
   * `exclusive` / `none` documents, and tax-inclusive for `inclusive` ones;
   * {@link taxAmount} holds the tax. Derived by the Contract money aggregate
   * on every save.
   */
  @field({
    description:
      "The line amount: net of discount, and including tax only when the document's prices include tax.",
    descriptionKey: 'commerce.fields.contractlineitem.amount.description',
    ui: { format: 'money' },
    readonly: true,
  })
  amount: number = 0;

  /**
   * Optional product reference (cross-package, plain string)
   */
  @field({
    description: 'The product this line is for, if it is one you list.',
    descriptionKey: 'commerce.fields.contractlineitem.productid.description',
  })
  @crossPackageRef('@happyvertical/smrt-products:Product')
  productId: string = '';

  /**
   * SKU or item code
   */
  sku: string = '';

  /** Catalog identity for a line whose quantity can be composed with stock. */
  @field({ description: 'The catalog SKU for this line, if it tracks stock.' })
  @crossPackageRef('@happyvertical/smrt-products:Sku')
  skuId: string = '';

  /** Unit of the ordered quantity for a linked catalog SKU. */
  @field({ description: 'The unit used to count or measure the linked SKU.' })
  unit: string = '';

  /**
   * Start date (for lease/subscription items)
   */
  startDate: Date | null = null;

  /**
   * End date (for lease/subscription items)
   */
  endDate: Date | null = null;

  /**
   * Billing period (for subscriptions: 'monthly', 'yearly', etc.)
   */
  billingPeriod: string = '';

  /**
   * Sort order within the contract
   */
  sortOrder: number = 0;

  constructor(options: ContractLineItemOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.contractId !== undefined) this.contractId = options.contractId;
    if (options.description !== undefined)
      this.description = options.description;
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
    if (options.productId !== undefined) this.productId = options.productId;
    if (options.sku !== undefined) this.sku = options.sku;
    if (options.skuId !== undefined) this.skuId = options.skuId;
    if (options.unit !== undefined) this.unit = options.unit;
    if (options.startDate !== undefined) this.startDate = options.startDate;
    if (options.endDate !== undefined) this.endDate = options.endDate;
    if (options.billingPeriod !== undefined)
      this.billingPeriod = options.billingPeriod;
    if (options.sortOrder !== undefined) this.sortOrder = options.sortOrder;
  }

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

  override async save(options?: SmrtSaveOptions): Promise<this> {
    const { saveContractLineItem } = await import('../contract-money.js');
    return (await saveContractLineItem(this, options)) as this;
  }

  /** @internal Contract aggregate persistence only. */
  async saveDerived(
    capability: DocumentMoneyWriteCapability,
    options?: SmrtSaveOptions,
  ): Promise<this> {
    if (capability !== DOCUMENT_MONEY_WRITE)
      throw new Error('Contract line money write capability is required');
    // Money is integer minor units: refuse a major-unit price before it can
    // reach the database (#2401), ahead of the aggregate recompute.
    for (const [field, value] of [
      ['unitPrice', this.unitPrice],
      ['discount', this.discount],
    ] as const)
      if (!Number.isSafeInteger(value))
        throw new MoneyValidationError(
          'UNSAFE_MONEY',
          `Contract line ${field} ${value} must be a safe integer number of minor units`,
        );
    return (await super.save(options)) as this;
  }

  override async delete(
    options: { expectedUpdatedAt?: Date | string } = {},
  ): Promise<void> {
    const { deleteContractLineItem } = await import('../contract-money.js');
    await deleteContractLineItem(this, options);
  }

  /** @internal Contract aggregate persistence only. */
  async deleteDerived(
    capability: DocumentMoneyWriteCapability,
    options: { expectedUpdatedAt?: Date | string } = {},
  ): Promise<void> {
    if (capability !== DOCUMENT_MONEY_WRITE)
      throw new Error('Contract line money write capability is required');
    await super.delete(options);
  }

  /**
   * Check if this is a subscription/recurring item
   */
  isRecurring(): boolean {
    return !!this.billingPeriod && !!this.startDate;
  }

  /**
   * Check if subscription is active
   */
  isSubscriptionActive(): boolean {
    if (!this.isRecurring()) return false;
    if (!this.startDate) return false;

    const now = new Date();
    if (now < this.startDate) return false;
    if (this.endDate && now > this.endDate) return false;

    return true;
  }
}

export default ContractLineItem;
