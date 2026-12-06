import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const presentationMessages = defineMessages({
  'commerce.tax_summary.measure.taxable': 'Taxable base',
  'commerce.tax_summary.measure.tax': 'Tax',
  'commerce.tax_summary.measure.recoverable': 'Recoverable input tax',
  'commerce.tax_summary.measure.net': 'Net tax',
  'commerce.tax_summary.measure.ledgerMovement': 'Posted ledger movement',
  'commerce.tax_summary.measure.difference': 'Reconciliation difference',
  'commerce.tax_summary.measure.documentCount': 'Document count',
  'commerce.tax_summary.measure.warning': 'Warning evidence',
  'commerce.tax_summary.warning.drift':
    'The current source evidence no longer matches this materialized report cell.',
  'commerce.tax_summary.warning.incomplete':
    'This drilldown is incomplete: {code}.',
  'commerce.tax_summary.warning.expense_source':
    'This drilldown is incomplete because the expense source is unavailable.',
  'commerce.tax_summary.warning.ledger_source':
    'This drilldown is incomplete because the ledger source is unavailable.',
  'commerce.tax_summary.warning.source_provenance_missing':
    'This drilldown is incomplete because the source of the underlying data could not be verified.',
  'commerce.tax_summary.warning.materialized_incomplete':
    'This drilldown is incomplete because the saved report data is incomplete.',
  'commerce.money_error.amount_text':
    'Amounts must be non-negative decimal text.',
  'commerce.money_error.precision':
    'Amount exceeds the currency minor-unit precision.',
  'commerce.money_error.safe_minor': 'Amount exceeds safe integer minor units.',
  'commerce.money_error.quantity': 'Quantity must be a non-negative decimal.',
  'commerce.money_error.tax_unavailable':
    'The selected tax code is no longer available.',
  'commerce.money_error.invalid_input':
    'Review the invoice currency, amounts and tax settings.',
  'commerce.money_error.DISCOUNT_BOTH_FORMS': 'Choose one discount form.',
  'commerce.money_error.DISCOUNT_EXCEEDS_GROSS':
    'The discount exceeds the gross amount.',
  'commerce.money_error.DISCOUNT_SIGN': 'Review the discount sign.',
  'commerce.money_error.PERCENT_OUT_OF_RANGE':
    'The percentage is outside the supported range.',
  'commerce.money_error.COMPOUND_UNSUPPORTED':
    'This compound tax calculation is unsupported.',
  'commerce.money_error.TAX_COMPONENT_DEPENDENCY_CYCLE':
    'Tax components have a dependency cycle.',
  'commerce.money_error.INVALID_MONEY_INPUT':
    'Review the invoice amounts and tax settings.',
  'commerce.money_error.TAX_CODE_DUPLICATE_COMPONENT':
    'The tax code contains a duplicate component.',
  'commerce.money_error.TAX_CODE_KIND': 'Review the tax code kind.',
  'commerce.money_error.TAX_CODE_NON_TAXABLE_COMPONENTS':
    'A non-taxable code cannot contain tax components.',
  'commerce.money_error.TAX_CODE_NOT_FOUND': 'The tax code was not found.',
  'commerce.money_error.TAX_CODE_TAXABLE_EMPTY':
    'The taxable code requires tax components.',
  'commerce.money_error.TAX_COMPONENT_RATE_CONFLICT':
    'Tax component rates conflict.',
  'commerce.money_error.TAX_CODE_INACTIVE': 'The tax code is inactive.',
  'commerce.money_error.TAX_CODE_SCOPE':
    'The tax code does not apply to this document.',
  'commerce.money_error.UNSAFE_MONEY':
    'The invoice amounts exceed the supported safe range.',
  'commerce.money_error.FROZEN_DOCUMENT': 'The issued document is read-only.',
  'commerce.money_error.CURRENCY_MISMATCH': 'The currencies do not match.',
  'commerce.money_error.ACCOUNTING_SYNC_IN_PROGRESS':
    'Accounting synchronization is in progress.',
  'commerce.money_error.ACCOUNTING_SYNC_RECONCILIATION_REQUIRED':
    'Accounting synchronization requires reconciliation.',
  'commerce.money_error.ACCOUNTING_SYNC_UNSUPPORTED':
    'This accounting synchronization is unsupported.',
  'commerce.money_error.CREDIT_EXCEEDS_LINE':
    'The credit exceeds the available line amount.',
  'commerce.money_error.CREDIT_TARGET_NOT_ISSUED':
    'The credit target has not been issued.',
});
