/**
 * Contract model with STI for different contract types
 * @packageDocumentation
 */

import {
  field,
  foreignKey,
  type Meta,
  SmrtObject,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import type { DocumentLineInput, DocumentLines } from '../document-lines.js';
import {
  DOCUMENT_MONEY_READ_REBIND,
  DOCUMENT_MONEY_WRITE,
  type DocumentMoneyReadRebindCapability,
  type DocumentMoneyWriteCapability,
} from '../document-money-internal.js';
import { assertIntegerMinorUnits, MoneyValidationError } from '../money.js';
import {
  type ContractOptions,
  ContractStatus,
  ContractType,
  type LicenseSaleOptions,
  type PurchaseContractOptions,
  type PurchaseOrderOptions,
  type SalesContractOptions,
  type TaxRegistrationOptions,
} from '../types/index.js';
import { Customer } from './Customer.js';
import { Vendor } from './Vendor.js';

/**
 * Legal status transitions for a Contract (and all its STI subtypes), keyed by
 * the prior persisted status. A status re-saved unchanged (no-op) and a
 * brand-new row are always permitted; this map governs *changes* only.
 *
 * Flow: DRAFT → SENT → (ACCEPTED | DECLINED); ACCEPTED → (COMPLETED |
 * CANCELLED). An estimate/order may also be cancelled directly from DRAFT/SENT.
 * DECLINED / COMPLETED / CANCELLED are terminal. This guards against raw
 * mass-assignment forcing, e.g., a DECLINED contract back to ACCEPTED or a
 * COMPLETED one back to DRAFT. See S5 audit #1390.
 */
const CONTRACT_STATUS_TRANSITIONS: Record<ContractStatus, ContractStatus[]> = {
  [ContractStatus.DRAFT]: [
    ContractStatus.SENT,
    ContractStatus.ACCEPTED,
    ContractStatus.DECLINED,
    ContractStatus.CANCELLED,
  ],
  [ContractStatus.SENT]: [
    ContractStatus.ACCEPTED,
    ContractStatus.DECLINED,
    ContractStatus.CANCELLED,
  ],
  [ContractStatus.ACCEPTED]: [
    ContractStatus.COMPLETED,
    ContractStatus.CANCELLED,
  ],
  [ContractStatus.DECLINED]: [],
  [ContractStatus.COMPLETED]: [],
  [ContractStatus.CANCELLED]: [],
};

/**
 * Module-scoped record of the status each Contract instance was loaded with,
 * for the save-time transition guard. WeakMap keeps it out of the schema and
 * GCs with the instance — same pattern as the other commerce models.
 */
const loadedContractStatus = new WeakMap<Contract, ContractStatus>();

/** Whether a Contract belongs to the purchase STI branch, including descendants. */
export function classifyContractPurchase(contract: Contract): boolean {
  return 'vendorId' in contract;
}

/** Frozen snapshots are reportable except cancelled contracts and supplier quotes. */
export function isContractSnapshotReportEligible(contract: Contract): boolean {
  return (
    !(contract instanceof SupplierQuote) &&
    contract.status !== ContractStatus.DRAFT &&
    contract.status !== ContractStatus.CANCELLED
  );
}

/**
 * Contract is the base class for all commercial agreements.
 *
 * Uses Single Table Inheritance (STI) for ten leaf types. SalesContract owns
 * the customer link for Estimate, Order, WholesaleOrder, Cart, Lease,
 * Agreement, and LicenseSale. PurchaseContract owns the vendor link for
 * SupplierQuote, PurchaseOrder and ProductionOrder. Both branches share `contracts`.
 *
 * @example
 * ```typescript
 * // Create a customer order
 * const order = await contracts.create({
 *   _meta_type: 'Order',
 *   customerId: customer.id,
 *   status: ContractStatus.DRAFT
 * });
 *
 * // Create a purchase order to vendor
 * const po = await contracts.create({
 *   _meta_type: 'PurchaseOrder',
 *   vendorId: vendor.id,
 *   reference: 'PO-2024-001'
 * });
 * ```
 */
@TenantScoped({ mode: 'optional' })
@smrt({
  display: {
    label: 'reference',
    list: [
      'reference',
      'customerId',
      'vendorId',
      'status',
      'totalAmount',
      'issueDate',
      'dueDate',
    ],
  },
  tableStrategy: 'sti',
  api: { include: ['list', 'get', 'create', 'update'] },
  mcp: { include: ['list', 'get'] },
  cli: { skipApiCheck: true },
})
export class Contract extends SmrtObject {
  /** @internal Collection read guard returns this snapshot on its root DB. */
  rebindMoneyRead(
    capability: DocumentMoneyReadRebindCapability,
    db: DatabaseInterface,
  ): this {
    if (capability !== DOCUMENT_MONEY_READ_REBIND)
      throw new Error('Contract read rebinding requires the owning capability');
    this._db = db;
    this.options.db = db;
    return this;
  }

  /**
   * Tenant that owns this money document and scopes its tax reads
   */
  @tenantId({ nullable: false })
  @field({ required: true, requiredFor: 'tenant-scope' })
  tenantId: string | null = null;

  /**
   * Contract type discriminator (STI)
   */
  @field({
    description:
      'The kind of contract: order, estimate, lease, agreement and so on.',
    descriptionKey: 'commerce.fields.contract.contracttype.description',
    ui: { hidden: true },
  })
  contractType: ContractType = ContractType.ORDER;

  /**
   * Current status of the contract
   */
  @field({
    description:
      'Where the order or agreement stands, for example draft, sent, accepted or completed.',
    descriptionKey: 'commerce.fields.contract.status.description',
  })
  status: ContractStatus = ContractStatus.DRAFT;

  /**
   * Subtotal before tax, in **integer minor units** (cents, satoshis).
   *
   * The `= 0` initializer is load-bearing: SMRT maps an integer literal to
   * INTEGER and a decimal literal to DECIMAL. Money is exact, so it is stored
   * as minor units and never as a float — `$19.99` is `1999`, not `19.99`
   * (#2401).
   */
  @field({
    description: 'The amount before tax.',
    descriptionKey: 'commerce.fields.contract.subtotal.description',
    ui: { format: 'money' },
    readonly: true,
  })
  subtotal: number = 0;

  /** Informational sum of resolved line discounts, in integer minor units. */
  @field({ ui: { format: 'money' }, readonly: true })
  discountTotal: number = 0;

  /**
   * Tax amount, in integer minor units (#2401).
   */
  @field({
    description: 'The tax charged.',
    descriptionKey: 'commerce.fields.contract.taxamount.description',
    ui: { format: 'money' },
    readonly: true,
  })
  taxAmount: number = 0;

  /**
   * Total amount including tax, in integer minor units (#2401).
   */
  @field({
    description: 'The full amount, tax included.',
    descriptionKey: 'commerce.fields.contract.totalamount.description',
    ui: { format: 'money' },
    readonly: true,
  })
  totalAmount: number = 0;

  /**
   * Currency code (ISO 4217)
   */
  @field({
    description: 'The currency of the amounts.',
    descriptionKey: 'commerce.fields.contract.currency.description',
    ui: { widget: 'currency' },
  })
  currency: string = 'USD';

  /** Calculated pricing or immutable source-declared purchase evidence. */
  @field({
    description:
      'Whether amounts were calculated or recorded from reviewed original paperwork.',
    descriptionKey: 'commerce.fields.contract.moneyauthority.description',
    readonly: true,
    ui: { hidden: true },
  })
  moneyAuthority: 'calculated' | 'received' = 'calculated';

  /** Guarded received evidence; write through the public received purchase/sales contract commands only. */
  @field({ readonly: true, ui: { hidden: true } })
  receivedPurchaseMoneyJson = '';

  /**
   * Append-only approved milestone schedule and issued claim evidence.
   * `''` means no schedule; the column defaults to it, and a NULL stored by an
   * earlier writer hydrates as `''` (#4155).
   */
  @field({ type: 'text', default: '', readonly: true, ui: { hidden: true } })
  billingScheduleJson = '';

  /** Pricing interpretation fixed before the Contract leaves draft. */
  @field({ ui: { hidden: true } })
  lineAmountType: 'exclusive' | 'inclusive' | 'none' = 'exclusive';

  /** Component rounding scope fixed before the Contract leaves draft. */
  @field({ ui: { hidden: true } })
  taxRoundingScope: 'line' | 'document' = 'line';

  /** Immutable seller registration snapshot once the Contract leaves draft. */
  @field({ readonly: true, ui: { hidden: true } })
  sellerTaxRegistrationsJson = '[]';

  get sellerTaxRegistrations(): TaxRegistrationOptions[] {
    try {
      const value: unknown = JSON.parse(this.sellerTaxRegistrationsJson);
      if (!Array.isArray(value)) return [];
      return value.filter(
        (entry): entry is TaxRegistrationOptions =>
          !!entry &&
          typeof entry === 'object' &&
          typeof (entry as TaxRegistrationOptions).taxComponentId ===
            'string' &&
          typeof (entry as TaxRegistrationOptions).number === 'string' &&
          typeof (entry as TaxRegistrationOptions).label === 'string',
      );
    } catch {
      return [];
    }
  }

  set sellerTaxRegistrations(value: TaxRegistrationOptions[]) {
    this.sellerTaxRegistrationsJson = JSON.stringify(value);
  }

  /** Immutable customer or vendor tax identifier snapshot after issue. */
  @field({ readonly: true, ui: { hidden: true } })
  partyTaxId = '';

  /** Stable issue/freeze identity, independent of lifecycle updated_at. */
  @field({ readonly: true, ui: { hidden: true } })
  moneySnapshotId = '';

  /**
   * Date contract was issued
   */
  @field({
    description: 'The date it was issued or placed.',
    descriptionKey: 'commerce.fields.contract.issuedate.description',
    // A business date: the natural time axis of contract reports (#4100).
    ui: { format: 'date' },
  })
  issueDate: Date = new Date();

  /**
   * Payment due date
   */
  @field({
    description: 'The date payment or delivery is due.',
    descriptionKey: 'commerce.fields.contract.duedate.description',
  })
  dueDate: Date | null = null;

  /**
   * Expiry date (for estimates/quotes)
   */
  @field({
    description: 'The last day the price or offer is good for.',
    descriptionKey: 'commerce.fields.contract.expirydate.description',
  })
  expiryDate: Date | null = null;

  /**
   * External reference number (PO number, quote number, etc.)
   */
  @field({
    description:
      'Your own number or note for finding this later, such as a purchase order or quote number.',
    descriptionKey: 'commerce.fields.contract.reference.description',
  })
  reference: string = '';

  /**
   * Internal notes
   */
  @field({
    description: 'Anything worth remembering about this.',
    descriptionKey: 'commerce.fields.contract.notes.description',
    ui: { widget: 'textarea' },
  })
  notes: string = '';

  /**
   * Terms and conditions
   */
  @field({
    description:
      'The conditions agreed, such as deposits, payment or delivery conditions.',
    descriptionKey: 'commerce.fields.contract.terms.description',
    ui: { widget: 'textarea' },
  })
  terms: string = '';

  /**
   * Sales channel that owns this contract.
   *
   * Plain string so consumers can model their own channels without an enum
   * change (e.g. `dtc-web`, `wholesale-b2b`, `pos-store-1`, `marketplace-faire`).
   * Empty string means "unattributed / legacy".
   */
  @field({
    description:
      'Where it came from, for example your shop, a marketplace or a phone call.',
    descriptionKey: 'commerce.fields.contract.channelid.description',
  })
  channelId: string = '';

  /**
   * STI discriminator field
   */
  static readonly _stiField = 'contractType';

  constructor(options: ContractOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.contractType !== undefined)
      this.contractType = options.contractType;
    if (options.status !== undefined) this.status = options.status;
    if (options.billingScheduleJson !== undefined)
      this.billingScheduleJson = options.billingScheduleJson;
    if (options.moneyAuthority !== undefined)
      this.moneyAuthority = options.moneyAuthority;
    if (options.receivedPurchaseMoneyJson !== undefined)
      this.receivedPurchaseMoneyJson = options.receivedPurchaseMoneyJson;
    if (options.subtotal !== undefined) this.subtotal = options.subtotal;
    if (options.discountTotal !== undefined)
      this.discountTotal = options.discountTotal;
    if (options.taxAmount !== undefined) this.taxAmount = options.taxAmount;
    if (options.totalAmount !== undefined)
      this.totalAmount = options.totalAmount;
    if (options.currency !== undefined) this.currency = options.currency;
    if (options.lineAmountType !== undefined)
      this.lineAmountType = options.lineAmountType;
    if (options.taxRoundingScope !== undefined)
      this.taxRoundingScope = options.taxRoundingScope;
    if (options.sellerTaxRegistrationsJson !== undefined)
      this.sellerTaxRegistrationsJson = options.sellerTaxRegistrationsJson;
    if (options.sellerTaxRegistrations !== undefined)
      this.sellerTaxRegistrations = structuredClone(
        options.sellerTaxRegistrations,
      );
    if (options.partyTaxId !== undefined) this.partyTaxId = options.partyTaxId;
    if (options.moneySnapshotId !== undefined)
      this.moneySnapshotId = options.moneySnapshotId;
    if (options.issueDate !== undefined) this.issueDate = options.issueDate;
    if (options.dueDate !== undefined) this.dueDate = options.dueDate;
    if (options.expiryDate !== undefined) this.expiryDate = options.expiryDate;
    if (options.reference !== undefined) this.reference = options.reference;
    if (options.notes !== undefined) this.notes = options.notes;
    if (options.terms !== undefined) this.terms = options.terms;
    if (options.channelId !== undefined) this.channelId = options.channelId;
  }

  /**
   * Check if contract is in draft state
   */
  isDraft(): boolean {
    return this.status === ContractStatus.DRAFT;
  }

  /**
   * Check if contract is accepted
   */
  isAccepted(): boolean {
    return this.status === ContractStatus.ACCEPTED;
  }

  /**
   * Check if contract is completed
   */
  isCompleted(): boolean {
    return this.status === ContractStatus.COMPLETED;
  }

  /**
   * Check if contract is expired (for estimates)
   */
  isExpired(): boolean {
    if (!this.expiryDate) return false;
    return new Date() > this.expiryDate;
  }

  /**
   * Check if contract is overdue
   */
  isOverdue(): boolean {
    if (!this.dueDate) return false;
    if (this.status === ContractStatus.COMPLETED) return false;
    return new Date() > this.dueDate;
  }

  /**
   * Calculate and update totals from line items
   */
  async recalculateTotals(): Promise<void> {
    const { recalculateContractTotals } = await import('../contract-money.js');
    await recalculateContractTotals(this);
  }

  /**
   * Capture the status the row was loaded with so the save-time transition
   * guard can reject illegal status flips made via raw field assignment
   * (mass-assignment on the generated update route, a stale caller, etc.).
   * Only persisted rows carry a prior status.
   */
  override async initialize(): Promise<this> {
    await super.initialize();
    // No schedule is `''`; a row written before the column had a default
    // holds NULL, which means the same thing (#4155).
    this.billingScheduleJson ??= '';
    // A row read from the database must not be old-format money data.
    if (this.isPersisted) {
      const { assertHydratedMoneyRowCurrent } = await import(
        '../upgrade/detect.js'
      );
      await assertHydratedMoneyRowCurrent(this);
    }
    if (await this.isSaved()) {
      loadedContractStatus.set(this, this.status);
    }
    return this;
  }

  /**
   * Validate the amounts and the status transition before persisting, then
   * save. Inherited by every STI subtype (Estimate/Order/Lease/.../LicenseSale),
   * so a forged `status` on any of them is caught here. LicenseSale layers its
   * own rights-immutability guard on top via `super.save(options)`. See S5 audit
   * #1390.
   *
   * The totals are calculated from the lines, so the generated routes refuse
   * them; in-process callers can still assign one, and the minor-units check
   * covers them (#2401).
   */
  override async save(options?: SmrtSaveOptions): Promise<this> {
    const { saveContract } = await import('../contract-money.js');
    return (await saveContract(this, options)) as this;
  }

  /** Received purchase monetary history cannot be deleted. */
  override async delete(
    options: { expectedUpdatedAt?: Date | string } = {},
  ): Promise<void> {
    const { deleteContract } = await import('../contract-money.js');
    await deleteContract(this, options);
  }

  /** @internal Contract aggregate persistence only. */
  async deleteDerived(
    capability: DocumentMoneyWriteCapability,
    options: { expectedUpdatedAt?: Date | string } = {},
  ): Promise<void> {
    if (capability !== DOCUMENT_MONEY_WRITE)
      throw new Error('Contract money write capability is required');
    await super.delete(options);
  }

  /** @internal Contract aggregate persistence only. */
  async saveDerived(
    capability: DocumentMoneyWriteCapability,
    options?: SmrtSaveOptions,
  ): Promise<this> {
    if (capability !== DOCUMENT_MONEY_WRITE)
      throw new Error('Contract money write capability is required');
    assertIntegerMinorUnits('Contract', this.reference || this.id || '<new>', [
      ['subtotal', this.subtotal],
      ['discountTotal', this.discountTotal],
      ['taxAmount', this.taxAmount],
      ['totalAmount', this.totalAmount],
    ]);
    const prior = await this.resolvePriorStatus();
    this.assertContractStatusTransition(prior);
    const result = (await super.save(options)) as this;
    loadedContractStatus.set(this, this.status);
    return result;
  }

  /**
   * Reject an illegal status flip done via raw assignment. No-op transitions
   * and brand-new rows are always allowed.
   */
  protected assertContractStatusTransition(
    prior: ContractStatus | undefined,
  ): void {
    if (prior === undefined) return; // new row — any starting status is fine
    if (prior === this.status) return; // no-op re-save
    // Forms used to store a blank status on a new contract (#6497). Such a
    // record can still move on, or be cancelled, as a draft can.
    const from = prior || ContractStatus.DRAFT;
    const allowed = CONTRACT_STATUS_TRANSITIONS[from] ?? [];
    if (!allowed.includes(this.status)) {
      throw new MoneyValidationError(
        'ILLEGAL_STATUS_CHANGE',
        `Contract ${this.reference || this.id}: illegal status transition ` +
          `'${prior}' → '${this.status}'.`,
        `This is already ${from}, so it cannot be changed to ${this.status}.`,
      );
    }
  }

  /**
   * Resolve the AUTHORITATIVE prior status (S5 audit #1390 round 5, codex
   * MEDIUM#2). The WeakMap is only populated when {@link initialize} loaded the
   * row from the DB; it is empty for an instance built via
   * `collection.create({ id: <existing>, _skipLoad: true })` — the upsert path
   * that lets a caller write onto an existing row without hydrating it. Trusting
   * an empty WeakMap there would treat the write as a brand-new row and skip the
   * transition guard entirely (a poisonable prior-state). Mirrors the
   * authoritative-prior-load applied to Payment/PaymentIntent/Invoice/Payout.
   *
   * So when this instance carries an `id`, read the persisted row straight from
   * the database and treat its `status` as the prior — a create-onto-existing is
   * an update. Only when no row exists in the DB (truly new) do we fall back to
   * the WeakMap (which is also empty then), i.e. `undefined` = genuinely new.
   * The raw row's `status` column is single-word (no snake_case transform).
   */
  protected async resolvePriorStatus(): Promise<ContractStatus | undefined> {
    if (this.id) {
      try {
        const row = await this.db.get(this.tableName, { id: this.id });
        if (row && row.status != null) {
          return row.status as ContractStatus;
        }
      } catch {
        // DB not ready / table absent — fall through to the in-memory record.
      }
    }
    return loadedContractStatus.get(this);
  }
}

