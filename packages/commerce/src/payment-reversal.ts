/**
 * Reverse a payment that was recorded by hand (#6512).
 *
 * Nothing is deleted or edited: the payment, its allocations and its journal
 * stay as they were, the payment and allocations are marked reversed, and a
 * separate dated journal cancels the original entries. No money is moved. See
 * `agents/payment-reversal.md`.
 */

import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { getTenantId } from '@happyvertical/smrt-tenancy';
import { allocationStorageExists } from './allocation-integrity.js';
import { AccountingPaymentSyncCollection } from './collections/AccountingSyncRecordCollections.js';
import { InvoiceCollection } from './collections/InvoiceCollection.js';
import { PaymentAllocationCollection } from './collections/PaymentAllocationCollection.js';
import { PaymentCollection } from './collections/PaymentCollection.js';
import { PaymentIntentCollection } from './collections/PaymentIntentCollection.js';
import { PayoutCollection } from './collections/PayoutCollection.js';
import { BillingPaymentAttemptCollection } from './models/billing.js';
import type { Payment } from './models/Payment.js';
import type { PaymentAllocation } from './models/PaymentAllocation.js';
import {
  isProcessorMethod,
  withPaymentReversalWrite,
} from './payment-reversal-internal.js';
import { withTenantMoneyRuntime } from './tenant-money-barrier.js';
import { InvoiceStatus, PaymentStatus, PayoutStatus } from './types/index.js';

/** Why {@link reverseRecordedPayment} refused. */
export type PaymentReversalRefusalCode =
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'NOT_RECORDED'
  | 'IS_REFUND'
  | 'PROVIDER_COLLECTED'
  | 'MANAGED_FUNDS'
  | 'ALREADY_SYNCED'
  | 'ALREADY_REVERSED'
  | 'HAS_REFUND_OR_CREDIT'
  | 'HAS_PAYOUT'
  | 'JOURNAL_UNAVAILABLE'
  | 'ACCOUNT_INACTIVE'
  | 'DATE_BEFORE_PAYMENT';

/** A refused reversal. `message` is plain wording a person can be shown. */
export class PaymentReversalRefusedError extends Error {
  override readonly name = 'PaymentReversalRefusedError';
  /** Marks the message as safe for public transports. */
  readonly publicMessage: string;

  constructor(
    readonly code: PaymentReversalRefusalCode,
    message: string,
  ) {
    super(message);
    this.publicMessage = message;
  }
}

/** Input of {@link reverseRecordedPayment}. */
export interface ReverseRecordedPaymentInput {
  db: DatabaseInterface;
  /** Must be the active tenant. */
  tenantId: string;
  paymentId: string;
  /** Who is reversing it. The host has already checked they may. */
  actorId: string;
  /** Why, in the person's own words. Required. */
  reason: string;
  /**
   * Caller-made id for this reversal, kept across retries. Repeating it returns
   * the first result; any other id is refused as already reversed.
   */
  requestId: string;
  /** `YYYY-MM-DD` date of the reversing journal. Default: now. */
  effectiveOn?: string;
}

/** An invoice the reversed payment had been applied to, as it stands now. */
export interface ReversedPaymentInvoice {
  invoiceId: string;
  status: InvoiceStatus;
  amountPaidMinor: number;
  /** Total less payments and credits, holdback included. */
  balanceMinor: number;
}

/** Result of {@link reverseRecordedPayment}. */
export interface ReversedPayment {
  paymentId: string;
  reversedAt: Date;
  reversedBy: string;
  reason: string;
  requestId: string;
  /** The reversing journal, not the original one. */
  reversalJournalId: string;
  invoices: ReversedPaymentInvoice[];
  /** True when this request had already reversed the payment. */
  replayed: boolean;
}

function refuse(code: PaymentReversalRefusalCode, message: string): never {
  throw new PaymentReversalRefusedError(code, message);
}

function required(value: unknown, message: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) refuse('INVALID_INPUT', message);
  return text;
}

const HALF_DAY = 12 * 60 * 60 * 1000;

