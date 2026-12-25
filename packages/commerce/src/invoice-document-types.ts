/** Plain data for a printed invoice or credit note. Contains no record ids. */

import type { SellerSnapshot } from './seller-snapshot.js';

/** Who the invoice is addressed to, supplied by the host. */
export interface InvoiceDocumentParty {
  name: string;
  /** Printed address; line breaks are kept. */
  address?: string;
  email?: string;
  phone?: string;
  /** The customer's own tax number. */
  taxNumber?: string;
}

/** One printed line. Amounts are integer minor units and may be negative. */
export interface InvoiceDocumentLine {
  description: string;
  quantity: number;
  unitPriceMinor: number;
  /** Discount already taken off `amountMinor`. */
  discountMinor: number;
  amountMinor: number;
}

/** One printed tax row. The rows add up to `taxMinor`. */
export interface InvoiceDocumentTax {
  /** Blank for tax without a stored name, such as provider-calculated tax. */
  name: string;
  /** Percent as plain text, for example `5` or `9.975`; blank when unknown. */
  percent: string;
  /** The seller's registration number for this tax; blank when none. */
  registrationNumber: string;
  amountMinor: number;
}

/** A tax registration number printed with the seller. */
export interface InvoiceDocumentRegistration {
  label: string;
  number: string;
}

/** One payment applied to the invoice. */
export interface InvoiceDocumentPayment {
  /** Calendar date `YYYY-MM-DD`; blank when unknown. */
  date: string;
  /** A stored `PaymentMethod` value. */
  method: string;
  amountMinor: number;
}

/** Everything a printed invoice shows. Money is integer minor units. */
export interface InvoiceDocumentData {
  kind: 'invoice' | 'credit_note';
  /** `draft` was never issued; its seller details are only a preview. */
  state: 'draft' | 'issued' | 'cancelled';
  number: string;
  /** Customer reference, such as a purchase order number. */
  reference: string;
  /** On a credit note, the number of the invoice it credits. */
  creditedInvoiceNumber: string;
  /** Calendar dates `YYYY-MM-DD`; blank when not set. */
  issueDate: string;
  dueDate: string;
  /** Null when the invoice was issued before seller details were stamped. */
  seller: SellerSnapshot | null;
  taxRegistrations: InvoiceDocumentRegistration[];
  billTo: InvoiceDocumentParty;
  currency: string;
  pricesIncludeTax: boolean;
  lines: InvoiceDocumentLine[];
  subtotalMinor: number;
  taxes: InvoiceDocumentTax[];
  taxMinor: number;
  totalMinor: number;
  payments: InvoiceDocumentPayment[];
  paidMinor: number;
  creditedMinor: number;
  /** Part of the total agreed to be paid later. */
  holdbackMinor: number;
  balanceDueMinor: number;
  terms: string;
  message: string;
}