// Every STI child below MUST repeat the `@TenantScoped` decoration. The
// tenancy registry keys off the concrete className passed by the
// collection, not the inheritance chain — `OrderCollection.list()` sends
// `'Order'` to the interceptor, which then misses the `'Contract'`
// registration and skips tenant auto-filter/auto-populate. Without an
// explicit `@TenantScoped` on each subclass, saves end up with
// `tenantId: null` (the row becomes global / invisible to tenant-scoped
// queries) and lists return rows across tenants.

/** Customer-side contracts, including orders, estimates, and licenses. */
@TenantScoped({ mode: 'optional' })
@smrt({ abstract: true })
export abstract class SalesContract extends Contract {
  @foreignKey(Customer, {
    description: 'The customer a sales order or agreement is for.',
    descriptionKey: 'commerce.fields.salescontract.customerid.description',
  })
  customerId: string | null = null;

  constructor(options: SalesContractOptions = {}) {
    super(options);
    if (options.customerId !== undefined) this.customerId = options.customerId;
  }
}

/** Supplier-side contracts, including supplier quotes, purchase and production orders. */
@TenantScoped({ mode: 'optional' })
@smrt({ abstract: true })
export abstract class PurchaseContract extends Contract {
  @foreignKey(Vendor, {
    description: 'The vendor supplying this quote or purchase contract.',
    descriptionKey: 'commerce.fields.purchasecontract.vendorid.description',
  })
  vendorId: string | null = null;

