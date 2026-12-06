import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const M = defineMessages({
  'commerce.money_invoice_editor.tax_source_exempt_customer':
    'customer is exempt',
  'commerce.money_invoice_editor.tax_source_customer': 'from customer',
  'commerce.money_invoice_editor.tax_source_product': 'from product',
  'commerce.money_invoice_editor.tax_source_app': 'app default',
  'commerce.pricing_version_preview.decision_outcome':
    'Preview decision: {intent}. This example does not save or authorize a financial action.',
  'commerce.invoice_actions.edit': 'Edit',
  'commerce.invoice_actions.print': 'Print',
  'commerce.invoice_actions.export': 'Export',
  'commerce.invoice_actions.delete': 'Delete',
  'commerce.invoice_card.overdue': 'Overdue',
  'commerce.invoice_card.due': 'Due',
  'commerce.invoice_header.overdue': 'Overdue',
  'commerce.invoice_line_items.description': 'Description',
  'commerce.invoice_line_items.source': 'Source',
  'commerce.invoice_line_items.qty': 'Qty',
  'commerce.invoice_line_items.amount': 'Amount',
  'commerce.invoice_line_items.subtotal': 'Subtotal',
  'commerce.invoice_line_items.manual': 'manual',
  'commerce.invoice_totals.subtotal': 'Subtotal',
  'commerce.invoice_totals.discount': 'Discount',
  'commerce.invoice_totals.holdback': 'Holdback',
  'commerce.invoice_totals.total': 'Total',
  'commerce.invoice_totals.payable': 'Payable',
  'commerce.money_invoice_editor.frozen': 'Frozen',
  'commerce.money_invoice_editor.description': 'Description',
  'commerce.money_invoice_editor.quantity': 'Quantity',
  'commerce.money_invoice_editor.none': 'None',
  'commerce.money_invoice_editor.discount': 'Discount',
  'commerce.money_invoice_editor.stored_totals_are_required_for_a_frozen_document':
    'Stored totals are required for a frozen document.',
  'commerce.money_invoice_editor.subtotal': 'Subtotal',
  'commerce.money_invoice_editor.total': 'Total',
  'commerce.money_invoice_editor.subtotal_excl_tax': 'Subtotal (excl. tax)',
  'commerce.invoice_preparation_preview.may_edit_invoice': 'May edit invoice',
  'commerce.invoice_preparation_preview.issued_frozen_snapshot':
    'Issued (frozen snapshot)',
  'commerce.party_select_preview.posts': 'Posts',
  'commerce.party_select_preview.customerid': 'customerId=',
  'commerce.party_select_preview.empty': '(empty)',
  'commerce.party_select_preview.vendorid': 'vendorId=',
  'commerce.pricing_version_preview.show_decision_controls':
    'Show decision controls',
  'commerce.pricing_version_preview.show_read_only_view': 'Show read-only view',
  'commerce.invoice_header.draft': 'Draft',
  'commerce.invoice_header.sent': 'Sent',
  'commerce.invoice_header.viewed': 'Viewed',
  'commerce.invoice_header.paid': 'Paid',
  'commerce.invoice_header.cancelled': 'Cancelled',
  'commerce.money_invoice_editor.no_tax_code': 'No tax code',
  'commerce.money_invoice_editor.keep_the_prices_as_typed_and_recompute_tax':
    'Keep the prices as typed and recompute tax?',
  'commerce.pricing_version_preview.the_source_changed_your_reason_and_request_identity_are_retained_':
    'The source changed. Your reason and request identity are retained for review.',
  'commerce.labels.tax_must_match_calculated_line_tax':
    'Tax must match calculated line tax.',
  'commerce.defaults.no_unbilled_items': 'No unbilled items',
  'commerce.labels.credit_notes_are_not_available_yet':
    'Credit notes are not available yet',
  'commerce.defaults.save_invoice_draft': 'Save invoice draft',
  'commerce.labels.no_line_items': 'No line items',
  'commerce.status.draft': 'Draft',
  'commerce.status.paid': 'Paid',
  'commerce.status.cancelled': 'Cancelled',
  'commerce.status.sent': 'Sent',
  'commerce.status.viewed': 'Viewed',
  'commerce.money_invoice_editor.includes_name_percent_of':
    'Includes {name} {percent} of',
  'commerce.money_invoice_editor.name_percent_on': '{name} {percent} on',
  'commerce.invoice_line_items.source_expense': 'Expense',
  'commerce.invoice_line_items.source_time': 'Time',
  'commerce.invoice_line_items.source_manual': 'Manual',
  'commerce.pricing.preview_acceptance': 'Preview acceptance',
  'commerce.pricing.preview_rejection': 'Preview rejection recovery',
});

/** Localize only framework-owned states; retain unknown host vocabulary verbatim. */
export function localizeStatus(
  value: string,
  t: (key: string) => string,
): string {
  const key = 'commerce.status.' + value;
  return Object.hasOwn(M, key) ? t(key) : value;
}
