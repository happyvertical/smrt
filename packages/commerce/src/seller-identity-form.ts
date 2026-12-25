/** Shared, framework-free contract for the seller details form. */

import type { SellerSnapshot } from './seller-snapshot.js';
import type { TaxRegistrationOptions } from './types/index.js';

/** Longest accepted value per seller detail. */
export const SELLER_DETAIL_LIMITS: Readonly<
  Record<keyof SellerSnapshot, number>
> = {
  legalName: 200,
  address: 1000,
  email: 320,
  phone: 64,
  paymentInstructions: 2000,
};

/** Field names posted by `SellerIdentityForm`. */
export const SELLER_IDENTITY_FIELD_NAMES = {
  legalName: 'legalName',
  address: 'address',
  email: 'email',
  phone: 'phone',
  paymentInstructions: 'paymentInstructions',
  taxComponentId: 'taxComponentId',
  taxLabel: 'taxLabel',
  taxNumber: 'taxNumber',
} as const;

/** Submitted seller details, ready to pass to `saveSellerIdentity`. */
export interface SellerIdentityFormInput {
  legalName: string;
  address: string;
  email: string;
  phone: string;
  paymentInstructions: string;
  /** Omitted when the form offered no tax number fields. */
  taxRegistrations?: Required<TaxRegistrationOptions>[];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Read a posted `SellerIdentityForm`. A blank tax number removes it. */
export function readSellerIdentityForm(
  data: Pick<FormData, 'get' | 'getAll'>,
): SellerIdentityFormInput {
  const names = SELLER_IDENTITY_FIELD_NAMES;
  const components = data.getAll(names.taxComponentId);
  const labels = data.getAll(names.taxLabel);
  const numbers = data.getAll(names.taxNumber);
  return {
    legalName: text(data.get(names.legalName)),
    address: text(data.get(names.address)),
    email: text(data.get(names.email)),
    phone: text(data.get(names.phone)),
    paymentInstructions: text(data.get(names.paymentInstructions)),
    ...(components.length
      ? {
          taxRegistrations: components
            .map((component, index) => ({
              taxComponentId: text(component),
              label: text(labels[index]),
              number: text(numbers[index]),
            }))
            .filter((registration) => registration.number),
        }
      : {}),
  };
}