  constructor(options: PurchaseContractOptions = {}) {
    super(options);
    if (options.vendorId !== undefined) this.vendorId = options.vendorId;
  }
}

/**
 * Estimate - Quote or proposal for a customer
 */
@TenantScoped({ mode: 'optional' })
@smrt({
  // Lines are set as one list, so a draft is never left half changed (#6497).
  api: {
    include: [
      'list',
      'get',
      'create',
      'update',
      'documentLines',
      'setDocumentLines',
    ],
    routes: {
      documentLines: {
        method: 'GET',
        path: 'lines',
        effect: 'read',
        idempotent: true,
        openWorld: false,
      },
      setDocumentLines: {
        method: 'POST',
        path: 'lines',
        effect: 'write',
        idempotent: false,
        openWorld: false,
      },
    },
  },
})
export class Estimate extends SalesContract {
  @foreignKey(Customer)
  override customerId: string | null = null;
  override contractType = ContractType.ESTIMATE;

  constructor(options: SalesContractOptions = {}) {
    super(options);
    if (options.customerId !== undefined) this.customerId = options.customerId;
  }

  /** Read this estimate's lines in the order they were entered (#6497). */
  async documentLines(): Promise<DocumentLines> {
    const { readDocumentLines } = await import('../document-lines.js');
    return readDocumentLines(this.db, this.tenantId ?? '', {
      document: 'contract',
      documentId: String(this.id),
    });
  }

