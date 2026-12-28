import { hasConnectedPaymentAuthority } from '../connected-payments-internal.js';
import { hasOrdinaryAccountingAuthority } from '../ordinary-accounting-internal.js';
import { hasRetentionAccountingAuthority } from '../retention-accounting-internal.js';
/**
 * Payment model - tracks payments with ledger integration
 * @packageDocumentation
 */

import {
  crossPackageRef,
  field,
  foreignKey,
  type SmrtDeleteOptions,
  SmrtObject,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import type { Journal } from '@happyvertical/smrt-ledgers';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import {
  assertAllocationParent,
  claimAllocationParent,
} from '../allocation-integrity.js';
import {
  assertCustomerFundsWrite,
  customerFundsState,
} from '../customer-funds-internal.js';
import { assertIntegerMinorUnits } from '../money.js';
import {
  assertPaymentReversalWrite,
  isProcessorMethod,
} from '../payment-reversal-internal.js';
import {
  type PaymentKind,
  PaymentMethod,
  type PaymentOptions,
  PaymentStatus,
  type RecordPaymentOptions,
} from '../types/index.js';

/**
 * Legal status transitions for a Payment, keyed by the prior persisted status.
 * A status mapping to itself (no-op re-save) is always permitted and handled
 * separately. Transitioning *into* COMPLETED is additionally gated on the
 * verified `recordPayment()` settlement path (see {@link Payment.save}) — it is
 * never reachable by raw mass-assignment even though it appears here as a
 * structurally legal edge out of PENDING.
 *
 * Forward path: PENDING → COMPLETED, with FAILED / CANCELLED as alternate
 * terminal exits from PENDING and REFUNDED / REVERSED reachable from COMPLETED.
 */
const PAYMENT_STATUS_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  [PaymentStatus.PENDING]: [
    PaymentStatus.COMPLETED,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELLED,
  ],
  // Money that moved goes back as a refund. REVERSED undoes a record made in
  // error and is reachable only through reverseRecordedPayment() (#6512).
  [PaymentStatus.COMPLETED]: [PaymentStatus.REFUNDED, PaymentStatus.REVERSED],
  // Terminal states.
  [PaymentStatus.FAILED]: [],
  [PaymentStatus.REFUNDED]: [],
  [PaymentStatus.REVERSED]: [],
  [PaymentStatus.CANCELLED]: [],
};

/**
 * Module-scoped record of the status each Payment instance was loaded with,
 * so the save-time transition guard can compare the prior persisted status
 * against the one being written without adding a persisted column. WeakMap
 * keeps it out of the schema and GCs with the instance — same pattern as the
 * other commerce models.
 */
const loadedPaymentStatus = new WeakMap<Payment, PaymentStatus>();

/**
 * Marks instances whose transition into COMPLETED is being driven by the
 * verified `recordPayment()` settlement path (which posts a balanced journal
 * before flipping the status). The save-time guard consults this set so that
 * COMPLETED can only be reached through that path, never via raw
 * mass-assignment on the generated update route. Cleared after the save runs.
 */
const settlementInProgress = new WeakSet<Payment>();

/** Prevent concurrent temporary executor bindings on the same instance. */
const recordingInProgress = new WeakSet<Payment>();

/**
 * Payment represents a financial transaction against a contract.
 *
 * Payments can be integrated with smrt-ledgers to automatically
 * create balanced journal entries for proper accounting.
 *
 * @example
 * ```typescript
 * // Create a payment
 * const payment = await payments.create({
 *   contractId: order.id,
 *   customerId: customer.id,
 *   amount: 1500.00,
 *   method: PaymentMethod.CREDIT_CARD,
 *   transactionId: 'stripe_pi_123456'
 * });
 *
 * // Record with ledger integration
 * await payment.recordPayment({
 *   ledgerId: ledger.id,
 *   receivablesAccountId: arAccount.id,
 *   cashAccountId: bankAccount.id
 * });
 * ```
 */
@TenantScoped({ mode: 'optional' })
@smrt({
  display: {
    list: ['reference', 'customerId', 'status', 'amount', 'paidAt'],
    label: 'reference',
  },
  // ROOT FIX (S5 audit #1390 round 4): restrict the generated create/update
  // write surface so privileged / settlement-derived fields can NEVER be set
  // by a generated REST/MCP route — closing the status-mass-assignment vector
  // at the surface rather than relying solely on the save()-time guard.
  //
  // `writable` is an allowlist: only these fields survive applyWritablePolicy()
  // on BOTH create and update (#1540). Deliberately EXCLUDED:
  //  - `status` — a COMPLETED Payment is settlement proof downstream
  //    (PaymentIntent's PAID verification trusts it). It is only ever set by
  //    the verified `recordPayment()` settlement path, never by a caller. This
  //    closes the "forged COMPLETED Payment via api.create" vector (codex HIGH#1).
  //  - `journalId` / `paidAt` — settlement-derived, written by recordPayment().
  //  - `syncedAt` — provider-sync bookkeeping, written by the sync path.
  api: {
    include: ['list', 'get', 'create', 'update'],
    writable: [
      'kind',
      'contractId',
      'customerId',
      'amount',
      'currency',
      'method',
      'transactionId',
      'reference',
      'notes',
      'externalId',
      'externalProvider',
      'backendId',
      'backendTxRef',
      'nativeAmount',
      'nativeCurrency',
      'usdAtQuote',
      'usdAtConfirmation',
    ],
  },
  // NOTE: `recordPayment` is intentionally NOT exposed over MCP. It posts a
  // balanced journal into smrt-ledgers (moves money in the books) and flips
  // the payment to COMPLETED — not safe as an unguarded MCP tool that carries
  // no authz. Financial mutations must go through application code that
  // enforces permissions. The MCP create/update tools honor the same
  // `api.writable` allowlist above, so `status` is unsettable over MCP too.
  // See S5 audit #1390.
  mcp: { include: ['list', 'get'] },
  cli: { skipApiCheck: true },
})
export class Payment extends SmrtObject {
  /** Incoming settlement or outgoing customer refund. Amount stays positive. */
  kind: PaymentKind = 'payment';

