/** Typed UI adapter for the v2 commercial-money editor. It never writes models. */
import {
  calculateMoneyDocument,
  type LineAmountType,
  type MoneyDiscountInput,
  type MoneyDocumentResult,
  type MoneyTaxCodeInput,
  type MoneyValidationCode,
  type TaxRoundingScope,
} from '../../money.js';
import { currencyMinorUnitExponent } from './currency.js';

export interface MoneyEditorTaxCode extends MoneyTaxCodeInput {
  /** Stable label stored with the code supplied by the authorized adapter. */
  code: string;
  name?: string;
  /** Stored component labels; a component can be shared by more than one code. */
  componentNames?: Readonly<Record<string, string>>;
}

export interface MoneyEditorLineDraft {
  id: string;
  description: string;
  quantity: string;
  /** Major-unit text, retained without coercion after an invalid submission. */
  unitPrice: string;
  discountType: 'none' | 'percent' | 'amount';
  /** A non-negative magnitude; the calculator applies the line sign. */
  discountValue: string;
  taxMode: 'inherit' | 'override';
  /** Blank is inherit. Historical rows may retain unknown code IDs. */
  taxCodeId?: string | null;
  /** Resolver result to use while the line remains inherited. */
  inheritedTaxCodeId?: string | null;
  inheritedTaxCodeSource?:
    | 'product'
    | 'customer'
    | 'app'
    | 'exempt-customer'
    | 'none';
}

export interface MoneyEditorDraft {
  currency: string;
  lineAmountType: LineAmountType;
  roundingScope: TaxRoundingScope;
  lines: readonly MoneyEditorLineDraft[];
}

export interface MoneyStoredTax {
  id: string;
  /** Shared component identity: repeated tax codes with this ID aggregate. */
  taxComponentId?: string | null;
  name: string;
  percent: string;
  taxableMinor: number;
  taxMinor: number;
}

/** A frozen document is rendered solely from this server-authoritative snapshot. */
export interface MoneyStoredDocument {
  lineAmountType: LineAmountType;
  roundingScope: TaxRoundingScope;
  subtotalMinor: number;
  discountTotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  taxes: readonly MoneyStoredTax[];
}
/** Stored money facts that header-only quote and purchase editors can display. */
export interface MoneyHeaderDisplay {
  lineAmountType: LineAmountType;
  taxMinor: number;
  totalMinor: number;
  minorUnitDigits: number;
}

export interface MoneyEditorFieldNames {
  lineAmountType: string;
  roundingScope: string;
  lineId: string;
  lineDescription: string;
  lineQuantity: string;
  lineUnitPrice: string;
  lineDiscountType: string;
  lineDiscountValue: string;
  lineTaxMode: string;
  lineTaxCodeId: string;
}

export const moneyEditorFieldNames: MoneyEditorFieldNames = {
  lineAmountType: 'lineAmountType',
  roundingScope: 'taxRoundingScope',
  lineId: 'lineId',
  lineDescription: 'lineDescription',
  lineQuantity: 'lineQuantity',
  lineUnitPrice: 'lineUnitPrice',
  lineDiscountType: 'lineDiscountType',
  lineDiscountValue: 'lineDiscountValue',
  lineTaxMode: 'lineTaxMode',
  lineTaxCodeId: 'lineTaxCodeId',
};

export interface MoneyEditorProps {
  /** Money model discriminator; v2 is the only invoice money model. */
  mode: 'v2';
  draft: MoneyEditorDraft;
  taxCodes: readonly MoneyEditorTaxCode[];
  /** Issued and posted documents must supply stored values and are read-only. */
  frozen?: boolean;
  /** A credit note cannot itself be credited. Defaults to an invoice for compatibility. */
  kind?: 'invoice' | 'credit_note';
  status?: string;
  stored?: MoneyStoredDocument;
  /**
   * Host-authorized creation seam for an issued source invoice. The component
   * never persists a credit note or chooses its route; the host supplies the
   * action after its own authorization check.
   */
  onCreateCreditNote?: () => void;
  customerTaxExempt?: boolean;
  sellerTaxRegistrations?: readonly string[];
  partyTaxId?: string | null;
  showNetSubtotal?: boolean;
  names?: Partial<MoneyEditorFieldNames>;
}

export type MoneyEditorCalculation =
  | { valid: true; result: MoneyDocumentResult }
  | {
      valid: false;
      code: MoneyValidationCode | 'INVALID_EDITOR_INPUT';
      message: string;
    };

class EditorInputError extends Error {
  constructor(
    readonly messageKey: string,
    message: string,
  ) {
    super(message);
  }
}
const localizedMoneyCodes = new Set([
  'DISCOUNT_BOTH_FORMS',
  'DISCOUNT_EXCEEDS_GROSS',
  'DISCOUNT_SIGN',
  'PERCENT_OUT_OF_RANGE',
  'COMPOUND_UNSUPPORTED',
  'TAX_COMPONENT_DEPENDENCY_CYCLE',
  'INVALID_MONEY_INPUT',
  'TAX_CODE_DUPLICATE_COMPONENT',
  'TAX_CODE_KIND',
  'TAX_CODE_NON_TAXABLE_COMPONENTS',
  'TAX_CODE_NOT_FOUND',
  'TAX_CODE_TAXABLE_EMPTY',
  'TAX_COMPONENT_RATE_CONFLICT',
  'TAX_CODE_INACTIVE',
  'TAX_CODE_SCOPE',
  'UNSAFE_MONEY',
  'FROZEN_DOCUMENT',
  'CURRENCY_MISMATCH',
  'ACCOUNTING_SYNC_IN_PROGRESS',
  'ACCOUNTING_SYNC_RECONCILIATION_REQUIRED',
  'ACCOUNTING_SYNC_UNSUPPORTED',
  'CREDIT_EXCEEDS_LINE',
  'CREDIT_TARGET_NOT_ISSUED',
]);