  // A request can reach these with no body at all, so `options` may be absent.
  /** Replace this draft estimate's lines, all or none, and return them. */
  async setDocumentLines(options: {
    lines: DocumentLineInput[];
    /** What `documentLines` returned; refused if the lines changed since. */
    revision?: string;
  }): Promise<DocumentLines> {
    const { readDocumentLines, setDocumentLines } = await import(
      '../document-lines.js'
    );
    const target = {
      document: 'contract' as const,
      documentId: String(this.id),
    };
    const tenant = this.tenantId ?? '';
    await setDocumentLines(this.db, tenant, {
      ...target,
      lines: options?.lines,
      revision: options?.revision,
    });
    return readDocumentLines(this.db, tenant, target);
  }
}

/**
 * Order - Customer purchase order
 */
@TenantScoped({ mode: 'optional' })
@smrt()
export class Order extends SalesContract {
  @foreignKey(Customer)
  override customerId: string | null = null;
  override contractType = ContractType.ORDER;

  /** Accepted Estimate this Order was converted from; empty for a direct Order. */
  @field({
    description: 'The accepted estimate this order was converted from, if any.',
    descriptionKey: 'commerce.fields.order.sourceestimateid.description',
  })
  sourceEstimateId: Meta<string> = '';

  /** Idempotency identity of the conversion that created this Order. */
  @field({
    description:
      'The request identity of the conversion that created this order.',
    descriptionKey: 'commerce.fields.order.conversionrequestid.description',
  })
  conversionRequestId: Meta<string> = '';

