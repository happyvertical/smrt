/** Loads one invoice as plain data for the printable invoice component. */

import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { getTenantId } from '@happyvertical/smrt-tenancy';
import { DocumentTaxCollection } from './collections/DocumentTaxCollection.js';
import { InvoiceCollection } from './collections/InvoiceCollection.js';
import { InvoiceLineItemCollection } from './collections/InvoiceLineItemCollection.js';
import { PaymentAllocationCollection } from './collections/PaymentAllocationCollection.js';
import { PaymentCollection } from './collections/PaymentCollection.js';
import { isFrozen } from './document-money.js';
import type {
  InvoiceDocumentData,
  InvoiceDocumentParty,
  InvoiceDocumentPayment,
  InvoiceDocumentTax,
} from './invoice-document-types.js';
import type { DocumentTax } from './models/DocumentTax.js';
import type { Invoice } from './models/Invoice.js';
import { MoneyValidationError } from './money.js';
import { resolveSellerSnapshot } from './seller-snapshot.js';
import { withTenantMoneyRuntime } from './tenant-money-barrier.js';
import { InvoiceStatus, type TaxRegistrationOptions } from './types/index.js';

export interface LoadInvoiceDocumentInput {
  db: DatabaseInterface;
  tenantId: string;
  invoiceId: string;
  /**
   * Who the invoice is addressed to. Commerce does not freeze the customer's
   * name and address, so the host decides which copy to print.
   */
  billTo: InvoiceDocumentParty;
  /**
   * IANA time zone for dates stored with a time of day. Defaults to UTC. A
   * date stored at midnight UTC is a calendar date and is never shifted.
   */
  timeZone?: string;
}

function refuse(message: string): never {
  throw new MoneyValidationError('INVALID_MONEY_INPUT', message);
}

function calendarDate(
  value: Date | string | null | undefined,
  timeZone: string,
): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  const iso = date.toISOString();
  if (iso.endsWith('T00:00:00.000Z')) return iso.slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: string) =>
    parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function instant(value: Date | string | null | undefined): number {
  return value ? new Date(value).getTime() : 0;
}

function plainPercent(value: string | number | null): string {
  if (value === null) return '';
  const text = String(value);
  return text.includes('.') ? text.replace(/\.?0+$/u, '') : text;
}

/** One row per tax and rate; anything the stored rows omit is one last row. */
function taxRows(
  rows: readonly DocumentTax[],
  registrations: readonly TaxRegistrationOptions[],
  taxMinor: number,
): InvoiceDocumentTax[] {
  const grouped = new Map<string, InvoiceDocumentTax>();
  let remaining = taxMinor;
  for (const row of rows) {
    if (!row.taxComponentId) continue;
    const percent = plainPercent(row.percent);
    const key = `${row.taxComponentId}\u0000${percent}`;
    const entry = grouped.get(key) ?? {
      name: row.taxComponentName ?? '',
      percent,
      registrationNumber:
        registrations.find(
          (registration) => registration.taxComponentId === row.taxComponentId,
        )?.number ?? '',
      amountMinor: 0,
    };
    entry.amountMinor += row.taxMinor;
    remaining -= row.taxMinor;
    grouped.set(key, entry);
  }
  const result = [...grouped.values()];
  if (remaining !== 0)
    result.push({
      name: '',
      percent: '',
      registrationNumber: '',
      amountMinor: remaining,
    });
  return result;
}

/**
 * One row per payment. Money the invoice counts as paid without a payment
 * record, such as an imported deposit, is one last row with no date or method.
 */
async function loadPayments(
  db: DatabaseInterface,
  invoice: Invoice,
  timeZone: string,
): Promise<InvoiceDocumentPayment[]> {
  const allocations = await (
    await PaymentAllocationCollection.create({ db })
  ).findByInvoice(String(invoice.id));
  const payments = await PaymentCollection.create({ db });
  const rows: InvoiceDocumentPayment[] = [];
  for (const allocation of allocations) {
    const payment = await payments.get(
      { id: allocation.paymentId },
      { cache: false },
    );
    rows.push({
      date: calendarDate(payment?.paidAt, timeZone),
      method: payment?.method ?? '',
      amountMinor: allocation.amount,
    });
  }
  rows.sort((left, right) => left.date.localeCompare(right.date));
  const unlisted = rows.reduce(
    (remaining, row) => remaining - row.amountMinor,
    invoice.amountPaid,
  );
  if (unlisted !== 0)
    rows.push({ date: '', method: '', amountMinor: unlisted });
  return rows;
}

