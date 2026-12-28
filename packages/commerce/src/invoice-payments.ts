/**
 * What a person does to an invoice they typed in (#6497): say it was sent, and
 * record a full or part payment against it.
 *
 * The tenant comes from the caller's session, never from the request. Both
 * open their own money transactions: call them outside a model transaction, as
 * {@link ensureTenantSettlementAccounts}.
 */

import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { InvoiceCollection } from './collections/InvoiceCollection.js';
import { PaymentAllocationCollection } from './collections/PaymentAllocationCollection.js';
import { PaymentCollection } from './collections/PaymentCollection.js';
import { postInvoiceRevenueToSettlementChart } from './invoice-revenue-sweep.js';
import type { Invoice } from './models/Invoice.js';
import { MoneyValidationError } from './money.js';
import { ensureTenantSettlementAccounts } from './settlement-accounts.js';
import { deterministicSeedId } from './tax/identity.js';
import {
  withDocumentTenant,
  withTenantMoneyRuntime,
} from './tenant-money-barrier.js';
import { InvoiceStatus, PaymentMethod, PaymentStatus } from './types/index.js';

/** What was paid and is owed on an invoice, in minor units of its currency. */
export interface InvoiceBalance {
  readonly invoiceId: string;
  readonly status: InvoiceStatus;
  readonly currency: string;
  readonly totalMinor: number;
  readonly paidMinor: number;
  /** What a payment can still cover now, without money kept back. */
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
    owedMinor: invoice.getAmountDue(),
  };
}

function assertCanPay(invoice: Invoice, amountMinor: number): void {
  if (invoice.status === InvoiceStatus.DRAFT)
    throw conflict('Mark this invoice as sent before you record a payment.');
  if (
    invoice.status === InvoiceStatus.CANCELLED ||
    invoice.status === InvoiceStatus.WRITTEN_OFF
  )
    throw conflict('This invoice is closed, so it cannot take a payment.');
  const owed = invoice.getAmountDue();
  if (owed <= 0) throw conflict('Nothing is owed on this invoice.');
  if (amountMinor > owed)
    throw refuse('This is more than is still owed on the invoice.');
}

/** Record that a draft invoice went to the customer. It sends nothing. */
export async function recordInvoiceSent(
  db: DatabaseInterface,
  tenantId: string,
  invoiceId: string,
): Promise<InvoiceBalance> {
  return withDocumentTenant(tenantId, async () => {
    await withTenantMoneyRuntime(db, tenantId, async ({ db: tx }) => {
      const invoice = await loadInvoice(tx, tenantId, invoiceId);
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
    });
    await postInvoiceRevenueToSettlementChart(db, tenantId, invoiceId);
    return balanceOf(await loadInvoice(db, tenantId, invoiceId));
  });
}

/**
 * Record money received for one sent invoice, in full or in part.
 *
 * Creates the payment, settles it in the tenant's books and applies it to the
 * invoice, all or none. The payment's id follows from the invoice and
 * `operationId`, so a repeat returns the same result; the same id with another
 * amount, method or reference is refused.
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
  if (input.reference != null && typeof input.reference !== 'string')
    throw refuse('Enter the reference as text.');
  const method = input.method ?? PaymentMethod.BANK_TRANSFER;
  if (!Object.values(PaymentMethod).includes(method))
    throw refuse('Choose how it was paid.');
  const reference = input.reference?.trim() ?? '';

  return withDocumentTenant(tenantId, async () => {
    const paymentId = await deterministicSeedId(
      'commerce-invoice-payment',
      tenantId,
      invoiceId,
      operationId,
    );
    const existing = async (on: DatabaseInterface, invoice: Invoice) => {
      const payment = await (await PaymentCollection.create({ db: on })).get(
        { id: paymentId },
        { cache: false },
      );
      if (
        payment != null &&
        (payment.amount !== amountMinor ||
          payment.currency !== invoice.currency ||
          payment.method !== method ||
          (payment.reference ?? '') !== reference)
      )
        throw conflict(
          'This payment was already recorded with other details. Reload the page to see it.',
        );
      // It counts for nothing now, so a repeat must not say it was recorded.
      if (payment?.status === PaymentStatus.REVERSED)
        throw conflict(
          'This payment was recorded and then reversed. Reload the page to record another.',
        );
      return payment;
    };
    const first = await loadInvoice(db, tenantId, invoiceId);
    if (!(await existing(db, first))) {
      assertCanPay(first, amountMinor);
      // Both open their own transaction, and both are safe to repeat.
      await postInvoiceRevenueToSettlementChart(db, tenantId, invoiceId);
      const accounts = await ensureTenantSettlementAccounts(db, tenantId, {
        currency: first.currency,
      });
      // One locked transaction checks what is owed, takes the money and applies
      // it: two people paying at once can never leave money in the books that
      // belongs to no invoice.
      await withTenantMoneyRuntime(db, tenantId, async ({ db: tx }) => {
        const invoice = await loadInvoice(tx, tenantId, invoiceId);
        if (await existing(tx, invoice)) return;
        assertCanPay(invoice, amountMinor);
        const payment = await (
          await PaymentCollection.create({ db: tx })
        ).create({
          id: paymentId,
          tenantId,
          customerId: invoice.customerId,
          // A sale cannot be undone while money for it is still held.
          contractId: invoice.contractId || null,
          amount: amountMinor,
          currency: invoice.currency,
          method,
          reference,
          _insertOnly: true,
        });
        await payment.recordPayment(accounts);
        await (
          await PaymentAllocationCollection.create({ db: tx })
        ).allocatePayment({
          paymentId,
          allocations: [
            {
              id: await deterministicSeedId(
                'commerce-invoice-payment-allocation',
                paymentId,
              ),
              invoiceId,
              amount: amountMinor,
            },
          ],
          allocatedBy: input.recordedBy,
        });
      });
    }
    return {
      ...balanceOf(await loadInvoice(db, tenantId, invoiceId)),
      paymentId,
    };
  });
}