  /** Host-owned evidence reference for the customer's acceptance of the Estimate. */
  @field({
    description:
      'Where the proof of the customer accepting the estimate is kept.',
    descriptionKey: 'commerce.fields.order.acceptanceevidenceref.description',
  })
  acceptanceEvidenceRef: Meta<string> = '';

  constructor(options: SalesContractOptions = {}) {
    super(options);
    if (options.customerId !== undefined) this.customerId = options.customerId;
  }
}

/**
 * Lease - Rental or lease agreement
 */
@TenantScoped({ mode: 'optional' })
@smrt()
export class Lease extends SalesContract {
  @foreignKey(Customer)
  override customerId: string | null = null;
  override contractType = ContractType.LEASE;

  constructor(options: SalesContractOptions = {}) {
    super(options);
    if (options.customerId !== undefined) this.customerId = options.customerId;
  }
}

/**
 * Agreement - Service or maintenance agreement
 */
@TenantScoped({ mode: 'optional' })
@smrt({
  display: {
    label: 'reference',
    list: ['reference', 'customerId', 'status', 'totalAmount', 'createdAt'],
  },
})
export class Agreement extends SalesContract {
  @foreignKey(Customer)
  override customerId: string | null = null;
  override contractType = ContractType.AGREEMENT;

  constructor(options: SalesContractOptions = {}) {
    super(options);
    if (options.customerId !== undefined) this.customerId = options.customerId;
  }
}

/** Supplier quotation received from a vendor; acceptance does not create an order. */
@TenantScoped({ mode: 'optional' })
@smrt()
export class SupplierQuote extends PurchaseContract {
  @foreignKey(Vendor)
  override vendorId: string | null = null;
  override contractType = ContractType.SUPPLIER_QUOTE;

  constructor(options: PurchaseContractOptions = {}) {
    super(options);
    if (options.vendorId !== undefined) this.vendorId = options.vendorId;
  }
}

/**
 * PurchaseOrder - Order sent to vendor/supplier
 */
@TenantScoped({ mode: 'optional' })
@smrt()
export class PurchaseOrder extends PurchaseContract {
  @foreignKey(Vendor)
  override vendorId: string | null = null;
  override contractType = ContractType.PURCHASE_ORDER;

  /** Expected delivery calendar date (YYYY-MM-DD), or empty when unspecified. */
  @field({
    description:
      'The date you expect the delivery, as YYYY-MM-DD. Leave blank if it is not known.',
    descriptionKey: 'commerce.fields.purchaseorder.expecteddate.description',
  })
  expectedDate: Meta<string> = '';

  /** Delivery address/instructions snapshot, independent of the vendor address. */
  @field({
    description:
      'Where this order should be delivered, including any delivery instructions.',
    descriptionKey: 'commerce.fields.purchaseorder.shipto.description',
  })
  shipTo: Meta<string> = '';