  /** Command-owned customer advance policy, source lineage and append-only application evidence. */
  @field({ type: 'text', ui: { hidden: true } })
  customerFundsJson = '';

  /** Immutable provider-refund source binding owned by retention commands. */
  @field({ sensitive: true })
  retentionAccountingBindingJson = '';

  /** Immutable ordinary-provider refund reservation; command-owned. */
  @field({ sensitive: true })
  ordinaryAccountingBindingJson = '';

  /**
   * Tenant ID for multi-tenant isolation
   * Nullable to support both tenant-scoped and global payments
   */
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  /**
   * Contract this payment is for
   */
  @field({
    description: 'The order or agreement this payment is for, if any.',
    descriptionKey: 'commerce.fields.payment.contractid.description',
  })
  @foreignKey('SalesContract', { validateSubtype: true })
  contractId: string | null = null;

  /**
   * Customer who made the payment
   */
  @field({
    description: 'The customer who paid.',
    descriptionKey: 'commerce.fields.payment.customerid.description',
  })
  @foreignKey('Customer')
  customerId: string | null = null;

  /**
   * Payment amount, in **integer minor units** (cents, satoshis).
   *
   * The `= 0` initializer is load-bearing: SMRT maps an integer literal to
   * INTEGER and a decimal literal to DECIMAL. This is the figure
   * `PaymentAllocation.save()` caps allocations against and `Invoice.amountPaid`
   * is summed from, so it must be in the same exact units as both (#2401).
   */
  @field({
    description: 'How much was paid.',
    descriptionKey: 'commerce.fields.payment.amount.description',
    ui: { format: 'money' },
  })
  amount: number = 0;

  /**
   * Currency code (ISO 4217)
   */
  @field({
    description: 'The currency of the payment.',
    descriptionKey: 'commerce.fields.payment.currency.description',
    ui: { widget: 'currency' },
  })
  currency: string = 'USD';

  /**
   * Payment method used
   */
  @field({
    description: 'How it was paid: cash, check, card, bank transfer or other.',
    descriptionKey: 'commerce.fields.payment.method.description',
  })
  method: PaymentMethod = PaymentMethod.BANK_TRANSFER;

  /**
   * Current payment status
   */
  @field({
    description:
      'Whether the payment is pending, completed, failed, refunded or reversed.',
    descriptionKey: 'commerce.fields.payment.status.description',
  })
  status: PaymentStatus = PaymentStatus.PENDING;

  /**
   * External transaction ID (from payment processor)
   */
  transactionId: string = '';

  /**
   * Internal reference number
   */
  @field({
    description: 'A reference note, such as a check number.',
    descriptionKey: 'commerce.fields.payment.reference.description',
  })
  reference: string = '';

  /**
   * Link to smrt-ledgers Journal (created by recordPayment)
   */
  @crossPackageRef('@happyvertical/smrt-ledgers:Journal')
  journalId: string = '';

  /**
   * When the payment was completed
   */
  @field({
    description: 'When the money was received.',
    descriptionKey: 'commerce.fields.payment.paidat.description',
  })
  paidAt: Date | null = null;

  /**
   * Notes about the payment
   */
  @field({
    description: 'Anything worth remembering about this payment.',
    descriptionKey: 'commerce.fields.payment.notes.description',
    ui: { widget: 'textarea' },
  })
  notes: string = '';

  // ============================================================================
  // Provider Sync
  // ============================================================================

  /**
   * External ID in accounting provider (e.g., QBO payment ID)
   */
  externalId: string = '';

  /**
   * Accounting provider name ('quickbooks' | 'stripe' | 'paypal' | etc.)
   */
  externalProvider: string = '';

  /**
   * When payment was last synced to provider
   */
  syncedAt: Date | null = null;

  // ============================================================================
  // Payment Backend Identity
  // ============================================================================
  //
  // When a `PaymentBackend` adapter (Stripe, x402, BTC RPC, etc.) brokers the
  // payment rather than a human recording it manually, we capture the
  // backend identity, its native-currency amount, and the USD valuation at
  // both quote and confirmation time. The classic `amount` / `currency`
  // pair stays as the canonical settlement number; the backend fields
  // describe *how* the funds arrived and let downstream accounting close
  // the loop on volatile-currency drift.
  //
  // All fields default to empty / zero so existing Payment consumers that
  // pre-date the marketplace adapter machinery are unaffected.

  /**
   * Stable identifier of the `PaymentBackend` adapter that served this
   * payment — e.g. `base-usdc`, `solana-usdc`, `btc`, `stripe`, `paypal`.
   *
   * Distinct from {@link externalProvider}: `backendId` names the SMRT
   * payment-rail adapter, while `externalProvider` names a downstream
   * accounting destination (QuickBooks, Stripe-the-accounting-source).
   * The same Stripe payment will have `backendId: 'stripe'` AND
   * `externalProvider: 'stripe'`; a crypto payment synced to QBO will
   * have `backendId: 'base-usdc'` and `externalProvider: 'quickbooks'`.
   */
  backendId: string = '';

  /**
   * Chain transaction hash or backend aggregator's reference id. For
   * on-chain payments this is the tx hash (`0x...` on EVM, base58 sig on
   * Solana, txid on Bitcoin); for fiat-rail backends it's the gateway's
   * own reference. Kept distinct from {@link transactionId} so consumers
   * that already populate `transactionId` with a provider-internal id
   * don't have to overload it.
   */
  backendTxRef: string = '';