function minor(text: string, exponent: number): number {
  if (!/^\d+(?:\.\d+)?$/u.test(text))
    throw new EditorInputError(
      'commerce.money_error.amount_text',
      'Amounts must be non-negative decimal text.',
    );
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > exponent)
    throw new EditorInputError(
      'commerce.money_error.precision',
      'Amount exceeds the currency minor-unit precision.',
    );
  const value = BigInt(whole + fraction.padEnd(exponent, '0'));
  if (value > BigInt(Number.MAX_SAFE_INTEGER))
    throw new EditorInputError(
      'commerce.money_error.safe_minor',
      'Amount exceeds safe integer minor units.',
    );
  return Number(value);
}

function quantity(text: string): number {
  if (!/^\d+(?:\.\d+)?$/u.test(text))
    throw new EditorInputError(
      'commerce.money_error.quantity',
      'Quantity must be a non-negative decimal.',
    );
  return Number(text);
}

function discount(
  line: MoneyEditorLineDraft,
  exponent: number,
): MoneyDiscountInput {
  if (line.discountType === 'none') return { kind: 'none' };
  if (line.discountType === 'percent')
    return { kind: 'percent', rate: line.discountValue };
  return { kind: 'amount', minor: minor(line.discountValue, exponent) };
}

/**
 * Converts retained form text into the calculator's exact input. This is the
 * only calculation boundary used by the v2 editor; server adapters still
 * revalidate the resulting native form submission.
 */
export function calculateMoneyEditorDraft(
  draft: MoneyEditorDraft,
  taxCodes: readonly MoneyEditorTaxCode[],
  translate?: (key: string) => string,
): MoneyEditorCalculation {
  try {
    const codes = new Map(taxCodes.map((code) => [code.id, code]));
    const exponent = currencyMinorUnitExponent(draft.currency);
    const lines = draft.lines.map((line) => {
      const codeId =
        line.taxMode === 'override' ? line.taxCodeId : line.inheritedTaxCodeId;
      const taxCode = codeId ? (codes.get(codeId) ?? null) : null;
      if (codeId && !taxCode)
        throw new EditorInputError(
          'commerce.money_error.tax_unavailable',
          'The selected tax code is no longer available.',
        );
      return {
        id: line.id,
        quantity: quantity(line.quantity),
        unitPrice: minor(line.unitPrice, exponent),
        discount: discount(line, exponent),
        taxCode,
      };
    });
    return {
      valid: true,
      result: calculateMoneyDocument({
        currency: draft.currency,
        lineAmountType: draft.lineAmountType,
        roundingScope: draft.roundingScope,
        lines,
      }),
    };
  } catch (error) {
    const key =
      error instanceof EditorInputError
        ? error.messageKey
        : error &&
            typeof error === 'object' &&
            'code' in error &&
            localizedMoneyCodes.has(String(error.code))
          ? 'commerce.money_error.' + String(error.code)
          : 'commerce.money_error.invalid_input';
    const message = translate
      ? translate(key)
      : error instanceof Error
        ? error.message
        : 'Money validation failed.';
    if (error && typeof error === 'object' && 'code' in error)
      return {
        valid: false,
        code: (error as { code: MoneyValidationCode }).code,
        message,
      };
    return {
      valid: false,
      code: 'INVALID_EDITOR_INPUT',
      message,
    };
  }
}

/** Typed, calculation-free shape represented by the v2 editor's native controls. */
export function moneyEditorSubmission(draft: MoneyEditorDraft) {
  return {
    lineAmountType: draft.lineAmountType,
    taxRoundingScope: draft.roundingScope,
    lines: draft.lines.map((line) => ({
      id: line.id,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountType: line.discountType,
      discountValue: line.discountValue,
      taxMode: line.taxMode,
      taxCodeId: line.taxCodeId ?? '',
    })),
  };
}

/** Localize an exact non-negative percentage without a floating-point round trip. */
export function formatMoneyEditorPercent(
  value: string,
  locale: string,
): string {
  const parts = /^(\d+)(?:\.(\d+))?$/.exec(value);
  if (!parts) return value;
  const integer = new Intl.NumberFormat(locale, { useGrouping: false }).format(
    BigInt(parts[1]),
  );
  const decimal =
    new Intl.NumberFormat(locale)
      .formatToParts(1.1)
      .find((part) => part.type === 'decimal')?.value ?? '.';
  const digit = new Intl.NumberFormat(locale, {
    useGrouping: false,
    maximumFractionDigits: 0,
  });
  const fraction = parts[2]
    ?.split('')
    .map((value) => digit.format(Number(value)))
    .join('');
  const exact = integer + (fraction ? decimal + fraction : '');
  return new Intl.NumberFormat(locale, { style: 'percent', useGrouping: false })
    .formatToParts(0)
    .map((part) => (part.type === 'integer' ? exact : part.value))
    .join('');
}