  /** Construct a purchase order with its optional delivery header. */
  constructor(options: PurchaseOrderOptions = {}) {
    super(options);
    if (options.vendorId !== undefined) this.vendorId = options.vendorId;
    if (options.expectedDate !== undefined)
      this.expectedDate = options.expectedDate;
    if (options.shipTo !== undefined) this.shipTo = options.shipTo;
  }
}

/**
 * WholesaleOrder - B2B order placed by a wholesale customer.
 *
 * Behaves like an Order but is conventionally created against a customer with
 * `customerType: 'wholesale'`, uses NET-30/60 payment terms, and is delivered
 * via the wholesale-portal channel rather than retail checkout.
 */
@TenantScoped({ mode: 'optional' })
@smrt({
  // Lines are set as one list, so a draft is never left half changed (#6497).
  api: {
    include: [
      'list',
      'get',
      'create',
      'update',
      'documentLines',
      'setDocumentLines',
    ],
    routes: {
      documentLines: {
        method: 'GET',
        path: 'lines',
        effect: 'read',
        idempotent: true,
        openWorld: false,
      },
      setDocumentLines: {
        method: 'POST',
        path: 'lines',
        effect: 'write',
        idempotent: false,
        openWorld: false,
      },
    },
  },
})
export class WholesaleOrder extends SalesContract {
  @foreignKey(Customer)
  override customerId: string | null = null;
  override contractType = ContractType.WHOLESALE_ORDER;

  constructor(options: SalesContractOptions = {}) {
    super(options);
    if (options.customerId !== undefined) this.customerId = options.customerId;
  }

  /** Read this wholesale order's lines in the order they were entered (#6497). */
  async documentLines(): Promise<DocumentLines> {
    const { readDocumentLines } = await import('../document-lines.js');
    return readDocumentLines(this.db, this.tenantId ?? '', {
      document: 'contract',
      documentId: String(this.id),
    });
  }

  // A request can reach these with no body at all, so `options` may be absent.
  /** Replace this draft wholesale order's lines, all or none, and return them. */
  async setDocumentLines(options: {
    lines: DocumentLineInput[];
    /** What `documentLines` returned; refused if the lines changed since. */
    revision?: string;
  }): Promise<DocumentLines> {
    const { readDocumentLines, setDocumentLines } = await import(
      '../document-lines.js'
    );
    const target = {
      document: 'contract' as const,
      documentId: String(this.id),
    };
    const tenant = this.tenantId ?? '';
    await setDocumentLines(this.db, tenant, {
      ...target,
      lines: options?.lines,
      revision: options?.revision,
    });
    return readDocumentLines(this.db, tenant, target);
  }
}

/**
 * ProductionOrder - instruction to commission goods from an internal or
 * external factory.
 *
 * The manufacturing equivalent of a {@link PurchaseOrder} — but instead of
 * buying finished inventory, you're paying to *make* it. A ProductionOrder
 * consumes raw materials per a Bill of Materials (see
 * `@happyvertical/smrt-manufacturing`) and produces finished SKU stock when
 * posted (see `@happyvertical/smrt-inventory`).
 *
 * Carries two STI-meta fields that `ProductionService.consumeMaterials` /
 * `runProduction` read from the loaded row to resolve which BOM to walk:
 *
 *   - `productId` — plain string ref to the upstream `Product` (or any
 *     STI subtype, e.g. apparel `Style`). Used to look up the *active*
 *     BOM via `BomService.findActiveForProduct` when no explicit
 *     revision was pinned at the time the order was placed.
 *   - `bomId` — optional pin to a specific BOM revision. When set, the
 *     manufacturing service consumes against that exact revision even
 *     if a newer BOM has become active in the meantime (keeps a
 *     posted run from silently switching recipes mid-flight).
 *
 * Both fields are `Meta<string>` so the scanner routes them into the
 * shared `_meta_data` JSON column on the Contract STI table instead of
 * widening the base schema with manufacturing-specific columns.
 */
@TenantScoped({ mode: 'optional' })
@smrt()
export class ProductionOrder extends PurchaseContract {
  override contractType = ContractType.PRODUCTION_ORDER;

  /**
   * Plain string reference to the upstream product the order is asked
   * to make. Cross-package id; never `@foreignKey()`. Required by
   * `ProductionService.consumeMaterials` unless `bomId` is supplied.
   */
  productId: Meta<string> = '';

  /**
   * Optional explicit BOM revision the order locked to at posting
   * time. When set, manufacturing uses this exact row even if the
   * product's active BOM has since changed. When empty, falls back
   * to the active BOM for `productId`.
   */
  bomId: Meta<string> = '';
}

/**
 * Cart - transient order-in-progress for a shopper.
 *
 * Persisted as a Contract so it can hold the same line items, totals, and
 * customer reference as a real Order, then convert in place (the application
 * promotes the row from `_meta_type: Cart` to `_meta_type: Order` at checkout
 * rather than copying data between tables).
 *
 * A Cart starts in {@link ContractStatus.DRAFT} via the base `Contract.status`
 * default — the subclass doesn't need its own override. Application code
 * is responsible for assigning the appropriate Order status at checkout;
 * the framework doesn't enforce a state machine on the cart → order transition.
 */
@TenantScoped({ mode: 'optional' })
@smrt()
export class Cart extends SalesContract {
  override contractType = ContractType.CART;
}

