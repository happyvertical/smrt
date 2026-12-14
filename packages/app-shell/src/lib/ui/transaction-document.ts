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
