/**
 * What a person does to an invoice they typed in (#6497): say it was sent, and
 * record a full or part payment against it.
 *
 * The tenant comes from the caller's session, never from the request. Both
 * open their own money transactions: call them outside a model transaction, as
 * {@link ensureTenantSettlementAccounts}.
 */

import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { InvoiceCollection } from './collections/InvoiceCollection.js';
import { PaymentAllocationCollection } from './collections/PaymentAllocationCollection.js';
import { PaymentCollection } from './collections/PaymentCollection.js';
import { postInvoiceRevenueToSettlementChart } from './invoice-revenue-sweep.js';
import type { Invoice } from './models/Invoice.js';
import { MoneyValidationError } from './money.js';
import { ensureTenantSettlementAccounts } from './settlement-accounts.js';
import { deterministicSeedId } from './tax/identity.js';
import { InvoiceStatus, PaymentMethod, PaymentStatus } from './types/index.js';

/** What is still owed on an invoice, in minor units of its currency. */
export interface InvoiceBalance {
  readonly invoiceId: string;
  readonly status: InvoiceStatus;
  readonly currency: string;
  readonly totalMinor: number;
  readonly paidMinor: number;
  readonly owedMinor: number;
}

export interface RecordInvoicePaymentInput {
  readonly invoiceId: string;
  /** Stable id of this request: a repeat never takes the money twice. */
  readonly operationId: string;
  /** Minor units of the invoice's own currency. */
  readonly amountMinor: number;
  readonly method?: PaymentMethod;
  readonly reference?: string;
  /** Who recorded it. */
  readonly recordedBy?: string;
}

const refuse = (message: string) =>
  new MoneyValidationError('INVALID_MONEY_INPUT', message);
const conflict = (message: string) =>
  new MoneyValidationError('ILLEGAL_STATUS_CHANGE', message);

async function loadInvoice(
  db: DatabaseInterface,
  tenantId: string,
  id: string,
): Promise<Invoice> {
  const invoice = id
    ? await (await InvoiceCollection.create({ db })).get(
        { id, tenantId },
        { cache: false },
      )
    : null;
  if (!invoice || invoice.kind !== 'invoice')
    throw refuse('This invoice does not exist.');
  return invoice;
}

function balanceOf(invoice: Invoice): InvoiceBalance {
  return {
    invoiceId: String(invoice.id),
    status: invoice.status,
    currency: invoice.currency,
    totalMinor: invoice.totalAmount,
    paidMinor: invoice.amountPaid,
    owedMinor: invoice.getBalance(),
  };
}

/** Record that a draft invoice went to the customer. It sends nothing. */
export async function recordInvoiceSent(
  db: DatabaseInterface,
  tenantId: string,
  invoiceId: string,
): Promise<InvoiceBalance> {
  return withTenant({ tenantId }, async () => {
    const invoice = await loadInvoice(db, tenantId, invoiceId);
    if (invoice.status === InvoiceStatus.DRAFT) {
      if (invoice.totalAmount <= 0)
        throw refuse('Add at least one line before you send this invoice.');
      invoice.markSent();
      await invoice.save();
    } else if (
      invoice.status === InvoiceStatus.CANCELLED ||
      invoice.status === InvoiceStatus.WRITTEN_OFF
    )
      throw conflict('This invoice is closed, so it cannot be sent.');
    await postInvoiceRevenueToSettlementChart(db, tenantId, invoiceId);
    return balanceOf(await loadInvoice(db, tenantId, invoiceId));
  });
}

/**
 * Record money received for one sent invoice, in full or in part.
 *
 * Creates the payment, settles it in the tenant's books and applies it to the
 * invoice. Ids follow from `operationId`, so a repeat finishes an interrupted
 * request or returns the same result; the same id with other values is refused.
 */
export async function recordInvoicePayment(
  db: DatabaseInterface,
  tenantId: string,
  input: RecordInvoicePaymentInput,
): Promise<InvoiceBalance & { readonly paymentId: string }> {
  const { invoiceId, operationId, amountMinor } = input;
  if (typeof operationId !== 'string' || !operationId.trim())
    throw refuse('This payment has no request id.');
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0)
    throw refuse('Enter an amount more than zero.');
  const method = input.method ?? PaymentMethod.BANK_TRANSFER;
  if (!Object.values(PaymentMethod).includes(method))
    throw refuse('Choose how it was paid.');

  return withTenant({ tenantId }, async () => {
    const invoice = await loadInvoice(db, tenantId, invoiceId);
    const seed = (part: string) =>
      deterministicSeedId(
        'commerce-invoice-payment',
        tenantId,
        operationId,
        part,
      );
    const paymentId = await seed('payment');
    const allocationId = await seed('allocation');
    const payments = await PaymentCollection.create({ db });
    const allocations = await PaymentAllocationCollection.create({ db });
    let payment = await payments.get({ id: paymentId }, { cache: false });
    const applied = await allocations.get(
      { id: allocationId },
      { cache: false },
    );
    if (
      payment &&
      (payment.amount !== amountMinor ||
        payment.currency !== invoice.currency ||
        (payment.customerId || null) !== (invoice.customerId || null) ||
        (applied && applied.invoiceId !== String(invoice.id)))
    )
      throw conflict('This payment was already recorded with other details.');

    if (!applied) {
      if (invoice.status === InvoiceStatus.DRAFT)
        throw conflict(
          'Mark this invoice as sent before you record a payment.',
        );
      if (
        invoice.status === InvoiceStatus.CANCELLED ||
        invoice.status === InvoiceStatus.WRITTEN_OFF
      )
        throw conflict('This invoice is closed, so it cannot take a payment.');
      const owed =
        invoice.getPayableFacts().allocationCapMinor - invoice.amountPaid;
      if (owed <= 0) throw conflict('Nothing is owed on this invoice.');
      if (amountMinor > owed)
        throw refuse('This is more than is still owed on the invoice.');
      await postInvoiceRevenueToSettlementChart(db, tenantId, invoiceId);
      const accounts = await ensureTenantSettlementAccounts(db, tenantId, {
        currency: invoice.currency,
      });
      payment ??= await payments.create({
        id: paymentId,
        tenantId,
        customerId: invoice.customerId,
        amount: amountMinor,
        currency: invoice.currency,
        method,
        reference: input.reference?.trim() ?? '',
        _insertOnly: true,
      });
      if (payment.status !== PaymentStatus.COMPLETED)
        await payment.recordPayment(accounts);
      await allocations.allocatePayment({
        paymentId,
        allocations: [
          {
            id: allocationId,
            invoiceId: String(invoice.id),
            amount: amountMinor,
          },
        ],
        allocatedBy: input.recordedBy,
      });
    }
    return {
      ...balanceOf(await loadInvoice(db, tenantId, invoiceId)),
      paymentId,
    };
  });
}