  /**
   * The amount the backend actually moved, in the native currency's own
   * **integer minor units** — satoshis for BTC, cents for a fiat rail. For
   * stablecoin rails this typically equals `amount`; for volatile-currency
   * rails it's the satoshi/wei figure the chain recorded, independent of any
   * USD valuation.
   *
   * Fresh PostgreSQL and DuckDB INTEGER columns materialize as BIGINT. SMRT
   * rejects values outside JavaScript's safe-integer range during hydration;
   * existing PostgreSQL `int4` columns require the explicit widening in #2424.
   */
  nativeAmount: number = 0;

  /**
   * Code identifying the native currency `nativeAmount` is denominated
   * in. Mirrors the `backendId` namespacing convention — `USDC-base`,
   * `BTC`, `ETH`, `USD-stripe`. Empty string means "use {@link currency}"
   * (i.e. the payment was already quoted and settled in the same
   * currency).
   */
  nativeCurrency: string = '';

  /**
   * USD valuation of the payment at the moment the price was quoted to
   * the buyer (typically the moment a `PaymentIntent` was issued), in
   * **integer minor units** (US cents). A default of `0` means no USD-quote
   * snapshot was taken (the payment was already USD-denominated or the
   * backend doesn't require drift accounting).
   *
   * This is money describing the same funds as {@link Payment.amount}, so it
   * converts with it — a dollars-here / cents-there split would make
   * {@link Payment.usdDrift} meaningless (#2401).
   */
  usdAtQuote: number = 0;

  /**
   * USD valuation of the payment at the moment it was confirmed on the
   * backend (chain confirmation, gateway settlement, etc.), in integer minor
   * units (US cents). The delta between {@link usdAtQuote} and
   * `usdAtConfirmation` is the USD drift the operator absorbs (positive or
   * negative) when accepting payment in a volatile native currency (#2401).
   */
  usdAtConfirmation: number = 0;

  /**
   * Connected provider account (for example a Stripe `acct_...`) a direct
   * charge was made on, so the funds landed with the tenant rather than the
   * platform (#3831). Empty for platform-account and non-Connect payments.
   * Server-managed: written only by the connected-payments commands.
   */
  connectedAccountId: string = '';

  /** Immutable host-supplied agreement/fee-policy version at checkout pricing. */
  connectedFeePolicyRef: string = '';

  /**
   * Platform application fee the provider withheld from this direct charge,
   * in integer minor units of {@link currency} (#3831). Settled at source, so
   * {@link recordPayment} books it as a fee expense, never as a payable.
   * Server-managed.
   */
  applicationFeeCents: number = 0;

  /**
   * For a `refund` of a connected charge, the `Payment` it refunds (#3831).
   * Server-managed.
   */
  refundOfPaymentId: string = '';

  /**
   * For a `refund` of a connected charge, the provider's refund state:
   * `requested` (recorded before the provider is asked), `pending` until the
   * provider confirms it, then `succeeded` (journaled) or `failed` (#3831).
   * Server-managed.
   */
  connectedRefundState: '' | 'requested' | 'pending' | 'succeeded' | 'failed' =
    '';

  /**
   * For a `refund` of a connected charge, whether the platform's application
   * fee was refunded with it (#3831). Server-managed and frozen.
   */
  applicationFeeRefunded: boolean = false;

  // ============================================================================
  // Reversal (#6512): written once, only by reverseRecordedPayment()
  // ============================================================================

  /** When the payment was reversed. Null for every payment that still counts. */
  @field({
    description: 'When this payment was reversed, if it was.',
    descriptionKey: 'commerce.fields.payment.reversedat.description',
  })
  reversedAt: Date | null = null;

  /** Who reversed it. */
  reversedBy: string = '';

  /** Why it was reversed, in that person's words. */
  @field({
    description: 'Why this payment was reversed.',
    descriptionKey: 'commerce.fields.payment.reversalreason.description',
  })
  reversalReason: string = '';

  /** The separate journal that cancels {@link journalId}. */
  @crossPackageRef('@happyvertical/smrt-ledgers:Journal', { nullable: true })
  reversalJournalId: string | null = null;

  /** The caller's request id, so a retry returns the same reversal. */
  reversalRequestId: string = '';

