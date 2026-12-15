/** The authorized record data shared by transaction details and print preview. */
export interface TransactionMoney {
  amountMinor: string;
  currency: string;
  scale: number;
}

export type TransactionDocumentIssue =
  | 'lines-unavailable'
  | 'too-many-lines'
  | 'no-lines'
  | 'missing-line-details'
  | 'missing-amounts'
  | 'currency-unavailable'
  | 'total-unavailable'
  | 'totals-mismatch'
  | 'missing-header-details';

export interface TransactionDocumentLine {
  id: string;
  subject?: string;
  unit?: string;
  quantity?: number;
  unitPrice?: TransactionMoney;
  amount?: TransactionMoney;
  productHref?: string;
  lineHref?: string;
}

export interface TransactionDocument {
  kind: 'sale' | 'order' | 'invoice' | 'purchase-order';
  model: string;
  id: string;
  title: string;
  header: {
    counterparty?: string;
    date?: string;
    status?: string;
    reference?: string;
    organization?: string;
    organizationAddress?: string;
    counterpartyAddress?: string;
    dueDate?: string;
    terms?: string;
  };
  lines: TransactionDocumentLine[];
  totals: Partial<
    Record<'subtotal' | 'tax' | 'discount' | 'total', TransactionMoney>
  >;
  issues: TransactionDocumentIssue[];
  printable: boolean;
  archived: boolean;
  postingState?: 'historical' | 'posted' | 'draft';
  lineRelationKey?: string;
}

/** Quantity is the persisted decimal. Multiply its canonical decimal
 * representation by minor units and accept only an exact integer result. */
export function multiplyDocumentMoney(
  quantity: number | undefined,
  unitPrice: TransactionMoney | undefined,
): TransactionMoney | undefined {
  if (
    quantity === undefined ||
    !Number.isFinite(quantity) ||
    unitPrice === undefined
  )
    return;
  const [mantissa, exponent = '0'] = String(quantity).split('e');
  const fractionalPlaces = (mantissa.split('.')[1] ?? '').length;
  const factor = Number(exponent) - fractionalPlaces;
  const product =
    BigInt(mantissa.replace('.', '')) * BigInt(unitPrice.amountMinor);
  if (factor >= 0)
    return {
      ...unitPrice,
      amountMinor: String(product * 10n ** BigInt(factor)),
    };
  const divisor = 10n ** BigInt(-factor);
  if (product % divisor === 0n)
    return { ...unitPrice, amountMinor: String(product / divisor) };
}