/**
 * Snapshot of the rights granted by a {@link LicenseSale}. The fields are
 * intentionally typed (not a generic JSON blob) so they survive schema
 * migrations and downstream consumers (PDF templating, hash-registry
 * publishers) can rely on the shape without re-parsing.
 *
 * Each field is opaque text — the values that make sense vary by
 * industry. A stock-media marketplace might use:
 *
 * - `medium`: `web,print,social`
 * - `distributionScope`: `worldwide` / `territorial`
 * - `exclusivity`: `exclusive` / `non-exclusive`
 * - `duration`: `perpetual` / `12-months` / `event-only`
 * - `territory`: ISO-3166 list or `worldwide`
 *
 * Booleans (`sublicensing`, `derivatives`) are typed as such; everything
 * else is a string so the model doesn't dictate vocabulary.
 */
export interface LicenseRightsSnapshot {
  medium: string;
  distributionScope: string;
  exclusivity: string;
  duration: string;
  territory: string;
  sublicensing: boolean;
  derivatives: boolean;
}

/**
 * Module-scoped WeakMap of "rights snapshot the row was loaded with".
 *
 * Used by {@link LicenseSale}'s immutability guard. We can't store the
 * captured snapshot as an instance field because the AST scanner would
 * pick it up as a persisted column; we can't store it as a `Meta<T>`
 * because then it'd round-trip with the row and the comparison would
 * always tautologically succeed. A WeakMap keyed by the instance is
 * the cleanest scope: no schema interaction, garbage-collected with
 * the instance.
 */
const issuedRightsSnapshot = new WeakMap<LicenseSale, string>();

/**
 * LicenseSale — industry-neutral licensing primitive.
 *
 * Sits alongside the other Contract STI subtypes (Estimate, Order,
 * Lease, Agreement, PurchaseOrder, WholesaleOrder, ProductionOrder,
 * Cart) and represents a single sale of rights for a fee. A
 * stock-media marketplace selling a one-time license, a music-
 * licensing platform issuing a sync license, a code-asset marketplace
 * granting a redistribution right — all use the same primitive.
 *
 * Immutability invariant: once a `LicenseSale` is saved with
 * {@link ContractStatus.ACCEPTED}, its rights snapshot becomes
 * frozen. Re-saving with mutated rights throws. The only legal
 * transition out of ACCEPTED is `revoke()` (which moves status to
 * CANCELLED without changing the rights). If a different snapshot
 * is genuinely needed, the operator's contract is to issue a *new*
 * LicenseSale row and let the old one stand as historical record.
 *
 * All subtype-specific fields are declared as `Meta<T>` so the
 * scanner routes them into the shared `_meta_data` JSON column on
 * the `contracts` STI table — no migration of the base schema needed
 * to land this subtype.
 */
@TenantScoped({ mode: 'optional' })
@smrt()
export class LicenseSale extends SalesContract {
  override contractType = ContractType.LICENSE_SALE;

  /**
   * Plain string reference to the upstream `Sku` (from
   * `@happyvertical/smrt-products`) that this license was sold against.
   * Cross-package id; never `@foreignKey()`.
   */
  skuId: Meta<string> = '';

  /**
   * Plain string reference to the `Payment` that satisfied the
   * purchase. Cross-model reference matches the rest of the
   * package's convention.
   */
  paymentId: Meta<string> = '';

  /**
   * The licensee's email address — the primary identity carried
   * forward into PDF generation and any downstream hash-registry
   * publication. Required; without it, downstream rights cannot be
   * attributed.
   */
  licenseeEmail: Meta<string> = '';

  /**
   * Optional legal-entity name of the licensee for purchases that
   * warrant it (typically high-tier B2B licenses). Empty string for
   * individual-buyer licenses where the email *is* the legal identity.
   */
  licenseeLegalEntity: Meta<string> = '';

  /**
   * Optional ISO-3166 jurisdiction code of the licensee, captured for
   * tax / disclosure / governing-law purposes. Empty when not
   * required.
   */
  licenseeJurisdiction: Meta<string> = '';

  // -------- Rights snapshot (immutable once issued) --------

  /** Permitted media — `web,print,social`, `broadcast`, etc. */
  rightsMedium: Meta<string> = '';

  /** Distribution scope — `worldwide`, `territorial`, `private`, etc. */
  rightsDistributionScope: Meta<string> = '';

  /** Exclusivity — `exclusive` / `non-exclusive` / `co-exclusive`. */
  rightsExclusivity: Meta<string> = '';

  /** Duration — `perpetual` / `12-months` / `event-only`, etc. */
  rightsDuration: Meta<string> = '';

  /** Territory — ISO-3166 list, `worldwide`, region name, etc. */
  rightsTerritory: Meta<string> = '';

  /** Whether the licensee may sublicense the rights. */
  rightsSublicensing: Meta<boolean> = false;

  /** Whether the licensee may create derivative works. */
  rightsDerivatives: Meta<boolean> = false;

  // -------- Artefacts --------

  /** URL of the signed PDF (typically a cloud-storage public URL). */
  pdfUrl: Meta<string> = '';

  /**
   * SHA-256 of the signed PDF bytes (hex string, no `0x` prefix).
   * Lets downstream consumers verify the PDF the licensee holds is
   * the one this row was issued for, without re-fetching.
   */
  pdfHash: Meta<string> = '';

  /**
   * Optional reference to an on-chain hash-registry entry — set when
   * the LicenseSale's `pdfHash` has been anchored on a public chain
   * for tamper-evidence. Format is whatever the hash-registry
   * service emits (e.g. `chain:tx-hash:log-index`). Empty for
   * deployments that don't publish hashes on-chain.
   */
  onChainHashRegistryRef: Meta<string> = '';