  constructor(options: PaymentOptions = {}) {
    super(options);
    if (options.kind !== undefined) this.kind = options.kind;
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.contractId !== undefined) this.contractId = options.contractId;
    if (options.customerId !== undefined) this.customerId = options.customerId;
    if (options.amount !== undefined) this.amount = options.amount;
    if (options.currency !== undefined) this.currency = options.currency;
    if (options.method !== undefined) this.method = options.method;
    if (options.status !== undefined) this.status = options.status;
    if (options.transactionId !== undefined)
      this.transactionId = options.transactionId;
    if (options.reference !== undefined) this.reference = options.reference;
    if (options.customerFundsJson !== undefined)
      this.customerFundsJson = options.customerFundsJson;
    if (options.journalId !== undefined) this.journalId = options.journalId;
    if (options.paidAt !== undefined) this.paidAt = options.paidAt;
    if (options.notes !== undefined) this.notes = options.notes;
    if (options.externalId !== undefined) this.externalId = options.externalId;
    if (options.externalProvider !== undefined)
      this.externalProvider = options.externalProvider;
    if (options.syncedAt !== undefined) this.syncedAt = options.syncedAt;
    if (options.backendId !== undefined) this.backendId = options.backendId;
    if (options.backendTxRef !== undefined)
      this.backendTxRef = options.backendTxRef;
    if (options.nativeAmount !== undefined)
      this.nativeAmount = options.nativeAmount;
    if (options.nativeCurrency !== undefined)
      this.nativeCurrency = options.nativeCurrency;
    if (options.usdAtQuote !== undefined) this.usdAtQuote = options.usdAtQuote;
    if (options.usdAtConfirmation !== undefined)
      this.usdAtConfirmation = options.usdAtConfirmation;
    if (options.connectedAccountId !== undefined)
      this.connectedAccountId = options.connectedAccountId;
    if (options.connectedFeePolicyRef !== undefined)
      this.connectedFeePolicyRef = options.connectedFeePolicyRef;
    if (options.applicationFeeCents !== undefined)
      this.applicationFeeCents = options.applicationFeeCents;
    if (options.refundOfPaymentId !== undefined)
      this.refundOfPaymentId = options.refundOfPaymentId;
    if (options.connectedRefundState !== undefined)
      this.connectedRefundState = options.connectedRefundState;
    if (options.applicationFeeRefunded !== undefined)
      this.applicationFeeRefunded = options.applicationFeeRefunded;
  }

  /**
   * Capture the persisted status the row was loaded with, so the save-time
   * transition guard can reject illegal status flips made via raw field
   * assignment (mass-assignment on the generated update route, a stale caller,
   * etc.). Freshly-constructed (not-yet-saved) payments have no prior status.
   */
  override async initialize(): Promise<this> {
    await super.initialize();
    if (await this.isSaved()) {
      loadedPaymentStatus.set(this, this.status);
    }
    return this;
  }

  /**
   * Save-time state-machine guard (S5 audit #1390).
   *
   * `status` is mass-assignable on the generated update/create routes, and a
   * COMPLETED Payment is treated as settlement proof downstream — e.g.
   * {@link PaymentIntent}'s PAID verification trusts a COMPLETED Payment row.
   * A forged `status: 'completed'` (with arbitrary amounts and no journal)
   * would therefore satisfy that check without any money having moved.
   *
   * This guard enforces two things:
   *  - **Transitions must be legal** per {@link PAYMENT_STATUS_TRANSITIONS}.
   *  - **Reaching COMPLETED requires the verified settlement path — on
   *    creation AND on update.** Only `recordPayment()` (which posts a
   *    balanced journal and links `journalId`) may write a Payment into
   *    COMPLETED; it announces itself via {@link settlementInProgress}. A raw
   *    `status: 'completed'` is rejected whether the row is brand-new (a
   *    GENESIS `create({ status: 'completed' })`) or already persisted — that
   *    is the exact path a forged COMPLETED would take to satisfy
   *    PaymentIntent's PAID verification without any money having moved (codex
   *    HIGH#1, #1390 round 5). There is deliberately NO import/fixture
   *    carve-out: a COMPLETED Payment is settlement proof downstream, so it is
   *    only ever reachable through `recordPayment()`, on every surface
   *    (REST/MCP/CLI/direct). Fixtures/migrations that need a completed payment
   *    must drive it through `recordPayment()` (or start non-COMPLETED).
   */
  override async save(options?: SmrtSaveOptions): Promise<this> {
    return this.withTransaction(async () => {
      if (this.kind !== 'payment' && this.kind !== 'refund')
        throw new Error('Payment kind must be payment or refund');
      // The claim is the compare-and-swap against the caller's revision (it
      // advances the stored revision), so the guarded save below must expect
      // the revision the claim just wrote, not the caller's pre-claim one.
      const callerRevision = options?.expectedUpdatedAt;
      await claimAllocationParent(this, 'payment', callerRevision);
      if (callerRevision !== undefined && this.updated_at)
        options = { ...options, expectedUpdatedAt: this.updated_at };
      // Whole minor units on every surface (#2401). `amount` is what
      // `PaymentAllocation.save()` and `Payout.assertCappedBySourcePayment()` cap
      // against with exact integer comparisons, so a fractional major-unit write
      // here would silently break both.
      assertIntegerMinorUnits('Payment', this.id || '<new>', [
        ['amount', this.amount],
        ['nativeAmount', this.nativeAmount],
        ['usdAtQuote', this.usdAtQuote],
        ['usdAtConfirmation', this.usdAtConfirmation],
        ['applicationFeeCents', this.applicationFeeCents],
      ]);
      if (
        this.applicationFeeCents < 0 ||
        this.applicationFeeCents > this.amount
      )
        throw new Error(
          'Payment applicationFeeCents must be between 0 and the payment amount',
        );
      if (this.applicationFeeCents > 0 && !this.connectedAccountId)
        throw new Error(
          'Payment applicationFeeCents requires a connectedAccountId',
        );

      const priorRow = await this.loadPersistedRow();
      if (priorRow?.status === PaymentStatus.REVERSED)
        throw new Error(`Payment ${this.id}: a reversed payment cannot change`);
      if (
        this.status === PaymentStatus.REVERSED ||
        this.reversedAt ||
        this.reversedBy ||
        this.reversalReason ||
        this.reversalJournalId ||
        this.reversalRequestId
      )
        assertPaymentReversalWrite(this);
      if (this.customerFundsJson || priorRow?.customer_funds_json)
        assertCustomerFundsWrite(this);
      const ordinaryBinding =
        this.ordinaryAccountingBindingJson ||
        String(priorRow?.ordinary_accounting_binding_json ?? '');
      if (
        ordinaryBinding &&
        !hasOrdinaryAccountingAuthority(
          this.tenantId,
          JSON.parse(ordinaryBinding).invoiceId,
        )
      )
        throw new Error(
          'Provider-recorded refund is immutable; use an explicit reversal workflow',
        );
      const retainedBinding =
        this.retentionAccountingBindingJson ||
        String(priorRow?.retention_accounting_binding_json ?? '');
      if (
        retainedBinding &&
        !hasRetentionAccountingAuthority(
          this.tenantId,
          JSON.parse(retainedBinding).invoiceId,
        )
      )
        throw new Error(
          'Provider-recorded refund is immutable; use an explicit reversal workflow',
        );
      // A connected charge or refund (#3831) is written only by the
      // connected-payments commands: its identity and amounts never change
      // after the first write, even while PENDING (a pending refund can wait
      // days for the provider), so a generated update cannot repoint it.
      // Every write of a connected row (creation, refund state, provider
      // reference, status) must come from a connected-payments command for
      // its tenant: generated surfaces (including CLI `--from-file`) cannot
      // forge or advance one.
      if (
        (this.connectedAccountId ||
          String(priorRow?.connected_account_id ?? '')) &&
        !hasConnectedPaymentAuthority(this.tenantId)
      )
        throw new Error(
          'Connected payments and refunds are written only by the connected-payments commands',
        );
      if (priorRow && String(priorRow.connected_account_id ?? ''))
        this.assertConnectedIdentityUnchanged(priorRow);
      const prior =
        priorRow && priorRow.status != null
          ? (priorRow.status as PaymentStatus)
          : loadedPaymentStatus.get(this);
      this.assertStatusTransition(prior);

      // Reaching COMPLETED is only legal via the verified settlement path,
      // regardless of whether this is a create (no persisted prior) or an
      // update of an existing row. A GENESIS create with status: COMPLETED would
      // otherwise forge settlement proof, so we close it here at the model level
      // — this covers EVERY surface (REST/MCP/CLI/direct), independent of any
      // writable-allowlist gap on a given surface.
      const reachingCompleted =
        this.status === PaymentStatus.COMPLETED &&
        prior !== PaymentStatus.COMPLETED;
      if (reachingCompleted && !settlementInProgress.has(this)) {
        throw new Error(
          `Payment ${this.id || '<new>'}: cannot set status to COMPLETED via ` +
            'raw assignment — a Payment is only completed through ' +
            'recordPayment(), which posts a balanced settlement journal. Use ' +
            'recordPayment() instead of setting status directly.',
        );
      }

      // Freeze the settled monetary fields once the row is already COMPLETED in
      // the database (S5 audit #1390 round 6 — codex ROOT INSIGHT; mirrors the
      // PaymentIntent PAID backing-field freeze). A COMPLETED Payment is
      // settlement proof: its amount was reconciled against a balanced journal
      // and is trusted downstream — PaymentIntent's PAID verification binds the
      // winning option's `nativeAmount` to `Payment.amount` / `nativeAmount`. The
      // only legal exit from COMPLETED is COMPLETED → REFUNDED, and a refund must
      // NOT alter the settled figures. Closing this at the model level covers
      // EVERY surface (REST/MCP/CLI/direct), independent of the per-surface
      // writable allowlist (`amount`/`currency`/`nativeAmount`/... are writable
      // on a *new* PENDING payment, but must be immutable once settled).
      if (
        priorRow &&
        (priorRow.status === PaymentStatus.COMPLETED ||
          priorRow.status === PaymentStatus.REFUNDED)
      ) {
        this.assertSettledAmountsUnchanged(priorRow);
        this.assertCollectionEvidenceKept(priorRow);
      }

      try {
        await assertAllocationParent(this, 'payment');
        const result = (await super.save(options)) as this;
        loadedPaymentStatus.set(this, this.status);
        return result;
      } finally {
        settlementInProgress.delete(this);
      }
    });
  }

  /** Managed receipts and refunds retain immutable cash provenance. */
  override async delete(options: SmrtDeleteOptions = {}): Promise<void> {
    const persisted = await this.loadPersistedRow();
    if (
      this.retentionAccountingBindingJson ||
      persisted?.retention_accounting_binding_json ||
      this.ordinaryAccountingBindingJson ||
      persisted?.ordinary_accounting_binding_json
    )
      throw new Error('Provider-recorded refund history cannot be deleted');
    if (this.customerFundsJson || persisted?.customer_funds_json)
      throw new Error('Customer funds cash history cannot be deleted');
    if (this.connectedAccountId || persisted?.connected_account_id)
      throw new Error('Connected payment and refund history cannot be deleted');
    if (persisted?.status === PaymentStatus.REVERSED)
      throw new Error('Reversed payment history cannot be deleted');
    return super.delete(options);
  }

  /** See the connected-row guard in {@link save}. */
  private assertConnectedIdentityUnchanged(
    priorRow: Record<string, unknown>,
  ): void {
    const frozen: Array<[string, unknown, unknown]> = [
      ['kind', String(priorRow.kind ?? 'payment'), this.kind],
      [
        'connectedFeePolicyRef',
        String(priorRow.connected_fee_policy_ref ?? ''),
        this.connectedFeePolicyRef,
      ],
      ['amount', Number(priorRow.amount ?? 0), Number(this.amount ?? 0)],
      ['currency', String(priorRow.currency ?? ''), this.currency],
      ['backendId', String(priorRow.backend_id ?? ''), this.backendId],
      [
        // A refund's provider reference is set once, in the same write that
        // records the provider's answer (connectedRefundState leaves
        // `requested`, which no generated surface can write).
        'backendTxRef',
        !priorRow.backend_tx_ref &&
        priorRow.connected_refund_state === 'requested' &&
        this.connectedRefundState !== 'requested'
          ? this.backendTxRef
          : String(priorRow.backend_tx_ref ?? ''),
        this.backendTxRef,
      ],
      [
        'transactionId',
        String(priorRow.transaction_id ?? ''),
        this.transactionId,
      ],
      [
        'connectedAccountId',
        String(priorRow.connected_account_id ?? ''),
        this.connectedAccountId,
      ],
      [
        'applicationFeeCents',
        Number(priorRow.application_fee_cents ?? 0),
        Number(this.applicationFeeCents ?? 0),
      ],
      [
        'refundOfPaymentId',
        String(priorRow.refund_of_payment_id ?? ''),
        this.refundOfPaymentId,
      ],
      [
        'applicationFeeRefunded',
        Boolean(priorRow.application_fee_refunded),
        Boolean(this.applicationFeeRefunded),
      ],
    ];
    for (const [field, prior, next] of frozen)
      if (prior !== next)
        throw new Error(
          `Payment ${this.id}: '${field}' of a connected payment or refund cannot change`,
        );
  }

  /**
   * Reject an illegal status flip. Compares the about-to-be-written status
   * against the status the row was loaded with. No-op transitions (status
   * unchanged) and brand-new rows (no prior) are always allowed — the
   * COMPLETED-specific settlement requirement is enforced separately in
   * {@link save}.
   */
  private assertStatusTransition(prior: PaymentStatus | undefined): void {
    if (prior === undefined) return; // new row — any starting status (subject to the COMPLETED gate)
    if (prior === this.status) return; // no-op re-save
    const allowed = PAYMENT_STATUS_TRANSITIONS[prior] ?? [];
    if (!allowed.includes(this.status)) {
      throw new Error(
        `Payment ${this.id}: illegal status transition '${prior}' → '${this.status}'. ` +
          'Use the guarded helpers (recordPayment / markFailed / cancel).',
      );
    }
  }

  /**
   * Load the AUTHORITATIVE persisted row (S5 audit #1390 round 4, codex HIGH#1;
   * extended round 6 to carry the full row, not just `status`). The WeakMap is
   * only populated when {@link initialize} loaded the row from the DB; it is
   * empty for an instance built via
   * `collection.create({ id: <existing>, _skipLoad: true })` — the upsert path
   * that lets a caller write onto an existing row without hydrating it. Trusting
   * an empty WeakMap there would treat the write as a brand-new row and skip the
   * transition guard entirely (a poisonable prior-state).
   *
   * So when this instance carries an `id`, read the persisted row straight from
   * the database and use it as the prior — a create-onto-existing is an update.
   * Returns `undefined` when no row exists (truly new), so callers fall back to
   * the WeakMap (which is also empty then). Settled-amount columns are
   * snake_case (`native_amount`, etc.); the `status` column is single-word.
   */
  private async loadPersistedRow(): Promise<
    Record<string, unknown> | undefined
  > {
    if (!this.id) return undefined;
    try {
      const row = await this.getCanonicalPersistedRow({ id: this.id });
      return row ?? undefined;
    } catch {
      // DB not ready / table absent — treat as new (in-memory fallback in save).
      return undefined;
    }
  }

  /**
   * Reject any change to the settled monetary fields of an already-COMPLETED
   * Payment (S5 audit #1390 round 6 — codex ROOT INSIGHT). Mirrors the
   * PaymentIntent PAID backing-field freeze. A COMPLETED Payment's economic
   * identity is settled: the `amount` was posted into a balanced journal and is
   * the figure PaymentIntent's PAID verification reconciles against, so it (and
   * the native/USD valuation fields that describe the same money) must not
   * drift. The only legal status move out of COMPLETED is REFUNDED, which
   * reverses the funds without rewriting how much they were. Compared against
   * the AUTHORITATIVE persisted row so the freeze holds on every surface, even
   * for an un-hydrated create-onto-existing upsert.
   */
  private assertSettledAmountsUnchanged(
    priorRow: Record<string, unknown>,
  ): void {
    const frozen: Array<[string, number | string, number | string]> = [
      ['journalId', String(priorRow.journal_id ?? ''), this.journalId ?? ''],
      [
        'paidAt',
        priorRow.paid_at == null
          ? ''
          : new Date(priorRow.paid_at as string | number).getTime(),
        this.paidAt == null ? '' : new Date(this.paidAt).getTime(),
      ],
      ['kind', String(priorRow.kind ?? 'payment'), this.kind],
      [
        'connectedFeePolicyRef',
        String(priorRow.connected_fee_policy_ref ?? ''),
        this.connectedFeePolicyRef,
      ],
      ['amount', Number(priorRow.amount ?? 0), Number(this.amount ?? 0)],
      [
        'currency',
        String(priorRow.currency ?? ''),
        String(this.currency ?? ''),
      ],
      [
        'nativeAmount',
        Number(priorRow.native_amount ?? 0),
        Number(this.nativeAmount ?? 0),
      ],
      [
        'nativeCurrency',
        String(priorRow.native_currency ?? ''),
        String(this.nativeCurrency ?? ''),
      ],
      [
        'usdAtQuote',
        Number(priorRow.usd_at_quote ?? 0),
        Number(this.usdAtQuote ?? 0),
      ],
      [
        'usdAtConfirmation',
        Number(priorRow.usd_at_confirmation ?? 0),
        Number(this.usdAtConfirmation ?? 0),
      ],
      [
        'connectedAccountId',
        String(priorRow.connected_account_id ?? ''),
        String(this.connectedAccountId ?? ''),
      ],
      [
        'applicationFeeCents',
        Number(priorRow.application_fee_cents ?? 0),
        Number(this.applicationFeeCents ?? 0),
      ],
      [
        'refundOfPaymentId',
        String(priorRow.refund_of_payment_id ?? ''),
        String(this.refundOfPaymentId ?? ''),
      ],
      [
        'connectedRefundState',
        String(priorRow.connected_refund_state ?? ''),
        String(this.connectedRefundState ?? ''),
      ],
    ];
    for (const [field, prior, next] of frozen) {
      if (prior !== next) {
        throw new Error(
          `Payment ${this.id}: '${field}' is frozen once the payment is ` +
            `COMPLETED (was '${prior}', got '${next}'). A settled payment's ` +
            'monetary fields cannot be mutated — issue a refund instead.',
        );
      }
    }
  }

  /**
   * A settled payment may gain a provider reference (a later sync fills it in)
   * but never lose one: that reference is what proves a provider collected the
   * money, so clearing it would let a reversal (#6512) hide a real charge.
   */
  private assertCollectionEvidenceKept(
    priorRow: Record<string, unknown>,
  ): void {
    const kept: Array<[string, unknown, string]> = [
      ['externalId', priorRow.external_id, this.externalId],
      ['externalProvider', priorRow.external_provider, this.externalProvider],
      ['backendId', priorRow.backend_id, this.backendId],
      ['backendTxRef', priorRow.backend_tx_ref, this.backendTxRef],
      ['transactionId', priorRow.transaction_id, this.transactionId],
      // With either reference, the method says whether a processor was involved.
      [
        'method',
        (priorRow.transaction_id || priorRow.backend_tx_ref) &&
        isProcessorMethod(priorRow.method as PaymentMethod) &&
        !isProcessorMethod(this.method)
          ? priorRow.method
          : '',
        '',
      ],
    ];
    for (const [field, prior, next] of kept)
      if (prior && !next)
        throw new Error(
          `Payment ${this.id}: '${field}' shows how a settled payment was ` +
            'collected and cannot be cleared',
        );
  }

  /**
   * USD drift between quote time and confirmation time — what the
   * operator gained (positive) or lost (negative) by accepting a
   * volatile-currency payment. Returns `0` when either side of the
   * comparison is missing or zero, so callers don't have to special-case
   * fiat-rail / stablecoin payments.
   */
  usdDrift(): number {
    if (!this.usdAtQuote || !this.usdAtConfirmation) return 0;
    return this.usdAtConfirmation - this.usdAtQuote;
  }

  /**
   * Check if payment is pending
   */
  isPending(): boolean {
    return this.status === PaymentStatus.PENDING;
  }

  /**
   * Check if payment is completed
   */
  isCompleted(): boolean {
    return this.status === PaymentStatus.COMPLETED;
  }

  /**
   * Check if payment is refunded
   */
  isRefunded(): boolean {
    return this.status === PaymentStatus.REFUNDED;
  }

  /** Check if a payment recorded by hand was reversed */
  isReversed(): boolean {
    return this.status === PaymentStatus.REVERSED;
  }

  /**
   * Record the payment and create a balanced journal entry.
   *
   * Creates a journal entry in smrt-ledgers:
   * - Debit: Cash/Bank account (assets increase)
   * - Credit: Accounts Receivable (receivables decrease)
   *
   * Both sides carry `this.amount`, so the journal posted from commerce is
   * denominated in **integer minor units** like the rest of this package
   * (#2401). smrt-ledgers is unit-agnostic — its `BALANCE_EPSILON` only checks
   * that debits equal credits — and integer entries balance exactly, so this is
   * strictly tighter than the major-unit journals commerce used to post.
   *
   * @param options - Ledger and account configuration
   * @returns The created journal
   *
   * @example
   * ```typescript
   * const journal = await payment.recordPayment({
   *   ledgerId: ledger.id,
   *   receivablesAccountId: arAccount.id,
   *   cashAccountId: bankAccount.id
   * });
   * console.log(`Created journal: ${journal.number}`);
   * ```
   */
  async recordPayment(options: RecordPaymentOptions): Promise<Journal> {
    if (recordingInProgress.has(this)) {
      throw new Error('Payment recording is already in progress');
    }
    if (this.status === PaymentStatus.COMPLETED) {
      throw new Error('Payment already recorded');
    }
    const previous = {
      status: this.status,
      journalId: this.journalId,
      paidAt: this.paidAt,
      loadedStatus: loadedPaymentStatus.get(this),
    };
    recordingInProgress.add(this);
    try {
      await this.withTransaction(async () => {
        if (!this.isPersisted) await this.save();
        // The revision claim is a write fence, including under PostgreSQL
        // repeatable-read snapshots. A stale contender must reload and retry
        // instead of posting from an earlier pending-payment snapshot.
        if (!this.updated_at) {
          throw new Error(
            'Payment revision is missing; reload before recording',
          );
        }
        await this.claimRevision(this.updated_at);
        // In-memory status can be edited without saving (including markFailed).
        // Only the claimed persisted row decides whether settlement happened.
        const persisted = await this.getCanonicalPersistedRow({ id: this.id });
        if (!persisted) throw new Error('Claimed payment could not be loaded');
        if (persisted.status === PaymentStatus.COMPLETED) {
          throw new Error('Payment already recorded');
        }
        await this.postPaymentInTransaction(options);
      });
    } catch (error) {
      this.status = previous.status;
      this.journalId = previous.journalId;
      this.paidAt = previous.paidAt;
      if (previous.loadedStatus === undefined) loadedPaymentStatus.delete(this);
      else loadedPaymentStatus.set(this, previous.loadedStatus);
      throw error;
    } finally {
      recordingInProgress.delete(this);
      settlementInProgress.delete(this);
    }

    // Return a journal on the caller's executor, not the now-closed transaction.
    const { JournalCollection } = await import('@happyvertical/smrt-ledgers');
    const journals = await JournalCollection.create({
      ...this.options,
      db: this.db,
    });
    const journal = await journals.get({ id: this.journalId });
    if (!journal)
      throw new Error('Recorded payment journal could not be loaded');
    return journal;
  }

  /** Settle an outgoing refund through the same guarded journal transaction. */
  async recordRefund(options: RecordPaymentOptions): Promise<Journal> {
    if (this.kind !== 'refund')
      throw new Error('recordRefund requires Payment.kind=refund');
    return this.recordPayment(options);
  }

  /** Post and complete only inside recordPayment's claimed transaction. */
  private async postPaymentInTransaction(
    options: RecordPaymentOptions,
  ): Promise<Journal> {
    if (this.status === PaymentStatus.COMPLETED) {
      throw new Error('Payment already recorded');
    }

    if (this.amount <= 0) {
      throw new Error('Payment amount must be positive');
    }

    // A connected direct charge arrives net of the platform's application
    // fee (#3831): the provider withheld it at source, so it is an expense
    // already paid, never a payable to the platform.
    const applicationFee =
      this.kind === 'payment' ? this.applicationFeeCents : 0;
    if (applicationFee > 0 && !options.applicationFeeAccountId)
      throw new Error(
        'Payment carries an application fee; recordPayment requires applicationFeeAccountId',
      );

    const funds = customerFundsState(this.customerFundsJson);
    const explicitDate = options.effectiveOn;
    if (
      explicitDate !== undefined &&
      (typeof explicitDate !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(explicitDate) ||
        !Number.isFinite(Date.parse(explicitDate)) ||
        new Date(explicitDate).toISOString().slice(0, 10) !== explicitDate)
    )
      throw new Error('Settlement effectiveOn must be a calendar date');
    if (funds) {
      if (explicitDate !== undefined && explicitDate !== funds.effectiveOn)
        throw new Error('Settlement date differs from reviewed customer funds');
      assertCustomerFundsWrite(this);
      if (
        options.cashAccountId !== funds.policy.cashAccountId ||
        options.receivablesAccountId !== funds.policy.receivablesAccountId
      )
        throw new Error(
          'Customer funds settlement accounts differ from reviewed policy',
        );
    }
    const creditAccountId =
      funds?.policy.mode === 'deposit-liability'
        ? funds.policy.liabilityAccountId!
        : options.receivablesAccountId;
    const effectiveOn = funds?.effectiveOn ?? explicitDate;
    const effectiveDate = effectiveOn
      ? new Date(`${effectiveOn}T12:00:00Z`)
      : new Date();
    // Dynamic import to avoid hard dependency on smrt-ledgers
    const { AccountCollection, JournalCollection } = await import(
      '@happyvertical/smrt-ledgers'
    );

    // A ledger-scoped chart posts into its own ledger (#5412): the journal
    // takes the cash account's ledger (and the payment's tenant), and a
    // non-empty `ledgerId` must be that ledger. `ledgerId: ''` means "whatever
    // the cash account says"; ledger-less (legacy) cash accounts keep posting
    // to a ledger-less journal.
    const cashAccount = await (
      await AccountCollection.create(this.options)
    ).get({ id: options.cashAccountId }, { cache: false });
    const journalLedgerId = cashAccount?.ledgerId ?? null;
    if (
      journalLedgerId &&
      options.ledgerId &&
      options.ledgerId !== journalLedgerId
    )
      throw new Error(
        'Settlement accounts do not belong to the ledger recordPayment was given',
      );

    // Create the journal collection
    const journalCollection = await JournalCollection.create(this.options);

    // Create a new journal for this payment
    const journal = await journalCollection.create({
      ...(journalLedgerId
        ? { ledgerId: journalLedgerId, tenantId: this.tenantId }
        : {}),
      date: effectiveDate,
      description:
        this.kind === 'refund'
          ? `Customer refund for contract ${this.contractId}`
          : `Payment received for contract ${this.contractId}`,
      sourceModule: 'smrt-commerce',
      sourceRef: this.id,
    });
    await journal.save();

    // Incoming payments debit cash/credit AR; refunds reverse that movement.
    await journal.addEntry({
      accountId: options.cashAccountId,
      currency: this.currency,
      debit: this.kind === 'payment' ? this.amount - applicationFee : 0,
      credit: this.kind === 'refund' ? this.amount : 0,
      memo: `${this.kind === 'refund' ? 'Refund' : 'Payment'} ${this.reference || this.id}`,
    });
    if (applicationFee > 0)
      await journal.addEntry({
        accountId: options.applicationFeeAccountId!,
        currency: this.currency,
        debit: applicationFee,
        credit: 0,
        memo: `Application fee ${this.reference || this.id}`,
      });

    // Credit Accounts Receivable (receivables decrease)
    await journal.addEntry({
      accountId: creditAccountId,
      currency: this.currency,
      debit: this.kind === 'refund' ? this.amount : 0,
      credit: this.kind === 'payment' ? this.amount : 0,
      memo: `${this.kind === 'refund' ? 'Refund' : 'Payment'} ${this.reference || this.id}`,
    });

    // Post the journal (validates balance and finalizes)
    await journal.post();

    // Update payment record. Announce the verified settlement to the save-time
    // guard so the COMPLETED transition is accepted (the guard rejects any
    // other route into COMPLETED). A posted journal always carries an id;
    // fail fast rather than persist an empty-string FK if that invariant breaks.
    if (!journal.id) {
      throw new Error(
        'Payment.recordPayment: journal was posted but has no id',
      );
    }
    this.journalId = journal.id;
    this.status = PaymentStatus.COMPLETED;
    this.paidAt = effectiveDate;
    settlementInProgress.add(this);
    await this.save();

    return journal;
  }

  /**
   * Get the linked journal entry (if recorded)
   */
  async getJournal(): Promise<Journal | null> {
    if (!this.journalId) return null;

    try {
      const { JournalCollection } = await import('@happyvertical/smrt-ledgers');
      const collection = await JournalCollection.create(this.options);
      return await collection.get({ id: this.journalId });
    } catch {
      // smrt-ledgers not available
      return null;
    }
  }

  /**
   * Mark payment as failed
   */
  markFailed(reason?: string): void {
    this.status = PaymentStatus.FAILED;
    if (reason) {
      this.notes = `${this.notes ? `${this.notes}\n` : ''}Failed: ${reason}`;
    }
  }

  /**
   * Cancel the payment
   */
  cancel(): void {
    if (this.status === PaymentStatus.COMPLETED) {
      throw new Error('Cannot cancel a completed payment. Use refund instead.');
    }
    this.status = PaymentStatus.CANCELLED;
  }
}

export default Payment;
