/** Seller details stored in tenant settings and frozen on issued invoices. */

import { MoneyValidationError } from './money.js';
import { SELLER_DETAIL_LIMITS } from './seller-identity-form.js';

/** Seller contact and payment details, exactly as printed on an invoice. */
export interface SellerSnapshot {
  legalName: string;
  /** Printed address; line breaks are kept. */
  address: string;
  email: string;
  phone: string;
  /** How to pay, for example an e-Transfer address. Line breaks are kept. */
  paymentInstructions: string;
}

/** The settings columns a snapshot is taken from. */
export interface SellerSettingsFields {
  sellerLegalName: string;
  sellerAddress: string;
  sellerEmail: string;
  sellerPhone: string;
  sellerPaymentInstructions: string;
}

const DETAIL_LABELS: Record<keyof SellerSnapshot, string> = {
  legalName: 'Legal name',
  address: 'Address',
  email: 'Email',
  phone: 'Phone',
  paymentInstructions: 'Payment instructions',
};

/**
 * Trim one seller detail and use plain line feeds. A row that existed before
 * the column was added may hydrate it as null, which means blank.
 */
export function normalizeSellerDetail(
  detail: keyof SellerSnapshot,
  value: unknown,
): string {
  if (value === null || value === undefined) return '';
  const label = DETAIL_LABELS[detail];
  if (typeof value !== 'string')
    throw new MoneyValidationError(
      'INVALID_MONEY_INPUT',
      `${label} must be text`,
    );
  const text = value.replace(/\r\n?/gu, '\n').trim();
  if (text.length > SELLER_DETAIL_LIMITS[detail])
    throw new MoneyValidationError(
      'INVALID_MONEY_INPUT',
      `${label} must be at most ${SELLER_DETAIL_LIMITS[detail]} characters`,
    );
  if (detail === 'email' && text && !/^[^\s@]+@[^\s@]+$/u.test(text))
    throw new MoneyValidationError(
      'INVALID_MONEY_INPUT',
      `${label} must be an email address`,
    );
  return text;
}

/**
 * Seller details for one invoice: the tenant's settings, with the invoice's
 * own payment instructions in place of the default when it has any.
 */
export function resolveSellerSnapshot(
  settings: SellerSettingsFields,
  invoicePaymentInstructions: unknown,
): SellerSnapshot {
  return {
    legalName: settings.sellerLegalName ?? '',
    address: settings.sellerAddress ?? '',
    email: settings.sellerEmail ?? '',
    phone: settings.sellerPhone ?? '',
    paymentInstructions:
      normalizeSellerDetail(
        'paymentInstructions',
        invoicePaymentInstructions,
      ) ||
      (settings.sellerPaymentInstructions ?? ''),
  };
}

/** Serialize the snapshot stamped when an invoice is issued. */
export function serializeSellerSnapshot(snapshot: SellerSnapshot): string {
  return JSON.stringify({ version: 1, ...snapshot });
}

/**
 * Read a stamped snapshot. Null means the invoice carries none: it is a draft,
 * or it was issued before seller details were stamped. Never substitute the
 * current settings for a null snapshot on an issued invoice.
 */
export function parseSellerSnapshot(json: unknown): SellerSnapshot | null {
  if (typeof json !== 'string' || !json) return null;
  try {
    const value = JSON.parse(json) as Record<string, unknown> | null;
    if (!value || typeof value !== 'object' || value.version !== 1) return null;
    const { legalName, address, email, phone, paymentInstructions } = value;
    if (
      typeof legalName !== 'string' ||
      typeof address !== 'string' ||
      typeof email !== 'string' ||
      typeof phone !== 'string' ||
      typeof paymentInstructions !== 'string'
    )
      return null;
    return { legalName, address, email, phone, paymentInstructions };
  } catch {
    return null;
  }
}