  constructor(options: LicenseSaleOptions = {}) {
    super(options);
    if (options.skuId !== undefined) this.skuId = options.skuId;
    if (options.paymentId !== undefined) this.paymentId = options.paymentId;
    if (options.licenseeEmail !== undefined)
      this.licenseeEmail = options.licenseeEmail;
    if (options.licenseeLegalEntity !== undefined)
      this.licenseeLegalEntity = options.licenseeLegalEntity;
    if (options.licenseeJurisdiction !== undefined)
      this.licenseeJurisdiction = options.licenseeJurisdiction;
    if (options.rightsMedium !== undefined)
      this.rightsMedium = options.rightsMedium;
    if (options.rightsDistributionScope !== undefined)
      this.rightsDistributionScope = options.rightsDistributionScope;
    if (options.rightsExclusivity !== undefined)
      this.rightsExclusivity = options.rightsExclusivity;
    if (options.rightsDuration !== undefined)
      this.rightsDuration = options.rightsDuration;
    if (options.rightsTerritory !== undefined)
      this.rightsTerritory = options.rightsTerritory;
    if (options.rightsSublicensing !== undefined)
      this.rightsSublicensing = options.rightsSublicensing;
    if (options.rightsDerivatives !== undefined)
      this.rightsDerivatives = options.rightsDerivatives;
    if (options.pdfUrl !== undefined) this.pdfUrl = options.pdfUrl;
    if (options.pdfHash !== undefined) this.pdfHash = options.pdfHash;
    if (options.onChainHashRegistryRef !== undefined)
      this.onChainHashRegistryRef = options.onChainHashRegistryRef;
  }

  /**
   * Once `super.initialize()` has applied the framework's option-
   * override pass, capture the rights snapshot if (and only if) the
   * row arrived already issued. That's how the immutability guard
   * tells "freshly drafting a license" (snapshot still mutable) apart
   * from "loaded an already-issued row" (snapshot frozen).
   */
  override async initialize(): Promise<this> {
    await super.initialize();
    if (this.status === ContractStatus.ACCEPTED && (await this.isSaved())) {
      issuedRightsSnapshot.set(this, this.serializeRightsSnapshot());
    }
    return this;
  }

  /**
   * Return the current rights snapshot as a typed object. Read-only
   * for callers — mutation should go through assignment to the
   * individual `rights*` fields, gated by the issued-immutability
   * guard.
   */
  getRightsSnapshot(): LicenseRightsSnapshot {
    return {
      medium: this.rightsMedium,
      distributionScope: this.rightsDistributionScope,
      exclusivity: this.rightsExclusivity,
      duration: this.rightsDuration,
      territory: this.rightsTerritory,
      sublicensing: this.rightsSublicensing,
      derivatives: this.rightsDerivatives,
    };
  }

  /**
   * Revoke an issued license — moves status to `CANCELLED` without
   * touching the rights snapshot (which stays frozen). Throws if
   * called on a non-issued license; a draft license should be
   * deleted, not revoked.
   */
  revoke(): void {
    if (this.status !== ContractStatus.ACCEPTED) {
      throw new Error(
        `LicenseSale ${this.id ?? '<new>'}: cannot revoke from status '${this.status}' — only ACCEPTED licenses can be revoked`,
      );
    }
    this.status = ContractStatus.CANCELLED;
  }

  /**
   * Save with the immutability check: if the row was loaded with
   * `ACCEPTED` status, the rights snapshot at save time must match
   * the snapshot at load time. Anything else means an out-of-band
   * mutation crept in and we surface it instead of letting the row
   * drift silently.
   *
   * Newly-drafted licenses (where the row was constructed without
   * `ACCEPTED` status) capture their snapshot at the moment the
   * caller transitions to `ACCEPTED` and saves — `validateImmutable`
   * picks that up post-save on the next call.
   */
  override async save(options?: SmrtSaveOptions): Promise<this> {
    this.validateImmutable();
    const result = (await super.save(options)) as this;
    // If this save transitioned the row to ACCEPTED, freeze the
    // snapshot for future saves.
    if (
      this.status === ContractStatus.ACCEPTED &&
      !issuedRightsSnapshot.has(this)
    ) {
      issuedRightsSnapshot.set(this, this.serializeRightsSnapshot());
    }
    return result;
  }

  /**
   * Compare the current rights against the captured snapshot
   * (populated either at load time by `initialize` or at first
   * issuance by `save`). Throws on mismatch.
   */
  private validateImmutable(): void {
    const captured = issuedRightsSnapshot.get(this);
    if (!captured) return;
    const current = this.serializeRightsSnapshot();
    if (captured !== current) {
      throw new Error(
        `LicenseSale ${this.id ?? '<new>'}: rights snapshot is immutable once issued (status=ACCEPTED). ` +
          'Use revoke() to cancel the existing license and issue a new one with the updated rights.',
      );
    }
  }

  private serializeRightsSnapshot(): string {
    // Stable key ordering so a re-serialization after a no-op
    // assignment doesn't trip the equality check.
    return JSON.stringify({
      medium: this.rightsMedium,
      distributionScope: this.rightsDistributionScope,
      exclusivity: this.rightsExclusivity,
      duration: this.rightsDuration,
      territory: this.rightsTerritory,
      sublicensing: this.rightsSublicensing,
      derivatives: this.rightsDerivatives,
    });
  }
}

export default Contract;