/**
 * Load one of the active tenant's invoices for printing. An issued invoice
 * prints only what was frozen when it was issued: one issued before seller
 * details were stamped returns `seller: null`, never today's settings. A draft
 * previews the current settings.
 */
export async function loadInvoiceDocument(
  input: LoadInvoiceDocumentInput,
): Promise<InvoiceDocumentData> {
  if (!input.tenantId || getTenantId() !== input.tenantId)
    refuse('Invoice document requires its active principal tenant');
  const timeZone = input.timeZone ?? 'UTC';
  return withTenantMoneyRuntime(
    input.db,
    input.tenantId,
    async ({ db, settings }) => {
      const invoices = await InvoiceCollection.create({ db });
      const invoice = await invoices.get(
        { id: input.invoiceId },
        { cache: false },
      );
      if (!invoice || invoice.tenantId !== input.tenantId)
        refuse('Invoice document was not found');
      if (invoice.moneyAuthority === 'historical')
        refuse(
          'An imported invoice cannot be reprinted; use its original document',
        );
      const issued = isFrozen(invoice);
      const registrations = issued
        ? invoice.sellerTaxRegistrations
        : settings.taxRegistrations;
      const credited = invoice.creditedInvoiceId
        ? await invoices.get(
            { id: invoice.creditedInvoiceId },
            { cache: false },
          )
        : null;
      const lines = await (
        await InvoiceLineItemCollection.create({ db })
      ).findByInvoice(input.invoiceId);
      lines.sort(
        (left, right) =>
          left.sortOrder - right.sortOrder ||
          instant(left.created_at) - instant(right.created_at),
      );
      const taxes = await (
        await DocumentTaxCollection.create({ db })
      ).findByDocument(input.tenantId, invoice.kind, input.invoiceId);
      const payable = invoice.getPayableFacts();
      const cancelled = invoice.status === InvoiceStatus.CANCELLED;
      const isInvoice = invoice.kind === 'invoice';
      return {
        kind: invoice.kind,
        state: cancelled ? 'cancelled' : issued ? 'issued' : 'draft',
        number: invoice.invoiceNumber,
        reference: invoice.reference,
        creditedInvoiceNumber: credited?.invoiceNumber ?? '',
        issueDate: calendarDate(invoice.issueDate, timeZone),
        dueDate: calendarDate(invoice.dueDate, timeZone),
        seller: issued
          ? invoice.getSellerSnapshot()
          : resolveSellerSnapshot(settings, invoice.paymentInstructions),
        taxRegistrations: registrations.map(({ label, number }) => ({
          label,
          number,
        })),
        billTo: {
          ...input.billTo,
          ...(invoice.partyTaxId ? { taxNumber: invoice.partyTaxId } : {}),
        },
        currency: invoice.currency,
        pricesIncludeTax: invoice.lineAmountType === 'inclusive',
        lines: lines.map((line) => ({
          description: line.description,
          quantity: Number(line.quantity),
          unitPriceMinor: line.unitPrice,
          discountMinor: line.discount,
          amountMinor: line.amount,
        })),
        subtotalMinor: invoice.subtotal,
        taxes: taxRows(taxes, registrations, invoice.taxAmount),
        taxMinor: invoice.taxAmount,
        totalMinor: invoice.totalAmount,
        payments: isInvoice ? await loadPayments(db, invoice, timeZone) : [],
        paidMinor: isInvoice ? invoice.amountPaid : 0,
        creditedMinor: isInvoice ? invoice.creditedAmount : 0,
        holdbackMinor: isInvoice ? payable.retainedRemainingMinor : 0,
        balanceDueMinor:
          isInvoice && !cancelled ? payable.currentlyDueMinor : 0,
        terms: invoice.terms,
        message: invoice.customerNotes,
      };
    },
  );
}