/**
 * Noon UTC of the chosen day, as settlement dates are stored. A payment taken
 * "now" keeps its exact time, which can already be the next UTC day, so a
 * reversal chosen for that same local day takes the payment's own time.
 */
function reversalDate(effectiveOn: string | undefined, recorded: Date): Date {
  if (effectiveOn === undefined)
    return new Date(Math.max(Date.now(), recorded.getTime()));
  const noon = new Date(`${effectiveOn}T12:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(effectiveOn) ||
    !Number.isFinite(noon.getTime()) ||
    noon.toISOString().slice(0, 10) !== effectiveOn
  )
    refuse('INVALID_INPUT', 'Choose a real calendar date for the reversal.');
  if (recorded.getTime() >= noon.getTime() + 2 * HALF_DAY)
    refuse(
      'DATE_BEFORE_PAYMENT',
      'The reversal cannot be dated before the payment.',
    );
  return new Date(Math.max(noon.getTime(), recorded.getTime()));
}

/**
 * A provider names itself on every payment it collects. A transaction id or
 * backend reference alone is not proof: hosts also keep a typed cheque or
 * transfer reference there, so it counts only for methods a processor must
 * have handled.
 */
function assertRecordedByHand(payment: Payment): void {
  if (payment.kind !== 'payment')
    refuse(
      'IS_REFUND',
      'This is a refund paid to a customer, not a payment received.',
    );
  if (payment.status === PaymentStatus.REFUNDED)
    refuse(
      'HAS_REFUND_OR_CREDIT',
      'This payment has been refunded, so it cannot be reversed.',
    );
  if (payment.status !== PaymentStatus.COMPLETED)
    refuse(
      'NOT_RECORDED',
      'This payment was never recorded as received, so there is nothing to reverse.',
    );
  if (payment.customerFundsJson)
    refuse(
      'MANAGED_FUNDS',
      'This is a customer advance. Reverse where it was applied, or refund it, instead.',
    );
  if (
    payment.syncedAt ||
    payment.externalProvider === 'quickbooks' ||
    payment.ordinaryAccountingBindingJson ||
    payment.retentionAccountingBindingJson
  )
    refuseSynced();
  if (
    payment.backendId ||
    payment.externalProvider ||
    payment.externalId ||
    payment.connectedAccountId ||
    payment.connectedRefundState ||
    payment.nativeCurrency ||
    (isProcessorMethod(payment.method) &&
      (payment.transactionId || payment.backendTxRef))
  )
    refuseProviderCollected();
}

function refuseProviderCollected(): never {
  refuse(
    'PROVIDER_COLLECTED',
    'A payment provider collected this money. Refund it through the provider instead.',
  );
}

function refuseSynced(): never {
  refuse(
    'ALREADY_SYNCED',
    'This payment was sent to your accounting software, so it cannot be reversed here.',
  );
}

/** Refuse a payment another record still depends on. */
async function assertUnused(
  db: DatabaseInterface,
  tenantId: string,
  payment: Payment,
  allocations: readonly PaymentAllocation[],
  payments: PaymentCollection,
  live: PaymentAllocationCollection,
): Promise<void> {
  const paymentId = String(payment.id);

  const syncs = await AccountingPaymentSyncCollection.create({ db });
  if (await allocationStorageExists(db, syncs.tableName)) {
    // Only a push the provider is known to have refused leaves nothing there.
    // One released as absent may still land late, so it keeps its pin.
    for (const row of await syncs.list({ where: { tenantId, paymentId } }))
      if (
        row.status !== 'rejected' ||
        row.pinnedRequestId ||
        row.lastError === 'ABSENT_AT_PROVIDER'
      )
        refuseSynced();
  }

  const intents = await PaymentIntentCollection.create({ db });
  if (
    (await allocationStorageExists(db, intents.tableName)) &&
    (await intents.list({ where: { paymentId }, limit: 1 })).length
  )
    refuseProviderCollected();
  const attempts = await BillingPaymentAttemptCollection.create({ db });
  if (
    (await allocationStorageExists(db, attempts.tableName)) &&
    (await attempts.list({ where: { paymentId }, limit: 1 })).length
  )
    refuseProviderCollected();

  const payouts = await PayoutCollection.create({ db });
  if (
    (await allocationStorageExists(db, payouts.tableName)) &&
    (await payouts.list({ where: { paymentId } })).some(
      (payout) => payout.status !== PayoutStatus.FAILED,
    )
  )
    refuse(
      'HAS_PAYOUT',
      'A supplier has been paid out of this payment, so it cannot be reversed.',
    );

  const refunds = await payments.list({
    where: { refundOfPaymentId: paymentId },
  });
  if (
    refunds.some(
      (refund) =>
        refund.status !== PaymentStatus.FAILED &&
        refund.status !== PaymentStatus.CANCELLED,
    )
  )
    refuse(
      'HAS_REFUND_OR_CREDIT',
      'This payment has a refund against it, so it cannot be reversed.',
    );
  const invoices = await InvoiceCollection.create({ db });
  for (const { invoiceId } of allocations)
    for (const credit of await invoices.list({
      where: { creditedInvoiceId: invoiceId },
    }))
      if (
        (credit.status !== InvoiceStatus.DRAFT &&
          credit.status !== InvoiceStatus.CANCELLED) ||
        (await live.findByInvoice(String(credit.id))).length
      )
        refuse(
          'HAS_REFUND_OR_CREDIT',
          'An invoice this payment was applied to has a credit note or refund, so the payment cannot be reversed.',
        );
}

/** Post the original entries with debit and credit swapped, as a new journal. */
async function postReversingJournal(
  db: DatabaseInterface,
  payment: Payment,
  input: { reason: string; requestId: string; effectiveOn?: string },
): Promise<string> {
  const { AccountCollection, JournalCollection } = await import(
    '@happyvertical/smrt-ledgers'
  );
  const journals = await JournalCollection.create({ db });
  const original = payment.journalId
    ? await journals.get({ id: payment.journalId }, { cache: false })
    : null;
  const entries =
    original?.status === 'posted' ? await original.getEntries() : [];
  if (!original || entries.length === 0)
    refuse(
      'JOURNAL_UNAVAILABLE',
      'The accounting entry for this payment is missing or was voided, so it cannot be reversed.',
    );
  // Ledger-scoped journals refuse inactive accounts; say so in plain words.
  const accounts = await AccountCollection.create({ db });
  for (const { accountId } of original.ledgerId ? entries : [])
    if (!(await accounts.get({ id: accountId }, { cache: false }))?.active)
      refuse(
        'ACCOUNT_INACTIVE',
        'An account this payment was posted to has been turned off. Turn it back on, then reverse the payment.',
      );
  const journal = await journals.create({
    ...(original.ledgerId ? { ledgerId: original.ledgerId } : {}),
    tenantId: original.tenantId,
    date: reversalDate(input.effectiveOn, new Date(original.date)),
    description: `Reversal of payment ${payment.reference || payment.id}`,
    sourceModule: 'smrt-commerce',
    sourceRef: `${payment.id}:reversal`,
    metadata: {
      paymentId: payment.id,
      reversesJournalId: original.id,
      requestId: input.requestId,
      reason: input.reason,
    },
  });
  await journal.save();
  for (const entry of entries)
    await journal.addEntry({
      accountId: entry.accountId,
      counterpartyKind: entry.counterpartyKind,
      counterpartyId: entry.counterpartyId,
      settlesSourceRef: entry.settlesSourceRef ?? original.sourceRef,
      currency: entry.currency,
      exchangeRate: entry.exchangeRate,
      debit: entry.credit,
      credit: entry.debit,
      memo: `Reversal: ${entry.memo}`,
    });
  await journal.post();
  return String(journal.id);
}

async function result(
  db: DatabaseInterface,
  payment: Payment,
  replayed: boolean,
): Promise<ReversedPayment> {
  const rows = await (
    await PaymentAllocationCollection.create({ db })
  ).findReversedByPayment(String(payment.id));
  const invoices = await InvoiceCollection.create({ db });
  const settled: ReversedPaymentInvoice[] = [];
  for (const id of new Set(rows.map((row) => row.invoiceId).sort())) {
    const invoice = await invoices.get({ id }, { cache: false });
    if (invoice)
      settled.push({
        invoiceId: id,
        status: invoice.status,
        amountPaidMinor: invoice.amountPaid,
        balanceMinor: invoice.getBalance(),
      });
  }
  return {
    paymentId: String(payment.id),
    reversedAt: new Date(payment.reversedAt as Date),
    reversedBy: payment.reversedBy,
    reason: payment.reversalReason,
    requestId: payment.reversalRequestId,
    reversalJournalId: String(payment.reversalJournalId),
    invoices: settled,
    replayed,
  };
}

/**
 * Reverse a payment someone recorded by hand, for example against the wrong
 * invoice or for money that never arrived.
 *
 * Every invoice it settled is recomputed in the same transaction and returns to
 * unpaid, part-paid or overdue. Totals and tax do not change. A cancelled or
 * written-off invoice keeps that status. Throws
 * {@link PaymentReversalRefusedError} when it cannot be reversed.
 */
export async function reverseRecordedPayment(
  input: ReverseRecordedPaymentInput,
): Promise<ReversedPayment> {
  if (!input.tenantId || getTenantId() !== input.tenantId)
    refuse('INVALID_INPUT', 'Payment reversal requires its active tenant.');
  const paymentId = required(input.paymentId, 'Choose a payment to reverse.');
  const actorId = required(input.actorId, 'A reversal records who made it.');
  const reason = required(
    input.reason,
    'Say why this payment is being reversed.',
  );
  const requestId = required(
    input.requestId,
    'A reversal needs a request id, kept across retries.',
  );
  return withTenantMoneyRuntime(input.db, input.tenantId, async ({ db }) => {
    const payments = await PaymentCollection.create({ db });
    const payment = await payments.get({ id: paymentId }, { cache: false });
    if (!payment || payment.tenantId !== input.tenantId)
      refuse('NOT_FOUND', 'This payment was not found.');
    if (payment.status === PaymentStatus.REVERSED) {
      if (
        payment.reversalRequestId === requestId &&
        payment.reversedBy === actorId &&
        payment.reversalReason === reason
      )
        return result(db, payment, true);
      refuse('ALREADY_REVERSED', 'This payment has already been reversed.');
    }
    assertRecordedByHand(payment);
    // Allocation writers claim this revision too, so none can add or remove a
    // row between the read below and the commit.
    if (!payment.updated_at)
      throw new Error('Payment revision is missing; reload before reversing');
    await payment.claimRevision(payment.updated_at);

    const live = await PaymentAllocationCollection.create({ db });
    const allocations = await live.findByPayment(paymentId);
    await assertUnused(
      db,
      input.tenantId,
      payment,
      allocations,
      payments,
      live,
    );

    const reversalJournalId = await postReversingJournal(db, payment, {
      reason,
      requestId,
      effectiveOn: input.effectiveOn,
    });
    const reversedAt = new Date();
    for (const allocation of allocations) {
      allocation.reversedAt = reversedAt;
      await withPaymentReversalWrite(allocation, () => allocation.save());
    }
    payment.status = PaymentStatus.REVERSED;
    payment.reversedAt = reversedAt;
    payment.reversedBy = actorId;
    payment.reversalReason = reason;
    payment.reversalRequestId = requestId;
    payment.reversalJournalId = reversalJournalId;
    await withPaymentReversalWrite(payment, () => payment.save());

    const invoices = await InvoiceCollection.create({ db });
    for (const id of new Set(allocations.map((row) => row.invoiceId).sort())) {
      const invoice = await invoices.get({ id }, { cache: false });
      if (!invoice) throw new Error('Allocation invoice does not exist');
      invoice.updatePaymentStatus(await live.getTotalAllocatedToInvoice(id));
      if (
        (invoice.status === InvoiceStatus.SENT ||
          invoice.status === InvoiceStatus.VIEWED) &&
        invoice.isOverdue()
      )
        invoice.status = InvoiceStatus.OVERDUE;
      await invoice.save();
    }
    return result(db, payment, false);
  });
}
