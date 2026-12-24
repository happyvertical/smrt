import { defineMessages } from '@happyvertical/smrt-ui/i18n/server';
export const M = defineMessages({
  'app_shell.business_settings.title': 'Business settings',
  'app_shell.business_settings.description':
    'Choose the details and policies to use on new documents.',
  'app_shell.business_settings.organizationName': 'Business name',
  'app_shell.business_settings.organizationAddress': 'Business address',
  'app_shell.business_settings.contactEmail': 'Business email',
  'app_shell.business_settings.invoiceTerms': 'Invoice payment terms',
  'app_shell.business_settings.invoiceDueDays':
    'Days until invoice payment is due',
  'app_shell.business_settings.invoiceTax': 'Invoice tax policy',
  'app_shell.business_settings.invoiceNumbering': 'Invoice numbering',
  'app_shell.business_settings.purchaseOrderNumbering':
    'Purchase order numbering',
  'app_shell.business_settings.explicit_no_tax': 'No tax applies',
  'app_shell.business_settings.explicit_tax_rate': 'Apply a set tax rate',
  'app_shell.business_settings.tax_percent': 'Tax rate (%)',
  'app_shell.business_settings.prefix': 'Prefix',
  'app_shell.business_settings.include_year': 'Include the issue year',
  'app_shell.business_settings.padding': 'Number of digits',
  'app_shell.business_settings.start': 'First number',
  'app_shell.business_settings.manual': 'Allow the owner to enter a number',
  'app_shell.business_settings.deferred': 'Decide later',
  'app_shell.business_settings.confirmed': 'Previously confirmed',
  'app_shell.business_settings.workbook_suggestion':
    'Workbook suggestion: {value} ({sheet}, {cell})',
  'app_shell.business_settings.use_workbook_suggestion':
    'Use workbook suggestion for {field}',
  'app_shell.business_settings.workbook_title': 'Confirm business details',
  'app_shell.business_settings.workbook_description':
    'These details will be available on future documents. Applying the workbook saves them with the app.',
  'app_shell.business_settings.workbook_blocker':
    'Confirm business details in the workbook review before applying.',
  'app_shell.business_settings.workbook_required':
    'Enter the business details required by this workbook.',
  'app_shell.business_settings.settings_changed':
    'Business settings changed. Review the current settings and try again.',
  'app_shell.business_settings.settings_invalid':
    'Enter valid business settings to review.',
  'app_shell.business_settings.submit_confirmation': 'Confirm details',
  'app_shell.business_settings.submit_review': 'Review business settings',
  'app_shell.business_settings.summary': 'Change business settings',
  'app_shell.business_settings.set_policy': 'Set numbering policy',
  'app_shell.invoice_preparation.save': 'Save draft invoice',
  'app_shell.invoice_preparation.saving': 'Saving draft…',
  'app_shell.invoice_preparation.destination': 'Invoice list',
  'app_shell.invoice_preparation.no_customer_link':
    'Keep the buyer name from the sale',
  'app_shell.invoice_preparation.tax_basis':
    'Business tax default, {rate} of the item subtotal',
  'app_shell.invoice_preparation.save_failed':
    'The draft could not be saved. Try again.',
  'app_shell.invoice_preparation.existing':
    'This sale already has an invoice in this list.',
  'app_shell.invoice_preparation.recovered':
    'An invoice was already saved. Your entries are still here if you want another draft.',
  'app_shell.invoice_preparation.open_existing': 'Open existing invoice',
  'app_shell.invoice_preparation.create_another': 'Create another draft',
  'app_shell.invoice_preparation.origin_removed':
    'The previous invoice was removed. Review these details before saving a replacement.',
  'app_shell.invoice_preparation.save_stale':
    'The draft details changed. Reload the page and review them again.',
  'app_shell.invoice_preparation.review_saved':
    'Review the buyer, billing address, business details, dates and payment terms before saving. The draft uses the sale’s recorded items and prices.',
  'app_shell.transaction_print.preview': 'Print preview',
  'app_shell.transaction_print.back': 'Back to record',
  'app_shell.transaction_print.action': 'Print or save PDF',
  'app_shell.transaction_print.paper': 'Paper size',
  'app_shell.transaction_print.a4': 'A4',
  'app_shell.transaction_print.letter': 'Letter',
  'app_shell.transaction_print.unavailable': 'Transaction unavailable.',
  'app_shell.transaction_print.blocked': 'This document is not ready to print',
  'app_shell.transaction_print.browser_failure':
    'This window could not open a print dialog. Use a supported browser signed in to the app.',
  'app_shell.transaction_print.native_action':
    'Use File → Print (⌘P) if available in your desktop app.',
  'app_shell.transaction_print.sale': 'Sale summary',
  'app_shell.transaction_print.order': 'Order',
  'app_shell.transaction_print.invoice': 'Draft invoice',
  'app_shell.transaction_print.issued-invoice': 'Invoice',
  'app_shell.transaction_print.issued-purchase-order': 'Purchase order',
  'app_shell.transaction_print.purchase-order': 'Draft purchase order',
  'app_shell.transaction_print.sale_note': 'Sale record · Payment unverified',
  'app_shell.transaction_print.order_note': 'Order record · Payment unverified',
  'app_shell.transaction_print.archived': 'Archived record',
  'app_shell.transaction_print.reference': 'Reference',
  'app_shell.transaction_print.date': 'Date',
  'app_shell.transaction_print.from': 'From',
  'app_shell.transaction_print.to': 'To',
  'app_shell.transaction_print.buyer': 'Buyer',
  'app_shell.transaction_print.supplier': 'Supplier',
  'app_shell.transaction_print.status': 'Record status',
  'app_shell.transaction_print.due': 'Due date',
  'app_shell.transaction_print.delivery': 'Delivery date',
  'app_shell.transaction_print.terms': 'Terms',
  'app_shell.transaction_print.missing': 'Not recorded',
  'app_shell.transaction_print.description': 'Description',
  'app_shell.transaction_print.lines': 'Transaction items',
  'app_shell.transaction_print.quantity': 'Quantity',
  'app_shell.transaction_print.unit_price': 'Unit price',
  'app_shell.transaction_print.amount': 'Amount',
  'app_shell.transaction_print.subtotal': 'Subtotal',
  'app_shell.transaction_print.tax': 'Tax',
  'app_shell.transaction_print.discount': 'Discount',
  'app_shell.transaction_print.total': 'Total',
  'app_shell.transaction_print.lines-unavailable':
    'The complete set of items is unavailable to your account.',
  'app_shell.transaction_print.too-many-lines':
    'This transaction exceeds the print limit for items.',
  'app_shell.transaction_print.no-lines': 'Add the items to the record.',
  'app_shell.transaction_print.missing-line-details':
    'Some items are missing descriptions or quantities.',
  'app_shell.transaction_print.missing-amounts':
    'Some items are missing valid amounts.',
  'app_shell.transaction_print.currency-unavailable':
    'The currency is missing or ambiguous.',
  'app_shell.transaction_print.total-unavailable':
    'The record has no verified total.',
  'app_shell.transaction_print.totals-mismatch':
    'The recorded total and item amounts do not reconcile.',
  'app_shell.transaction_print.missing-header-details':
    'The record needs the parties, date and reference.',
  'app_shell.workbook_design.title': 'Proposed app',
  'app_shell.workbook_design.keep_history_rows':
    'Keep historical rows separate',
  'app_shell.workbook_design.currency_missing':
    'Add an explicit currency code, such as (CAD) or (USD), to the sales price or amount header, or use a cell format with the currency code. Upload the corrected file. Your current workbook is saved.',
  'app_shell.workbook_design.currency_conflict':
    'The workbook gives conflicting currencies for amounts used together. Correct the codes in the currency columns, amount headers, or cell formats, then upload the corrected file.',
  'app_shell.workbook_design.currency_required':
    'The workbook needs a currency code for these amounts. Enter the currency the amounts are already in to continue with your saved workbook.',
  'app_shell.workbook_design.currency_label': 'Workbook currency code',
  'app_shell.workbook_design.currency_help':
    'Enter a three-letter code, such as CAD, to label the selected workbook amounts as entered.',
  'app_shell.workbook_design.currency_question':
    'What currency is in your workbook?',
  'app_shell.workbook_design.currency_submit': 'Confirm currency',
  'app_shell.workbook_design.sale_setup_title': 'Set up sales',
  'app_shell.workbook_design.sale_setup_help':
    'Each workbook sales line is preserved individually. Opening stock comes from your workbook. After you review and apply the proposal, posting a new sale deducts its items from stock.',
  'app_shell.workbook_design.sale_setup_pair': 'Sales and stock tables',
  'app_shell.workbook_design.sale_setup_pair_name': '{source} with {target}',
  'app_shell.workbook_design.sale_setup_pick_pair':
    'Choose sales and stock tables',
  'app_shell.workbook_design.sale_setup_balance': 'Current stock column',
  'app_shell.workbook_design.sale_setup_pick_balance': 'Choose a column',
  'app_shell.workbook_design.sale_setup_submit': 'Rebuild with sales',
  'app_shell.workbook_design.invalid_format':
    'The assistant returned a response the import could not read.',
  'app_shell.workbook_design.unsupported_source':
    'The import could not use the workbook data named in the proposal. Identify the worksheet and columns that belong in the app.',
  'app_shell.workbook_design.unverified_design':
    'The import could not verify the proposed app against the workbook. Describe what the workbook tracks and what the app should do.',
  'app_shell.workbook_design.unverified_tasks':
    'The import could not verify that a suggested task is supported by the workbook. Describe what you do day to day and which sheet or columns you use.',
  'app_shell.workbook_design.unverified_binding':
    'The import could not verify how the proposed app maps to the workbook. Name the sheets and columns that should supply the records and links.',
  'app_shell.workbook_design.clarification_label': 'Clarify what you need',
  'app_shell.workbook_design.clarification_help':
    'Your workbook is saved. Tell the assistant what you need, using worksheet or column names where helpful.',
  'app_shell.workbook_design.clarification_submit': 'Plan with clarification',
  'app_shell.workbook_design.operation_choices': 'Tasks you can add',
  'app_shell.workbook_design.operation_help':
    'Choose a task to rebuild the proposal for review.',
  'app_shell.workbook_design.operation_sale': 'Record a sale',
  'app_shell.workbook_design.operation_sale_sources':
    'Set up future sales using {source} and {target}.',
  'app_shell.workbook_design.operation_related': 'Add {source} to {target}',
  'app_shell.workbook_design.revising': 'Rebuilding the proposal…',
  'app_shell.workbook_design.designing': 'Designing your app',
  'app_shell.workbook_design.binding': 'Mapping workbook data',
  'app_shell.workbook_design.previous':
    'This is your previous proposal. The revised app has yet to pass its checks.',
  'app_shell.workbook_design.activities': 'What the assistant understood',
  'app_shell.workbook_design.observed': 'From the workbook',
  'app_shell.workbook_design.inferred': 'Inferred',
  'app_shell.workbook_design.tasks': 'What you can do',
  'app_shell.workbook_design.data': 'How your data is organized',
  'app_shell.workbook_design.visible': 'Shown in navigation',
  'app_shell.workbook_design.supporting': 'Supporting data',
  'app_shell.workbook_design.questions': 'Questions to consider',
  'app_shell.workbook_design.source_captions': 'Worksheet headings',
  'app_shell.workbook_design.source_captions_help':
    'These heading cells are above the data tables and will stay outside the import.',
  'app_shell.workbook_design.receipt_history':
    'The workbook supports {headers} historical receipts with {lines} items.',
  'app_shell.workbook_design.revision_label': 'Ask for a revision',
  'app_shell.workbook_design.revision_help':
    'Tell the assistant what to change. You can review the rebuilt proposal after it checks the app and the import again.',
  'app_shell.workbook_design.revision_submit': 'Rebuild proposal',
  'app_shell.workbook_design.revision_changed':
    'The proposal changed. Review the latest version, then send your revision again.',
  'app_shell.workbook_design.revision_failed':
    'Could not confirm the revision request. Check the import status before trying again.',
  'app_shell.command_summary.set_app_experience':
    'Set up Home tasks and navigation',
  'app_shell.command_summary.remove_transaction':
    'Remove the transaction view for {modelName}',
  'app_shell.command_summary.define_transaction':
    'Set up the transaction view for {modelName}',
  'app_shell.command_summary.define_transaction_roles':
    'Set up the transaction view for {modelName} using {lineModel}, linked by {parentField}, with {quantity} and {unitPrice} for line amounts',
  'app_shell.command_summary.remove_transaction_roles':
    'Remove the transaction view for {modelName} linked to {lineModel} by {parentField}, using {quantity} and {unitPrice} for line amounts. Keep the saved records.',
  'app_shell.reducer.removing_transaction': 'Removing a transaction view',
  'app_shell.document_draft.invoice': 'Draft invoice',
  'app_shell.document_draft.purchase_order': 'Draft purchase order',
  'app_shell.invoice_preparation.title': 'Prepare an invoice',
  'app_shell.invoice_preparation.back_to_sale': 'Back to sale',
  'app_shell.invoice_preparation.sale_date': 'Sale date',
  'app_shell.invoice_preparation.sale_customer': 'Sale customer',
  'app_shell.invoice_preparation.missing': 'Not recorded',
  'app_shell.invoice_preparation.review_title': 'Invoice details to review',
  'app_shell.invoice_preparation.review_fields':
    'Confirm the bill-to customer and address, your business details, invoice number and date, and any payment terms, taxes or discounts that apply.',
  'app_shell.invoice_preparation.transfer':
    'Open a draft invoice, enter the confirmed details, then add its lines using the sale above as a reference.',
  'app_shell.invoice_preparation.add_template':
    'Add the {template} template from Templates and apply the change to enable invoice drafts.',
  'app_shell.invoice_preparation.incompatible_currency':
    'This app has no invoice editor with the sale’s currency and decimal places ({currency}).',
  'app_shell.invoice_preparation.currency_missing':
    'This sale has no recorded currency to match to an invoice editor.',
  'app_shell.invoice_preparation.templates': 'Open templates',
  'app_shell.invoice_preparation.unavailable':
    'Open a readable, saved sale with complete item details to prepare an invoice.',
  'app_shell.invoice_preparation.draft': 'Draft',
  'app_shell.invoice_preparation.organization': 'Your business',
  'app_shell.invoice_preparation.organization_address': 'Your business address',
  'app_shell.invoice_preparation.customer': 'Bill to',
  'app_shell.invoice_preparation.customer_address': 'Billing address',
  'app_shell.invoice_preparation.reference': 'Invoice number',
  'app_shell.invoice_preparation.invoice_date': 'Invoice date',
  'app_shell.invoice_preparation.due_date': 'Due date',
  'app_shell.invoice_preparation.terms': 'Payment terms',
  'app_shell.invoice_preparation.tax': 'Tax',
  'app_shell.invoice_preparation.discount': 'Discount',
  'app_shell.invoice_preparation.preview': 'Preview draft invoice',
  'app_shell.invoice_preparation.edit_draft': 'Edit draft details',
  'app_shell.invoice_preparation.keep_records': 'Keep an invoice record',
  'app_shell.invoice_preparation.item_subtotal': 'Subtotal of sale items',
  'app_shell.invoice_preparation.source_items':
    'The preview includes all items from this sale at their recorded prices.',
  'app_shell.invoice_preparation.amount_help':
    'Enter tax and discount in {currency}, using a period for decimals. Enter zero when you have confirmed that an amount does not apply. The preview shows a total when both are entered.',
  'app_shell.invoice_preparation.invalid_money':
    'Use a nonnegative amount with the sale’s decimal places for tax and discount.',
  'app_shell.invoice_preparation.invalid_date':
    'Check both dates. The due date must fall on or after the invoice date.',
  'app_shell.invoice_preparation.unsaved_preview':
    'Preview details are temporary. Use the invoice editor to keep an app record.',
  'app_shell.home.other_records': 'Other records',
  'app_shell.experience.choose_parent':
    'Choose a record from {model} to continue.',
  'app_shell.experience.choose_record': 'Choose {record}',
  'app_shell.sale.add_later': 'Add items later',
  'app_shell.sale.add_now': 'Add items now',
  'app_shell.sale.draft_hint':
    'Save the sale first, then open it to add items and post.',
  'app_shell.sale.add_item': 'Add item',
  'app_shell.sale.post': 'Post sale',
  'app_shell.sale.posting': 'Posting sale…',
  'app_shell.sale.line': 'Item {number}',
  'app_shell.sale.remove': 'Remove item',
  'app_shell.sale.total': 'Sale total',
  'app_shell.sale.invalid':
    'Choose a product and enter a positive whole quantity and unit price for every item.',
  'app_shell.sale.retry':
    'The app could not confirm the result. Try again to check and finish this same sale.',
  'app_shell.sale.no_stock': 'Add a product to Stock before posting a sale.',
  'app_shell.sale.stock_limit': 'This picker shows the first {count} products.',
  'app_shell.sale.posted': 'Posted sale',
  'app_shell.stock.add_product': 'Add product',
  'app_shell.stock.workbook_note':
    'On-hand counts update when you post a sale. Other workbook columns may show values saved at import.',
  'app_shell.sale.changes_waiting':
    'Apply or discard waiting changes before posting this sale.',
  'app_shell.sale.review_changes': 'Review waiting changes',
  'app_shell.sale.back_to_sale': 'Back to sale',
  'app_shell.transaction_detail.draft_sale': 'Draft sale',
  'app_shell.transaction_detail.organization': 'Organization',
  'app_shell.transaction_detail.address': 'Address',
  'app_shell.transaction_detail.due_date': 'Due date',
  'app_shell.transaction_detail.terms': 'Terms',
  'app_shell.transaction_detail.items': 'Items',
  'app_shell.transaction_detail.item_unit': 'Item / unit',
  'app_shell.transaction_detail.quantity': 'Qty',
  'app_shell.transaction_detail.unit_price': 'Unit price',
  'app_shell.transaction_detail.amount': 'Amount',
  'app_shell.transaction_detail.product': 'View product',
  'app_shell.transaction_detail.product_for': 'View product for {item}',
  'app_shell.transaction_detail.line': 'View line details',
  'app_shell.transaction_detail.line_for': 'View line details for {item}',
  'app_shell.transaction_detail.lines_unavailable': 'Items are unavailable.',
  'app_shell.transaction_detail.too_many_lines':
    'There are too many items to show the complete list here.',
  'app_shell.transaction_detail.no_items': 'No items yet.',
  'app_shell.transaction_detail.subtotal': 'Subtotal',
  'app_shell.transaction_detail.discount': 'Discount',
  'app_shell.transaction_detail.tax': 'Tax',
  'app_shell.transaction_detail.total': 'Total',
  'app_shell.transaction_detail.totals_mismatch':
    'The recorded total differs from the listed amounts.',
  'app_shell.transaction_detail.meta_posted': 'Posted',
  'app_shell.transaction_detail.meta_imported': 'Imported',
  'app_shell.transaction_detail.archived_sale': 'Imported historical sale.',
  'app_shell.transaction_detail.open_editable_parent':
    'Open an editable transaction to add an item.',
  'app_shell.transaction_detail.back': 'Back to {model}',
  'app_shell.transaction_detail.open_sale': 'Open printable sale summary',
  'app_shell.transaction_detail.open_invoice': 'Open printable invoice',
  'app_shell.transaction_detail.open_purchase_order':
    'Open printable purchase order',
  'app_shell.transaction_detail.open_order': 'Open printable order',
  'app_shell.legacy_number.title': 'Review legacy document number',
  'app_shell.legacy_number.reference': 'Legacy reference',
  'app_shell.legacy_number.source_date': 'Source date',
  'app_shell.legacy_number.series': 'Official series',
  'app_shell.legacy_number.invoice': 'Invoice',
  'app_shell.legacy_number.purchase_order': 'Purchase order',
  'app_shell.legacy_number.official_number': 'Official number',
  'app_shell.legacy_number.reserve_note':
    'Reserving this number adds it to the official series. The imported document stays unchanged.',
  'app_shell.legacy_number.reserve': 'Reserve official number',
  'app_shell.legacy_number.keep': 'Keep as legacy reference',
  'app_shell.legacy_number.pattern_conflict':
    'This reference does not match the current numbering pattern.',
  'app_shell.legacy_number.number_conflict':
    'This number is already reserved in the official series.',
  'app_shell.legacy_number.source_conflict':
    'This record already has a reservation in the official series.',
  'app_shell.legacy_number.changed':
    'The record or numbering settings changed. Review the current details before trying again.',
  'app_shell.legacy_number.invalid':
    'The confirmation could not be read. Reload the page and try again.',
  'app_shell.transaction_issue.invoice': 'Issue invoice',
  'app_shell.transaction_issue.purchase_order': 'Issue purchase order',
  'app_shell.transaction_issue.back': 'Back to the draft',
  'app_shell.transaction_issue.explanation':
    'Issuing assigns the official number and preserves a copy of the document. It does not send the document or record a payment.',
  'app_shell.transaction_issue.manual_number':
    'Official number override (optional)',
  'app_shell.transaction_issue.missing_details':
    'Confirm the business and counterparty details, line amounts and tax before issuing.',
  'app_shell.transaction_issue.settings': 'Business settings',
  'app_shell.transaction_issue.unavailable': 'This draft cannot be issued.',
  'app_shell.transaction_issue.invalid':
    'The issuance request was incomplete. Reload the draft and try again.',
  'app_shell.transaction_issue.retry':
    'The document could not be issued. Review the current draft, settings and any official number, then try again.',
  'app_shell.transaction_detail.prepare_invoice': 'Prepare invoice',
  'app_shell.workbook_sales.title': 'Sales and inventory',
  'app_shell.workbook_sales.summary':
    'The app will start with {stock} product stock records and {history} historical sales rows totaling {total}.',
  'app_shell.workbook_sales.posting':
    'Historical sales leave the workbook’s stock balances as provided. New sales can include several items and update stock when posted.',
  'app_shell.workbook_sales.unified_title': 'Sales',
  'app_shell.workbook_sales.unified_items': 'Sale items',
  'app_shell.workbook_sales.unified_totals':
    'Sales imported: {sales} · Sale items imported: {items}',
  'app_shell.workbook_sales.unified_revenue': 'Imported sales revenue: {total}',
  'app_shell.workbook_sales.unified_rows':
    'Each sales row in the workbook becomes one sale with one item.',
  'app_shell.workbook_sales.unified_customer_date':
    'Your selected customers are grouped by date. Other rows remain individual sales.',
  'app_shell.workbook_sales.unified_receipts':
    'Verified receipt identifiers group workbook rows into sales with their items.',
  'app_shell.workbook_decisions.history_title': 'Historical sales',
  'app_shell.workbook_decisions.history_evidence':
    '{source} has no verified receipt numbers for these rows. Each row starts as a separate sale so distinct purchases stay separate.',
  'app_shell.workbook_decisions.history_policy':
    'How should these sales be imported?',
  'app_shell.workbook_decisions.rows_choice': 'Keep one sale per workbook row',
  'app_shell.workbook_decisions.group_choice':
    'Group sales by customer and date',
  'app_shell.workbook_decisions.rows_preview':
    'One sale per row: {rows} sales.',
  'app_shell.workbook_decisions.buyer_column': 'Customer column',
  'app_shell.workbook_decisions.date_column': 'Sale date column',
  'app_shell.workbook_decisions.exceptions': 'Customers to group',
  'app_shell.workbook_decisions.exceptions_help':
    'Select a customer only if their rows on the same date belong to one order. Leave customers unchecked if their same-day purchases may be separate orders.',
  'app_shell.workbook_decisions.channel_exceptions':
    'Rows for {channels} always stay separate because these labels describe sales channels.',
  'app_shell.workbook_decisions.group_preview':
    'Projected sales: {sales} · Grouped sales: {groups} · Individual rows: {rows}',
  'app_shell.workbook_decisions.group_examples': 'Examples from the workbook',
  'app_shell.workbook_decisions.group_example':
    '{buyer} · {date} · {items} items',
  'app_shell.workbook_decisions.update_proposal': 'Update sales proposal',
  'app_shell.workbook_sales.source_evidence': 'Workbook source evidence',
  'app_shell.workbook_sales.source_evidence_help':
    'See the worksheet rows and checks used to prove the imported sales.',
  'app_shell.record_list.reset_fields': 'Reset fields',
  'app_shell.model_review.review': 'Review model change',
  'app_shell.model_review.current': 'Current model',
  'app_shell.model_review.proposed': 'Proposed model',
  'app_shell.model_review.confirm': 'Confirm model change',
  'app_shell.model_review.cancel': 'Cancel',
  'app_shell.model_review.confirmed':
    'Model change saved. The next assistant turn will use the new model.',
  'app_shell.model_review.cancelled': 'Model change cancelled.',
  'app_shell.model_review.failed': 'The change could not be saved. Try again.',
  'app_shell.model_review.stale':
    'Inference settings changed. Ask the assistant for a new proposal.',
  'app_shell.model_review.unavailable':
    'This model proposal is unavailable. Ask the assistant for a new proposal.',
  'app_shell.model_review.saved_api': 'Saved API connection',
  'app_shell.model_review.local': 'Local connection',
  'app_shell.model_review.deployment': 'Deployment configuration',
  'app_shell.model_review.app_tier': 'Application tier setting',
  'app_shell.model_review.tenant_tier': 'Workspace tier setting',
  'app_shell.record_search.field': 'Search field',
  'app_shell.record_search.query': 'Search value',
  'app_shell.record_search.choose': 'Choose a value',
  'app_shell.record_search.submit': 'Search',
  'app_shell.record_search.clear': 'Clear search',
  'app_shell.record_search.browse_limit':
    'Browse shows up to 500 records. Search covers all records you can read.',
  'app_shell.record_search.no_matches': 'No records match this search.',
  'app_shell.record_search.invalid':
    'Choose a searchable field and enter a valid value.',
  'app_shell.record_search.failed':
    'Could not complete the search. Try a narrower search or try again.',
  'app_shell.report.failure.filter_comparison':
    'A filter in that report used a comparison the app cannot do, so nothing was run.',
  'app_shell.report.failure.filter':
    'A filter in that report was not valid, so nothing was run.',
  'app_shell.report.failure.having':
    'A condition on the totals in that report was not valid, so nothing was run.',
  'app_shell.report.failure.sort':
    'The sorting in that report was not valid, so nothing was run.',
  'app_shell.report.failure.dimension':
    'A grouping in that report was not valid, so nothing was run.',
  'app_shell.report.failure.measure':
    'A total or count in that report was not valid, so nothing was run.',
  'app_shell.report.failure.spec':
    'That report was not set up correctly, so nothing was run.',
  'app_shell.report.failure.timeout':
    'This report took too long. Try a smaller period or fewer groups.',
  'app_shell.report.failure.changed':
    'This report could not run. Its fields may have changed. Ask the assistant to update it.',
  'app_shell.report.failure.invalid_result':
    'A report value is too large to show exactly. Check the values used by this report.',
  'app_shell.report.failure.alias':
    'Give each report result a different name using lowercase words separated by underscores, or omit the result names. Keep the app’s source field names unchanged.',
  'app_shell.report.failure.forbidden':
    'You do not have access to this report.',
  'app_shell.import.restart_failed':
    'The import could not restart. Your workbook is saved. Make sure AI usage tracking is on and your assistant is connected, then try again or discard this import.',
  'app_shell.import.recovery_failed':
    'The saved import could not be recovered. Discard this import and choose the workbook again.',
  'app_shell.import.engine_unknown_failure':
    'The AI could not finish planning this import. Try again. Your workbook is saved.',
  'app_shell.import.engine_auth_failure':
    'AI access was denied. Check your AI sign-in or API key in Settings, then try again. Your workbook is saved.',
  'app_shell.import.engine_limit_failure':
    'Your AI reached a usage or request limit. Try again later or check your AI plan. Your workbook is saved.',
  'app_shell.import.engine_setup_failure':
    'Connect an AI in Settings, then try again. Your workbook is saved.',
  'app_shell.import.engine_timeout_failure':
    'The AI did not respond in time. Try again. Your workbook is saved.',
  'app_shell.import.engine_transport_failure':
    'The app could not connect to the AI. Check your network connection, then try again. Your workbook is saved.',
  'app_shell.changes.workbook_hold':
    'The workbook import is still being checked. Return to Import to finish or discard it.',
  'app_shell.changes.workbook_table_one':
    '{label}: new table with {fields} field',
  'app_shell.changes.workbook_table_other':
    '{label}: new table with {fields} fields',
  'app_shell.changes.workbook_table_one_one':
    '{label}: new table with {fields} field and {rows} record',
  'app_shell.changes.workbook_table_one_other':
    '{label}: new table with {fields} field and {rows} records',
  'app_shell.changes.workbook_table_other_one':
    '{label}: new table with {fields} fields and {rows} record',
  'app_shell.changes.workbook_table_other_other':
    '{label}: new table with {fields} fields and {rows} records',
  'app_shell.home.pending_approval_one': '{count} change waits for you',
  'app_shell.home.pending_approval_other': '{count} changes wait for you',
  'app_shell.home.local_setup':
    'Open this app from your desktop app to sign in. On a first run, {setupLink} from this computer.',
  'app_shell.native.record.invalid_id': 'Invalid record ID.',
  'app_shell.limit.guest_rate_detail':
    'Requests to your app are over the rate limit, so some were refused. They can try again shortly.',
  'app_shell.limit.period_renewal_detail':
    'This app has used {used} of the {limit} requests its plan allows in this period. The count renews on {date}.',
  'app_shell.limit.period_rolling_detail':
    'This app has used {used} of the {limit} requests its plan allows in any 30 days.',
  'app_shell.access.guest_model_unknown': 'unknown model',
  'app_shell.access.guest_model_shared_table':
    'Shares its table with another kind of record, so it cannot be shared publicly.',
  'app_shell.access.guest_model_profile':
    'Built-in profile records cannot be shared publicly.',
  'app_shell.access.guest_field_system': 'System field',
  'app_shell.access.guest_field_calculated': 'Calculated field (read-only)',
  'app_shell.access.guest_field_reference': 'Links to another record',
  'app_shell.assistant_panel.turn_busy':
    'the assistant is already working on a turn',
  'app_shell.record_list.empty': 'No {label} yet.',
  'app_shell.model.create_record': 'Add a record to {model}',
  'app_shell.model.filtered_records':
    'Showing records from {model} for {reference}.',
  'app_shell.model.read_only':
    'You can view records in {model}. Ask the owner if you need to add a record.',
  'app_shell.appearance.colour': 'Colour',
  'app_shell.appearance.colour_default': 'Default',
  'app_shell.appearance.colour_default_help':
    'Default uses the product colour.',
  'app_shell.appearance.palette_blue': 'Blue',
  'app_shell.appearance.palette_violet': 'Violet',
  'app_shell.appearance.palette_teal': 'Teal',
  'app_shell.appearance.palette_green': 'Green',
  'app_shell.appearance.palette_orange': 'Orange',
  'app_shell.appearance.palette_rose': 'Rose',
  'app_shell.appearance.colour_fixed':
    'The HappyVertical look keeps its own colours.',
  'app_shell.appearance.theme': 'Look',
  'app_shell.appearance.scheme': 'Light or dark',
  'app_shell.appearance.theme_label': 'Theme',
  'app_shell.appearance.mode_label': 'Mode',
  'app_shell.appearance.light': 'Light',
  'app_shell.appearance.dark': 'Dark',
  'app_shell.appearance.system': 'Match my computer',
  'app_shell.appearance.intro':
    'Pick a look. You can change it any time in Settings.',
  'app_shell.appearance.title': 'Appearance',
  'app_shell.appearance.density': 'Density',
  'app_shell.appearance.density_comfortable': 'Comfortable',
  'app_shell.appearance.density_compact': 'Compact',
  'app_shell.page.choose_a_look': 'Choose a look',
  'app_shell.welcome.continue': 'Continue',
  'app_shell.welcome.steps': 'Welcome steps',
  'app_shell.welcome.drop_zone_label': 'Spreadsheet drop zone',
  'app_shell.welcome.drop_a_spreadsheet':
    'Drop a spreadsheet here, or choose a file',
  'app_shell.welcome.drop_to_import': 'Drop to import',
  'app_shell.welcome.choose_file': 'Choose file',
  'app_shell.welcome.starting_import_file': 'Starting import for {name}',
  'app_shell.welcome.import_file_accepted': '{name} was accepted.',
  'app_shell.welcome.open_import': 'Open import',
  'app_shell.welcome.import_later':
    'You can import spreadsheets any time later, from Import workbook in the menu.',
  'app_shell.assistant_panel.setup.label': 'App setup',
  'app_shell.assistant_panel.setup.question': 'What would you like to build?',
  'app_shell.welcome.option_import_title': 'Import data',
  'app_shell.welcome.option_import_line':
    'Bring in a spreadsheet you already have.',
  'app_shell.welcome.option_template_title': 'Choose a template',
  'app_shell.welcome.option_template_line': 'Start from a ready-made app.',
  'app_shell.welcome.option_blank_title':
    'Start blank and chat with the assistant',
  'app_shell.welcome.option_blank_line':
    'Tell it what you need and it builds it with you.',
  'app_shell.welcome.need_ai':
    'Connect an AI first. Every way of starting uses the assistant.',
  'app_shell.welcome.go_connect': 'Connect an AI',
  'app_shell.welcome.options_label': 'Ways to start',
  'app_shell.welcome.template_intro': 'Pick a template to start from.',
  'app_shell.welcome.template_profiles_title': 'People and contacts',
  'app_shell.welcome.template_profiles_line':
    'Keep a list of the people and organizations you work with.',
  'app_shell.welcome.template_failed':
    'That template could not be applied. Try again.',
  'app_shell.welcome.skipped': 'skipped',
  'app_shell.templates.title': 'New from template',
  'app_shell.templates.intro':
    'Start from a ready-made set of lists. You can change anything afterwards by asking the assistant.',
  'app_shell.templates.creates': 'What this creates',
  'app_shell.templates.relationship': '{field} links to {target}.',
  'app_shell.templates.add': 'Add to my app',
  'app_shell.templates.adding': 'Adding…',
  'app_shell.templates.empty': 'No templates are available.',
  'app_shell.menu.new_from_template': 'New from template',
  'app_shell.welcome.step_start': 'How do you want to start',
  'app_shell.welcome.step_connect': 'Connect your AI',
  'app_shell.welcome.step_look': 'Choose a look',
  'app_shell.welcome.progress': 'Step {current} of {total}',
  'app_shell.related_records.empty': 'No {label} yet',
  'app_shell.related_records.empty_for': 'No {label} for {record} yet.',
  'app_shell.assistant_panel.repeated_step': '{label} (tried {count} times)',
  'app_shell.native.policy.sign_in': 'sign in first',
  'app_shell.native.policy.owner_only': 'only the owner can do this',
  'app_shell.native.policy.not_member': 'you are not a member of this app',
  'app_shell.native.report.missing': 'This report is no longer available.',
  'app_shell.native.report.owner_required':
    'Sign in as the owner to see this report.',
  'app_shell.native.report.failed': 'This report could not run. Try again.',
  'app_shell.native.setup.not_found': 'Not found',
  'app_shell.native.setup.setup_disabled': 'Local owner setup is disabled.',
  'app_shell.native.setup.setup_unavailable':
    'Local owner setup is available only from this device.',
  'app_shell.native.setup.setup_invalid_input':
    'Name, email, and a valid setup token are required.',
  'app_shell.native.setup.setup_invalid':
    'The setup invitation is invalid, expired, or already used. Reopen the desktop app, or run smrt app stop before smrt app recover, smrt app start, and smrt app open from the app folder.',
  'app_shell.native.setup.setup_conflict':
    'A workspace with the configured owner tenant slug already exists. Configure ownerTenant with another slug or adoptExisting.',

  'app_shell.access.origin_example': 'https://example.com',
  'app_shell.brand.application_title': 's-m-r-t app',
  'app_shell.approval_card.asked': 'Asked',
  'app_shell.approval_card.code_for': 'Code for',
  'app_shell.approval_card.deny': 'Deny',
  'app_shell.approval_card.kept_record': 'Kept record:',
  'app_shell.approval_card.records_removed': 'Records removed:',
  'app_shell.approval_card.review_again': 'Review again',
  'app_shell.approval_card.working': 'Working…',
  'app_shell.assistant_panel.and': 'and',
  'app_shell.assistant_panel.answer_in_review': 'Answer in Review',
  'app_shell.assistant_panel.apply': 'Apply',
  'app_shell.assistant_panel.apply_now': 'Apply now',
  'app_shell.assistant_panel.ask_me_to_build_or_change_something':
    'Ask the assistant',
  'app_shell.assistant_panel.assistant': 'Assistant',
  'app_shell.assistant_panel.conversation': 'Conversation',
  'app_shell.assistant_panel.could_not_apply_try_again':
    'Could not apply. Try again.',
  'app_shell.assistant_panel.could_not_send_your_answer':
    'Could not send your answer.',
  'app_shell.assistant_panel.did_not_work': 'did not work',
  'app_shell.assistant_panel.it_could_not_be_applied':
    'It could not be applied.',
  'app_shell.assistant_panel.message_the_assistant': 'Message the assistant',
  'app_shell.assistant_panel.more': 'more',
  'app_shell.assistant_panel.more_column': 'more column',
  'app_shell.assistant_panel.new_chat': 'New chat',
  'app_shell.assistant_panel.open_inference_settings':
    'Open Inference settings',
  'app_shell.assistant_panel.open_report': 'Open report',
  'app_shell.assistant_panel.review': 'Review',
  'app_shell.assistant_panel.send': 'Send',
  'app_shell.assistant_panel.show_less': 'Show less',
  'app_shell.assistant_panel.show_more': 'Show more',
  'app_shell.assistant_panel.something_didnt_work': "Something didn't work.",
  'app_shell.assistant_panel.something_went_wrong': 'Something went wrong.',
  'app_shell.assistant_panel.stop': 'Stop',
  'app_shell.assistant_panel.stopped': 'Stopped.',
  'app_shell.assistant_panel.tell_me_what_you_want_to_keep_track_of_or_what_to_change_in_your_app':
    'Tell me what you want to keep track of, or what to change in your app.',
  'app_shell.assistant_panel.the_assistant_is_off': 'The assistant is off.',
  'app_shell.assistant_panel.this_was_asked_earlier_approve_it_to_apply_it_now':
    'This was asked earlier. Approve it to apply it now.',
  'app_shell.assistant_panel.times': 'times.',
  'app_shell.assistant_panel.tried': 'Tried',
  'app_shell.assistant_panel.try_again': 'Try again',
  'app_shell.assistant_panel.waiting': 'waiting',
  'app_shell.assistant_panel.you': 'You:',
  'app_shell.change_card.a_change_to_your_app': 'A change to your app',
  'app_shell.change_card.add_a_choice': 'Add a choice',
  'app_shell.change_card.cancel': 'Cancel',
  'app_shell.change_card.checking': 'Checking…',
  'app_shell.change_card.comment': 'Comment',
  'app_shell.change_card.made_before_changes_waiting':
    'Made before changes waiting',
  'app_shell.change_card.put_it_back': 'Put it back',
  'app_shell.change_card.quick_edit': 'Quick edit',
  'app_shell.change_card.remove_this_change': 'Remove this change',
  'app_shell.change_card.remove_those_too': 'Remove those too',
  'app_shell.change_card.save': 'Save',
  'app_shell.change_card_extras.adds': 'Adds:',
  'app_shell.change_card_extras.an_option': 'an option',
  'app_shell.change_card_extras.assistant': 'Assistant',
  'app_shell.change_card_extras.cancel': 'Cancel',
  'app_shell.change_card_extras.changing_this': 'Changing this…',
  'app_shell.change_card_extras.comments_on_this_change':
    'Comments on this change',
  'app_shell.change_card_extras.send': 'Send',
  'app_shell.change_card_extras.tell_the_assistant_what_to_change':
    'Tell the assistant what to change',
  'app_shell.change_card_extras.you': 'You',
  'app_shell.change_card_extras.you_chose': 'You chose:',
  'app_shell.confirm_dialog.cancel': 'Cancel',
  'app_shell.confirm_dialog.working': 'Working…',
  'app_shell.field_input.choose': 'Choose…',
  'app_shell.field_input.json_for_example_a_1': 'JSON, for example {"a": 1}',
  'app_shell.field_input.none': 'None',
  'app_shell.field_input.not_found': '(not found)',
  'app_shell.field_input.required': '(required)',
  'app_shell.import_review.are_shown': 'are shown',
  'app_shell.import_review.column': ', column',
  'app_shell.import_review.detected': 'detected',
  'app_shell.import_review.expected': '· expected',
  'app_shell.import_review.findings': 'Findings',
  'app_shell.import_review.formulas_not_translated': 'Formulas not translated',
  'app_shell.import_review.found': '· found',
  'app_shell.import_review.loaded': 'loaded',
  'app_shell.import_review.matches_the_workbook': 'matches the workbook',
  'app_shell.import_review.not_yet_proven': 'not yet proven',
  'app_shell.import_review.of': 'of',
  'app_shell.import_review.reports': 'Reports',
  'app_shell.import_review.row_counts_and_source_column_checks_match_the_workbook':
    'Row counts and source column checks match the workbook.',
  'app_shell.import_review.rows': 'rows',
  'app_shell.import_review.rows_read': 'rows read ·',
  'app_shell.import_review.show_all': 'Show all',
  'app_shell.import_review.showing': 'Showing',
  'app_shell.import_review.skipped': 'skipped ·',
  'app_shell.import_review.the_first': '· The first',
  'app_shell.import_review.the_loaded_data_did_not_pass_every_check':
    'The loaded data did not pass every check.',
  'app_shell.import_review.these_fields_keep_the_workbooks_saved_results_they_will_not_recalculate_whe':
    'These fields keep the workbook’s saved results. They will not recalculate when you change a record.',
  'app_shell.import_review.totals_match': 'Totals match',
  'app_shell.import_review.totals_proof': 'Totals proof',
  'app_shell.import_review.up_to_20_examples_are_shown_for_each_check_table_and_field_each_example_inc':
    'Up to 20 examples are shown for each check, table and field. Each example includes the total count.',
  'app_shell.layout.applied_your_app_is_live': 'Applied. Your app is live',
  'app_shell.layout.assistant': 'Assistant',
  'app_shell.layout.skip_to_main': 'Skip to main content',
  'app_shell.layout.my_app': 'My app',
  'app_shell.layout.reconnecting_to_your_app': 'Reconnecting to your app…',
  'app_shell.layout.see_history': 'See History',
  'app_shell.layout.these_changes_were_different_when_you_last_looked_review_them_then_apply':
    'These changes were different when you last looked. Review them, then Apply.',
  'app_shell.layout.dictate_message': 'Dictate message',
  'app_shell.layout.local_dictation_unavailable':
    'Dictation unavailable: on-device recognition is unavailable for this language',
  'app_shell.layout.dictation_unavailable_browser':
    'Dictation unavailable: this browser does not support on-device dictation',
  'app_shell.layout.dictation_unavailable_pack':
    'Dictation unavailable: an on-device language pack is required',
  'app_shell.layout.dictation_unavailable_capture':
    'Dictation unavailable: no microphone could be opened',
  'app_shell.layout.dictation_unavailable_page':
    'Dictation unavailable: this page blocks on-device recognition',
  'app_shell.layout.microphone_access_denied':
    'Dictation unavailable: microphone access denied',
  'app_shell.layout.speak_replies': 'Speak replies',
  'app_shell.layout.local_playback_unavailable':
    'Speak replies unavailable: no on-device voice for this language',
  'app_shell.limit_notices.could_not_dismiss_try_again':
    'Could not dismiss. Try again.',
  'app_shell.limit_notices.dismiss': 'Dismiss',
  'app_shell.limit_notices.refused': 'Refused',
  'app_shell.limit_notices.requests_to_your_app_are_being_limited':
    'Requests to your app are being limited',
  'app_shell.limit_notices.your_app_reached_a_limit':
    'Your app reached a limit',
  'app_shell.limit_notices.your_plans_request_limit_is_used_up':
    'Your plan’s request limit is used up',
  'app_shell.method_runner.done': 'Done',
  'app_shell.method_runner.running': 'Running…',
  'app_shell.method_runner.saved': 'saved',
  'app_shell.method_runner.the_method_failed': 'The method failed.',
  'app_shell.page.a_cell_is_one_box_in_the_spreadsheet_the_default_is_250000_choose_a_whole_n':
    'A cell is one box in the spreadsheet. The default is 250,000. Choose a whole number from 1,000 to 2,000,000. The file size limit is 25 MB.',
  'app_shell.page.a_large_workbook_can_take_about_a_minute_to_import_reviewing_and_applying_a':
    'A large workbook can take about a minute to import. Reviewing and applying a large import can each take a while.',
  'app_shell.page.accept_public_submissions': 'Accept public submissions',
  'app_shell.page.add': 'Add',
  'app_shell.page.add_allowed_origin': 'Add allowed origin',
  'app_shell.page.add_origin': 'Add origin',
  'app_shell.page.advanced_finetune_the_api_provider_model_and_key_the_assistant_uses_when_yo':
    'Advanced. Fine-tune the API provider, model and key the assistant uses when you chose an API key. To pick what runs the assistant, use',
  'app_shell.page.all': 'All',
  'app_shell.page.all_reports': 'All reports',
  'app_shell.page.allow_submissions': 'Allow submissions',
  'app_shell.page.allowed_crosssite_origins': 'Allowed cross-site origins',
  'app_shell.page.allowed_to_read_public_records_or_submit_public_forms_without_a_session_coo':
    ') allowed to read public records or submit public forms without a session cookie. Leave empty for same-origin only.',
  'app_shell.page.applied_changes': 'Applied changes',
  'app_shell.page.applied_your_app_is_live': 'Applied. Your app is live',
  'app_shell.page.apply': 'Apply',
  'app_shell.page.approvals': 'Approvals',
  'app_shell.page.approved': 'Approved',
  'app_shell.page.ask_the_assistant_to_build_something_for_example_track_my_chores_with_a_due':
    'Ask the assistant to build something, for example “track my chores with a due date and who does them”. Your menu and forms appear here as it builds.',
  'app_shell.page.ask_the_assistant_to_make_or_change_a_report_run_a_report_here_to_see_the_l':
    'Ask the assistant to make or change a report. Run a report here to see the latest answers.',
  'app_shell.page.assistant': 'Assistant',
  'app_shell.page.assistant_settings': 'Assistant settings',
  'app_shell.page.back': 'Back',
  'app_shell.page.back_to_reports': 'Back to reports',
  'app_shell.page.back_to_the_welcome_steps': 'Back to the welcome steps',
  'app_shell.page.before_importing_a_workbook': 'before importing a workbook.',
  'app_shell.page.bring_an_excel_workbook_in_then_review_and_apply_it':
    'Bring an Excel workbook in, then review and apply it.',
  'app_shell.page.but_not_add_to_them_ask_the_owner_if_you_need_to':
    'but not add to them. Ask the owner if you need to.',
  'app_shell.page.calculated': 'calculated',
  'app_shell.page.cancel': 'Cancel',
  'app_shell.page.cancel_import': 'Cancel import',
  'app_shell.page.cannot_be_shared_publicly': 'Cannot be shared publicly.',
  'app_shell.page.cannot_be_undone': 'Cannot be undone',
  'app_shell.page.cant_apply_yet': "Can't apply yet",
  'app_shell.page.change': 'Change',
  'app_shell.page.change_to_your_app': 'Change to your app',
  'app_shell.page.change_waits': 'change waits',
  'app_shell.page.changes_discarded': 'Changes discarded.',
  'app_shell.page.changes_to_your_app_will_be_listed_here_and_you_can_undo_the_latest_one':
    'Changes to your app will be listed here, and you can undo the latest one.',
  'app_shell.page.changes_wait': 'changes wait',
  'app_shell.page.changes_waiting': 'Changes waiting',
  'app_shell.page.changes_waiting_in_the_order_they_were_made':
    'Changes waiting, in the order they were made',
  'app_shell.page.checking': 'Checking…',
  'app_shell.page.choose_a_workbook': 'Choose a workbook',
  'app_shell.page.choose_an_excel_workbook_saved_as_xlsx':
    'Choose an Excel workbook saved as .xlsx.',
  'app_shell.page.choose_the_maximum_workbook_size_in_cells':
    'Choose the maximum workbook size in cells.',
  'app_shell.page.choose_what_runs_the_assistant_claude_code_codex_or_an_api_key':
    'Choose what runs the assistant: Claude Code, Codex or an API key.',
  'app_shell.page.choose_what_runs_the_assistant':
    'Choose what runs the assistant.',
  'app_shell.page.choose_what_the_people_you_have_added_and_visitors_without_an_account_may_d':
    'Choose what the people you have added and visitors without an account may do with each kind of record. Everything starts closed. Deleting always waits for you.',
  'app_shell.page.choose_what_your_staff_and_public_visitors_may_see_or_submit_and_which_exte':
    'Choose what your staff and public visitors may see or submit, and which external websites may call public forms.',
  'app_shell.page.connect_an_ai_to_continue': 'Connect an AI to continue.',
  'app_shell.page.connect_your_ai': 'Connect your AI',
  'app_shell.page.correct_the_workbook_using_the_findings_below_then_choose_the_corrected_fil':
    'Correct the workbook using the findings below, then choose the corrected file.',
  'app_shell.page.could_not_change_this_report':
    'Could not change this report.',
  'app_shell.page.could_not_send_your_decision':
    'Could not send your decision.',
  'app_shell.page.could_not_undo': 'Could not undo.',
  'app_shell.page.current': 'Current',
  'app_shell.page.decided': 'Decided',
  'app_shell.page.denied': 'Denied',
  'app_shell.page.discard_all': 'Discard all',
  'app_shell.page.discard_import': 'Discard import',
  'app_shell.page.download_csv': 'Download CSV',
  'app_shell.page.download_the_rows_shown_as_csv':
    'Download the rows shown as CSV',
  'app_shell.page.drop_an_xlsx_workbook_here_or_choose_a_file':
    'Drop an .xlsx workbook here, or choose a file.',
  'app_shell.page.drop_your_workbook_here': 'Drop your workbook here',
  'app_shell.page.elapsed': 'elapsed',
  'app_shell.page.every_change_to_your_app_newest_first':
    'Every change to your app, newest first.',
  'app_shell.page.exact_website_origins_such_as':
    'Exact website origins (such as',
  'app_shell.page.fields': 'Fields',
  'app_shell.page.finetune_the_api_provider_model_and_key_the_assistant_uses_when_you_chose_a':
    'Fine-tune the API provider, model and key the assistant uses when you chose an API key.',
  'app_shell.page.fix_the_changes_marked_above_first':
    'Fix the changes marked above first.',
  'app_shell.page.for': 'for',
  'app_shell.page.for_you': 'for you',
  'app_shell.page.fresh': 'Fresh',
  'app_shell.page.from_a_spreadsheet': 'From a spreadsheet',
  'app_shell.page.from_this_computer': 'from this computer.',
  'app_shell.page.history': 'History',
  'app_shell.page.how_do_you_want_to_start': 'How do you want to start?',
  'app_shell.page.import': 'Import',
  'app_shell.page.import_a_workbook': 'Import a workbook',
  'app_shell.page.import_limit_saved': 'Import limit saved.',
  'app_shell.page.import_paused': 'Import paused',
  'app_shell.page.import_progress': 'Import progress',
  'app_shell.page.import_settings': 'Import settings',
  'app_shell.page.inference': 'Inference',
  'app_shell.page.inference_advanced': 'Inference (advanced)',
  'app_shell.page.inference_settings': 'Inference · Settings',
  'app_shell.page.its_saved_data_was_cleaned_up_so_going_back_past_this_change_is_no_longer_p':
    'Its saved data was cleaned up, so going back past this change is no longer possible.',
  'app_shell.page.load_an_excel_workbook_check_the_proof_then_review_and_apply_it_in_one_step':
    'Load an Excel workbook. Check the proof, then review and apply it in one step.',
  'app_shell.page.maximum_cells_in_a_workbook': 'Maximum cells in a workbook',
  'app_shell.page.my_app': 'My app',
  'app_shell.page.needs_a_look': '· needs a look',
  'app_shell.page.new': 'New',
  'app_shell.page.next': 'Next',
  'app_shell.page.no_changes_yet': 'No changes yet',
  'app_shell.page.no_external_origins_allowed_sameorigin_only':
    'No external origins allowed (same-origin only).',
  'app_shell.page.no_reports_yet_ask_the_assistant_for_a_total_or_a_breakdown':
    'No reports yet. Ask the assistant for a total or a breakdown.',
  'app_shell.page.nothing_has_been_shared_with_you_yet':
    'Nothing has been shared with you yet.',
  'app_shell.page.nothing_is_waiting_for_a_decision':
    'Nothing is waiting for a decision.',
  'app_shell.page.nothing_waiting': 'Nothing waiting',
  'app_shell.page.of_2': 'of 2',
  'app_shell.page.of_these_changes_will_be_taken_back_together_records_you_added_or_edited_si':
    'of these changes will be taken back together. Records you added or edited since stay as they are, and anything the changes set aside comes back.',
  'app_shell.page.only_the_owner_of_this_app_can_see_its_data':
    'Only the owner of this app can see its data.',
  'app_shell.page.open_this_app_from_your_desktop_app_to_sign_in_on_a_first_run':
    'Open this app from your desktop app to sign in. On a first run,',
  'app_shell.page.pause_import': 'Pause import',
  'app_shell.page.pick_one_to_get_started': 'Pick one to get started.',
  'app_shell.page.preparing_the_import': 'Preparing the import',
  'app_shell.page.public_guest_access': 'Public (guest) access',
  'app_shell.page.public_guest_access_runs_only_on_a_hosted_cloud_workspace_with_postgresql_r':
    'Public guest access runs only on a hosted cloud workspace with PostgreSQL row-level security and a workspace domain. On this workspace, anonymous requests stay closed.',
  'app_shell.page.put_back': 'Put back',
  'app_shell.page.put_it_back': 'Put it back.',
  'app_shell.page.put_them_back': 'Put them back (',
  'app_shell.page.quit_and_reopen_the_app': 'Quit and reopen the app',
  'app_shell.page.quit_and_reopen_the_app_to_sign_back_in':
    'Quit and reopen the app to sign back in.',
  'app_shell.page.reading_the_workbook': 'Reading the workbook',
  'app_shell.page.ready': 'Ready',
  'app_shell.page.rebuilding_your_changes_a_large_import_can_take_a_minute':
    'Rebuilding your changes. A large import can take a minute.',
  'app_shell.page.records': 'Records',
  'app_shell.page.remove': 'Remove',
  'app_shell.page.remove_report': 'Remove report',
  'app_shell.page.remove_the_saved_report_definition_the_source_records_stay_in_your_app':
    'Remove the saved report definition? The source records stay in your app.',
  'app_shell.page.remove_this_report': 'Remove this report?',
  'app_shell.page.removed': 'Removed:',
  'app_shell.page.removed_changes': 'Removed changes',
  'app_shell.page.removed_model': 'Removed model',
  'app_shell.page.removed_those_too': 'Removed those too.',
  'app_shell.page.rename': 'Rename',
  'app_shell.page.report_label': 'Report label',
  'app_shell.page.reports': 'Reports',
  'app_shell.page.required': '(required)',
  'app_shell.page.resume_import': 'Resume import',
  'app_shell.page.review': 'Review',
  'app_shell.page.review_it_on_the_approvals_page':
    'Review it on the approvals page',
  'app_shell.page.review_the_change': 'Review the change',
  'app_shell.page.review_them': 'Review them',
  'app_shell.page.risky_changes_wait_here_until_you_decide':
    'Risky changes wait here until you decide.',
  'app_shell.page.run_again': 'Run again',
  'app_shell.page.run_report': 'Run report',
  'app_shell.page.run_the_welcome_steps_again': 'Run the welcome steps again',
  'app_shell.page.save_import_limit': 'Save import limit',
  'app_shell.page.save_label': 'Save label',
  'app_shell.page.saved': 'Saved.',
  'app_shell.page.see': 'See',
  'app_shell.page.see_history': 'See History',
  'app_shell.page.see_the_waiting_changes': 'See the waiting changes',
  'app_shell.page.set_up_the_owner': 'set up the owner',
  'app_shell.page.set_up_your_local_application':
    'Set up your local application',
  'app_shell.page.settings': 'Settings',
  'app_shell.page.shares_its_table_with_another_kind_of_record_so_it_cannot_be_shared':
    'Shares its table with another kind of record, so it cannot be shared.',
  'app_shell.page.show_all': 'Show all',
  'app_shell.page.showing': 'Showing',
  'app_shell.page.sign_in': 'Sign in',
  'app_shell.page.signin_is_not_set_up_for_this_app_yet':
    'Sign-in is not set up for this app yet.',
  'app_shell.page.skip_for_now': 'Skip for now',
  'app_shell.page.something_went_wrong': 'Something went wrong.',
  'app_shell.page.something_went_wrong_try_again':
    'Something went wrong. Try again.',
  'app_shell.page.source': 'Source:',
  'app_shell.page.staff_access': 'Staff access',
  'app_shell.page.staff_public_access': 'Staff & public access',
  'app_shell.page.start': 'Start',
  'app_shell.page.start_with_an_empty_app_tell_the_assistant_what_to_build':
    'Start with an empty app. Tell the assistant what to build.',
  'app_shell.page.starting': 'Starting…',
  'app_shell.page.starting_point': 'Starting point',
  'app_shell.page.step': 'Step',
  'app_shell.page.still_working': 'Still working ·',
  'app_shell.page.that_signin_did_not_work_try_again':
    'That sign-in did not work. Try again.',
  'app_shell.page.the_assistant_builds_and_changes_your_app_for_you_it_runs_on_your_own_api_k':
    'The assistant builds and changes your app for you. It runs on your own API key.',
  'app_shell.page.the_assistant_builds_and_changes_your_app_for_you_it_runs_on_your_own_claud':
    'The assistant builds and changes your app for you. It runs on your own Claude Code, or on your ChatGPT plan.',
  'app_shell.page.the_assistant_could_not_work_out_a_plan_for_this_workbook_your_workbook_is_':
    'The assistant could not work out a plan for this workbook. Your workbook is saved.',
  'app_shell.page.the_assistant_runs_on_your_own_api_key':
    'The assistant runs on your own API key.',
  'app_shell.page.the_change_was_approved_but_could_not_be_applied':
    'The change was approved but could not be applied.',
  'app_shell.page.the_change_was_not_saved': 'The change was not saved.',
  'app_shell.page.the_change_was_refused': 'The change was refused.',
  'app_shell.page.the_csv_has_only_the_rows_shown_here_not_every_matching_record':
    'The CSV has only the rows shown here, not every matching record.',
  'app_shell.page.the_desktop_app_signs_you_in_on_its_own_if_you_see_this_page_quit_the_app_a':
    'The desktop app signs you in on its own. If you see this page, quit the app and open it again.',
  'app_shell.page.the_import': 'the import',
  'app_shell.page.the_import_could_not_be_applied_try_again':
    'The import could not be applied. Try again.',
  'app_shell.page.the_import_could_not_be_changed':
    'The import could not be changed.',
  'app_shell.page.the_import_could_not_finish': 'The import could not finish',
  'app_shell.page.the_import_could_not_start': 'The import could not start.',
  'app_shell.page.the_import_could_not_start_please_try_again':
    'The import could not start. Please try again.',
  'app_shell.page.the_import_status_could_not_be_read':
    'The import status could not be read.',
  'app_shell.page.the_import_status_could_not_be_read_check_your_connection_and_refresh':
    'The import status could not be read. Check your connection and refresh.',
  'app_shell.page.the_origin_was_not_removed': 'The origin was not removed.',
  'app_shell.page.the_origin_was_not_saved': 'The origin was not saved.',
  'app_shell.page.the_probe_failed': 'The probe failed.',
  'app_shell.page.the_selected_change': 'the selected change',
  'app_shell.page.the_setting_could_not_be_saved':
    'The setting could not be saved.',
  'app_shell.page.the_setting_could_not_be_saved_please_try_again':
    'The setting could not be saved. Please try again.',
  'app_shell.page.the_workbook_passed_its_proof_review_it_then_apply_it_in_one_step':
    'The workbook passed its proof. Review it, then apply it in one step.',
  'app_shell.page.these_changes_were_different_when_you_last_looked_review_them_again_then_ap':
    'These changes were different when you last looked. Review them again, then Apply.',
  'app_shell.page.things_set_up_for_you_they_are_not_in_your_app_until_you_click_apply':
    'Things set up for you. They are not in your app until you click Apply.',
  'app_shell.page.this_import_reached_its_time_or_work_limit_resume_to_give_it_more_time_and_':
    'This import reached its time or work limit. Resume to give it more time and continue, or discard it and try a smaller workbook.',
  'app_shell.page.this_request_no_longer_exists':
    'This request no longer exists.',
  'app_shell.page.this_workbook_is_larger_than_25_mb_save_a_smaller_workbook_and_try_again':
    'This workbook is larger than 25 MB. Save a smaller workbook and try again.',
  'app_shell.page.try_again': 'Try again',
  'app_shell.page.undo': 'Undo',
  'app_shell.page.undo_these_changes': 'Undo these changes',
  'app_shell.page.undo_this_change': 'Undo this change',
  'app_shell.page.undone_records_you_added_since_are_kept_and_anything_the_changes_set_aside_':
    'Undone. Records you added since are kept, and anything the changes set aside is back.',
  'app_shell.page.up_to_25_mb_change_the_cell_limit_in':
    'Up to 25 MB. Change the cell limit in',
  'app_shell.page.visible_to_the_public': 'Visible to the public',
  'app_shell.page.visitors_without_an_account_can_never_edit_or_delete_records_public_submiss':
    'Visitors without an account can never edit or delete records. Public submissions only write the fields you pick and never return existing records.',
  'app_shell.page.waiting_apply_or_discard': 'waiting. Apply or discard',
  'app_shell.page.waiting_for_you': 'Waiting for you',
  'app_shell.page.waiting_for_your_approval': 'Waiting for your approval.',
  'app_shell.page.waiting_for_your_approval_before_this_is_undone':
    'Waiting for your approval before this is undone.',
  'app_shell.page.welcome': 'Welcome',
  'app_shell.page.what_will_change': 'What will change',
  'app_shell.page.whether_the_change_was_applied_is_not_known_yet_reopen_the_app_and_check':
    'Whether the change was applied is not known yet; reopen the app and check.',
  'app_shell.page.will_be_taken_back_and_your_app_returns_to_the_version_before_it_later_chan':
    'will be taken back and your app returns to the version before it. Later changes are also taken back. Archived data is restored.',
  'app_shell.page.workbook_drop_zone': 'Workbook drop zone',
  'app_shell.page.you_are_signed_out': 'You are signed out.',
  'app_shell.page.you_can_look_at': 'You can look at',
  'app_shell.page.you_have': 'You have',
  'app_shell.page.your_ai_engine': 'Your AI engine',
  'app_shell.page.your_app_has_nothing_to_share_yet':
    'Your app has nothing to share yet.',
  'app_shell.page.your_app_is_as_you_left_it': 'Your app is as you left it.',
  'app_shell.page.your_app_is_empty': 'Your app is empty',
  'app_shell.page.your_changes_are_back': 'Your changes are back.',
  'app_shell.page.your_data': 'Your data',
  'app_shell.page.your_progress_is_saved_resume_to_continue':
    'Your progress is saved. Resume to continue.',
  'app_shell.record_form.actions': 'Actions',
  'app_shell.record_form.ask_to_delete': 'Ask to delete',
  'app_shell.record_form.available_after_saving': '· Available after saving.',
  'app_shell.record_form.back_to_list': 'Back to list',
  'app_shell.record_form.calculated': 'calculated',
  'app_shell.record_form.cancel': 'Cancel',
  'app_shell.record_form.could_not_delete': 'Could not delete.',
  'app_shell.record_form.could_not_save': 'Could not save.',
  'app_shell.record_dictation.settings': 'On-device dictation',
  'app_shell.record_dictation.choose_fields':
    'Choose the fields where you want to hold to speak.',
  'app_shell.record_dictation.download':
    'Download on-device speech pack ({language})',
  'app_shell.record_dictation.downloading':
    'Downloading the on-device speech pack…',
  'app_shell.record_dictation.download_failed':
    'The speech pack could not be downloaded. You can try again or type.',
  'app_shell.record_form.create': 'Create',
  'app_shell.record_form.delete': 'Delete',
  'app_shell.record_form.edit': 'Edit',
  'app_shell.record_form.fix_the_highlighted_fields':
    'Fix the highlighted fields.',
  'app_shell.record_form.from_the_draft_your_live_record_stays_unchanged':
    'from the draft? Your live record stays unchanged.',
  'app_shell.record_form.nothing_is_deleted_yet': '. Nothing is deleted yet.',
  'app_shell.record_form.review_it_on_the_approvals_page':
    'Review it on the Approvals page',
  'app_shell.record_form.save_changes': 'Save changes',
  'app_shell.record_form.saved': 'Saved.',
  'app_shell.record_form.saving': 'Saving…',
  'app_shell.record_form.this_model_has_no_fields_yet_ask_the_assistant_to_add_some':
    'This model has no fields yet. Ask the assistant to add some.',
  'app_shell.record_form.waiting_for_your_approval':
    'Waiting for your approval:',
  'app_shell.record_form.will_not_be_deleted_right_away_the_request_goes_to_your_approvals_page_and_':
    'will not be deleted right away. The request goes to your Approvals page and the record stays until you approve it.',
  'app_shell.record_list.actions': 'Actions',
  'app_shell.record_list.add_the_first_one_to_get_started':
    'Add the first one to get started.',
  'app_shell.record_list.ask_to_delete': 'Ask to delete',
  'app_shell.record_list.could_not_delete': 'Could not delete.',
  'app_shell.record_list.delete': 'Delete',
  'app_shell.record_list.items': 'Items',
  'app_shell.record_list.more_items': '+ more',
  'app_shell.record_list.bag_one': '{count} bag',
  'app_shell.record_list.bag_other': '{count} bags',
  'app_shell.record_list.bunch_one': '{count} bunch',
  'app_shell.record_list.bunch_other': '{count} bunches',
  'app_shell.record_list.dozen_one': '{count} dozen',
  'app_shell.record_list.dozen_other': '{count} dozen',
  'app_shell.record_list.head_one': '{count} head',
  'app_shell.record_list.head_other': '{count} heads',
  'app_shell.record_list.each_one': '{count} each',
  'app_shell.record_list.each_other': '{count} each',
  'app_shell.record_list.more_item_count': '+{count} more',
  'app_shell.record_search.by_field': 'Search by {field}',
  'app_shell.record_list.parent_entry': 'Add items from the parent record.',
  'app_shell.record_list.edit': 'Edit',
  'app_shell.record_list.view': 'View',
  'app_shell.record_list.from_the_draft_your_live_record_stays_unchanged':
    'from the draft? Your live record stays unchanged.',
  'app_shell.record_list.new': 'New',
  'app_shell.record_list.newest_first': 'newest first',
  'app_shell.record_list.no': 'No',
  'app_shell.record_list.nothing_is_deleted_yet': '. Nothing is deleted yet.',
  'app_shell.record_list.review_it_on_the_approvals_page':
    'Review it on the Approvals page',
  'app_shell.record_list.waiting_for_your_approval':
    'Waiting for your approval:',
  'app_shell.record_list.will_not_be_deleted_right_away_the_request_goes_to_your_approvals_page_and_':
    'will not be deleted right away. The request goes to your Approvals page and the record stays until you approve it.',
  'app_shell.record_list.yet': 'yet',
  'app_shell.related_records.add': 'Add',
  'app_shell.related_records.for': 'for',
  'app_shell.related_records.more': 'More',
  'app_shell.related_records.no': 'No',
  'app_shell.related_records.of': 'of',
  'app_shell.related_records.related_records': 'Related records',
  'app_shell.related_records.see_all': 'See all',
  'app_shell.related_records.showing': 'Showing',
  'app_shell.related_records.yet': 'yet',
  'app_shell.approvals.whole_numbers_2b3ec6': 'whole numbers',
  'app_shell.approvals.structured_data_e808e4': 'structured data',
  'app_shell.approvals.the_selected_type_037f75': 'the selected type',
  'app_shell.approvals.delete_record_ca3ee2': 'Delete record',
  'app_shell.approvals.run_action_6df427': 'Run action',
  'app_shell.approvals.in_935a17': ' in {value1}',
  'app_shell.approvals.the_field_0a59e3': 'the field',
  'app_shell.approvals.the_selected_record_ed63d0': 'the selected record',
  'app_shell.approvals.merges_in_into_the_kept_record_7bd6ba':
    'Merges {value1} in {model} into the kept record.',
  'app_shell.approvals.in_will_point_to_the_kept_record_96db08':
    '{value1} in {value2} will point to the kept record.',
  'app_shell.approvals.removes_in_total_6fb9e8': 'Removes {value1} in total.',
  'app_shell.approvals.the_merged_records_are_removed_undo_restores_them_until_old_archives_a_5066f0':
    'The merged records are removed. Undo restores them until old archives are cleaned up. Later edits can prevent undo.',
  'app_shell.approvals.turns_in_into_links_to_526b13':
    'Turns {field} in {model} into links to {value3}.',
  'app_shell.approvals.will_be_linked_created_and_matched_f902cd':
    '{value1} will be linked: {value2} created and {value3} matched.',
  'app_shell.approvals.combined_by_normalization_undo_restores_the_original_values_until_old__ecadbc':
    '{value1}; {value2} combined by normalization. Undo restores the original values until old archives are cleaned up.',
  'app_shell.approvals.loads_records_into_inserted_updated_unchanged_rejected_ec8867':
    'Loads records into {model}: {value2} inserted, {value3} updated, {value4} unchanged, {value5} rejected.',
  'app_shell.approvals.updates_overwrite_stored_values_undo_restores_the_originals_until_old__cf95da':
    'Updates overwrite stored values. Undo restores the originals until old archives are cleaned up. Later edits can prevent undo.',
  'app_shell.approvals.undo_removes_the_loaded_records_until_old_archives_are_cleaned_up_late_c71e1e':
    'Undo removes the loaded records until old archives are cleaned up. Later edits can prevent undo.',
  'app_shell.approvals.removes_the_calculation_from_in_f87c1c':
    'Removes the calculation from {field} in {model}{value3}.',
  'app_shell.approvals.current_future_edits_can_set_this_field_directly_58739f':
    '{value1} {value2} current {value3}. Future edits can set this field directly.',
  'app_shell.approvals.undo_restores_the_calculation_until_old_archives_are_cleaned_up_195f36':
    'Undo restores the calculation until old archives are cleaned up.',
  'app_shell.approvals.changes_the_calculation_for_in_from_to_e7ead8':
    'Changes the calculation for {field} in {model} from {value3} to {value4}.',
  'app_shell.approvals.calculates_in_41b403':
    'Calculates {field} in {model}{value3}.',
  'app_shell.approvals.will_be_recalculated_10af58':
    '{value1} will be recalculated.',
  'app_shell.approvals.will_be_overwritten_with_calculated_values_10cf46':
    '{value1} will be overwritten with calculated values.',
  'app_shell.approvals.future_edits_cannot_set_this_field_directly_undo_restores_the_previous_2ea21c':
    'Future edits cannot set this field directly. Undo restores the previous calculation until old archives are cleaned up.',
  'app_shell.approvals.future_edits_cannot_set_this_field_directly_undo_restores_the_original_c26b52':
    'Future edits cannot set this field directly. Undo restores the original values until old archives are cleaned up.',
  'app_shell.approvals.removes_from_ffc204': 'Removes {field} from {model}.',
  'app_shell.approvals.will_be_archived_undo_restores_until_old_archives_are_cleaned_up_cf6740':
    '{value1} will be archived. Undo restores {value2} until old archives are cleaned up.',
  'app_shell.approvals.removes_the_model_a4d0a3': 'Removes the model {model}.',
  'app_shell.approvals.will_be_moved_aside_undo_restores_until_old_archives_are_cleaned_up_56c427':
    '{value1} will be moved aside. Undo restores {value2} until old archives are cleaned up.',
  'app_shell.approvals.changes_in_from_to_81dca9':
    'Changes {field} in {model} from {value3} to {value4}.',
  'app_shell.approvals.a_value_cleanly_94b98d':
    '{value1} {value2} a value; {value3} {value4} cleanly.',
  'app_shell.approvals.cannot_convert_and_will_become_empty_the_originals_are_archived_so_und_317a8f':
    '{value1} cannot convert and will become empty. The originals are archived so undo restores them.',
  'app_shell.approvals.adds_code_to_94aaff': 'Adds {value1} code to {model}.',
  'app_shell.approvals.it_runs_in_a_sandbox_and_can_only_propose_changes_to_your_records_read_c9b5e8':
    'It runs in a sandbox and can only propose changes to your records. Read it before you approve.',
  'app_shell.approvals.in_abf9a3': '{value1} in {model}',
  'app_shell.approvals.can_no_longer_be_undone_228160':
    '{value1} can no longer be undone.',
  'app_shell.approvals.and_will_be_deleted_for_good_eaae37':
    '{value1} and {value2} will be deleted for good.',
  'app_shell.approvals.builds_the_app_from_a_template_b4effa':
    'Builds the app from a template: {value1}, {value2}, {value3}.',
  'app_shell.approvals.the_template_carries_code_that_will_run_on_your_data_read_all_of_it_be_d4afcb':
    'The template carries code that will run on your data. Read all of it before you approve.',
  'app_shell.approvals.in_42fb97': '{value1} in {value2}{value3}',
  'app_shell.approvals.the_model_36cc7e': 'the model',
  'app_shell.approvals.undoes_the_load_in_removes_and_restores_other_fields_keep_later_edits_5a51ef':
    'Undoes the load in {model}: removes {value2} and restores {value3}. Other fields keep later edits.',
  'app_shell.approvals.undoes_the_merge_in_recreates_and_points_back_to_those_records_43e58e':
    'Undoes the merge in {model}: recreates {value2} and points {value3} back to those records.',
  'app_shell.approvals.undoes_the_extraction_of_in_restores_and_removes_6197f9':
    'Undoes the extraction of {field} in {model}: restores {value3} and removes {value4}.',
  'app_shell.approvals.restores_the_previous_calculation_for_in_afd4c5':
    'Restores the previous calculation for {field} in {model}.',
  'app_shell.approvals.removes_the_calculation_for_in_and_restores_d3fbb7':
    'Removes the calculation for {field} in {model} and restores {value3}.',
  'app_shell.approvals.undoes_the_type_change_for_in_restores_values_written_since_the_type_c_42a327':
    'Undoes the type change for {field} in {model}: restores {value3}. Values written since the type change can be overwritten.',
  'app_shell.approvals.undoes_the_selected_change_d3ed50':
    'Undoes the selected change.',
  'app_shell.approvals.undo_checks_again_and_refuses_conflicts_that_would_discard_later_edits_9cfd53':
    'Undo checks again and refuses conflicts that would discard later edits.',
  'app_shell.approvals.publishes_b4fd51': 'Publishes “{value1}”.',
  'app_shell.approvals.this_approval_is_pinned_to_the_reviewed_changes_draft_records_are_thro_fb701a':
    'This approval is pinned to the reviewed changes. Draft records are thrown away.',
  'app_shell.approvals.discards_and_its_test_records_your_live_app_stays_unchanged_193682':
    'Discards “{value1}” and its test records. Your live app stays unchanged.',
  'app_shell.approvals.deletes_this_cannot_be_undone_from_history_6056dd':
    'Deletes {value1}. This cannot be undone from History.',
  'app_shell.approvals.deletes_e8e430': 'Deletes {value1}{value2}',
  'app_shell.approvals.runs_83ea03': 'Runs {value1}{value2}',
  'app_shell.approvals.this_cannot_be_undone_from_history_5c0edb':
    '{kind}. This cannot be undone from History.',
  'app_shell.approvals.deletes_this_cannot_be_undone_from_history_d80115':
    'Deletes {value1}{value2}. This cannot be undone from History.',
  'app_shell.approvals.runs_the_selected_request_e657ad':
    'Runs the selected request.',
  'app_shell.approvals.approved_87b42e': 'Approved',
  'app_shell.approvals.denied_da404d': 'Denied',
  'app_shell.approvals.failed_031a8f': 'Failed',
  'app_shell.approvals.outcome_unknown_164557': 'Outcome unknown',
  'app_shell.approvals.waiting_6e293a': 'Waiting',
  'app_shell.approvals.whether_this_was_applied_is_not_known_yet_reopen_the_app_and_check_bef_096e8d':
    'Whether this was applied is not known yet. Reopen the app and check before asking again.',
  'app_shell.changes.waiting_2395f7': '{value1} waiting',
  'app_shell.changes.needs_a_look_7c7e1f': '{waiting} · needs a look',
  'app_shell.changes.needs_a_look_5ce96f': 'Needs a look',
  'app_shell.changes.waiting_15c46d': '{count} waiting',
  'app_shell.changes.needs_a_look_review_e3ead4':
    '{waiting}. Needs a look. Review.',
  'app_shell.changes.checking_review_c90978': '{waiting}. Checking. Review.',
  'app_shell.changes.review_2ed2e4': '{waiting}. Review.',
  'app_shell.changes.name_dcd1d5': 'Name',
  'app_shell.changes.choices_2f75b6': 'Choices',
  'app_shell.changes.choices_93e9b7': '{label} choices',
  'app_shell.changes.no_existing_records_are_replaced_6d57d2':
    'No existing records are replaced',
  'app_shell.changes.replaced_8219d8': '{value1} replaced',
  'app_shell.changes.kept_aside_so_undo_can_bring_them_back_7eb7e4':
    '{value1} kept aside so Undo can bring them back',
  'app_shell.changes.imported_from_your_workbook_a0d96a':
    'Imported from your workbook',
  'app_shell.changes.changes_bbd4b6': 'Changes',
  'app_shell.changes.cant_apply_yet_923996': "Can't apply yet",
  'app_shell.changes.checking_your_changes_05dedc': 'Checking your changes…',
  'app_shell.changes.these_changes_are_not_ready_to_apply_yet_454ddf':
    'These changes are not ready to apply yet.',
  'app_shell.changes.apply_or_discard_your_first_e57d9b':
    'Apply or discard your {value1} first.',
  'app_shell.changes.a_change_207f6b': 'A change',
  'app_shell.command_summary.the_selected_report_79487f': 'the selected report',
  'app_shell.command_summary.add_model_99b940': 'Add model: {value1}',
  'app_shell.command_summary.remove_model_246b40': 'Remove model: {modelName}',
  'app_shell.command_summary.add_field_in_a8bbe2':
    'Add field: {value1} in {modelName}',
  'app_shell.command_summary.remove_field_in_d5e6ac':
    'Remove field: {fieldName} in {modelName}',
  'app_shell.command_summary.hide_field_in_f1c71b':
    'Hide field: {fieldName} in {modelName}',
  'app_shell.command_summary.change_field_link_in_5355bf':
    'Change field link: {from} in {modelName}',
  'app_shell.command_summary.rename_field_to_in_61ad8f':
    'Rename field {from} to {to} in {modelName}',
  'app_shell.command_summary.change_field_type_in_460ceb':
    'Change field type: {fieldName} in {modelName}',
  'app_shell.command_summary.calculation_in_daa6d1':
    '{value1} calculation: {fieldName} in {modelName}{value4}',
  'app_shell.command_summary.load_into_53a34c':
    'Load {value1} into {modelName}',
  'app_shell.command_summary.merge_in_ef679e': 'Merge {value1} in {modelName}',
  'app_shell.command_summary.make_linked_records_from_in_e6c210':
    'Make linked records from {fieldName} in {modelName}',
  'app_shell.command_summary.report_6265f8': '{value1} report: {reportName}',
  'app_shell.command_summary.change_report_link_c97a92':
    'Change report link: {reportName}',
  'app_shell.command_summary.remove_report_5fdab4':
    'Remove report: {reportName}',
  'app_shell.command_summary.change_code_in_d53f7e':
    'Change code in {modelName}',
  'app_shell.command_summary.add_code_to_860a93': 'Add code to {modelName}',
  'app_shell.command_summary.enable_recipe_af7384': 'Enable recipe: {value1}',
  'app_shell.command_summary.import_app_template_a5ade0': 'Import app template',
  'app_shell.command_summary.export_app_template_fa91a1': 'Export app template',
  'app_shell.command_summary.clean_up_older_changes_86ec84':
    'Clean up older changes',
  'app_shell.command_summary.undo_changes_ba0624': 'Undo changes',
  'app_shell.command_summary.undo_the_latest_change_4a32e3':
    'Undo the latest change',
  'app_shell.command_summary.load_into_e581f5': 'load into',
  'app_shell.command_summary.merge_in_8cca1f': 'merge in',
  'app_shell.command_summary.linked_records_in_319a27': 'linked records in',
  'app_shell.command_summary.calculation_in_9fec51': 'calculation in',
  'app_shell.command_summary.field_type_change_in_4871e1':
    'field type change in',
  'app_shell.command_summary.change_in_9dbb0f': 'change in',
  'app_shell.command_summary.undo_d515e3': 'Undo: {action} {value2}',
  'app_shell.command_summary.change_your_app_e0964b': 'Change your app',
  'app_shell.command_summary.undo_76898b': 'Undo: {value1}{value2}',
  'app_shell.command_summary.change_code_in_7e1805': 'Change code in {value1}',
  'app_shell.command_summary.new_app_747f14': 'New app',
  'app_shell.command_summary.publish_draft_b59a5e': 'Publish draft',
  'app_shell.command_summary.added_6b02e0': 'Added',
  'app_shell.command_summary.removed_4118fb': 'Removed',
  'app_shell.command_summary.changed_2a6141': 'Changed',
  'app_shell.command_summary.hid_9f28b6': 'Hid',
  'app_shell.command_summary.renamed_05487a': 'Renamed',
  'app_shell.command_summary.loaded_d01476': 'Loaded',
  'app_shell.command_summary.merged_bd0a06': 'Merged',
  'app_shell.command_summary.a_field_to_04cf34':
    '{value1} a {value2} field to {value3}',
  'app_shell.command_summary.the_field_in_1a5143':
    '{value1} the {value2} field in {value3}',
  'app_shell.command_summary.set_up_38331c': 'Set up {value1}',
  'app_shell.command_summary.add_9fd728': 'Add',
  'app_shell.fields.this_field_is_required_6876f1': 'This field is required',
  'app_shell.fields.choose_one_of_the_listed_options_6c26c9':
    'Choose one of the listed options',
  'app_shell.fields.enter_a_number_8bc122': 'Enter a number',
  'app_shell.fields.enter_a_whole_number_fe2bee': 'Enter a whole number',
  'app_shell.fields.enter_an_amount_like_29f5d4':
    'Enter an amount like {value1}',
  'app_shell.fields.enter_valid_json_1b5c15': 'Enter valid JSON',
  'app_shell.publish.in_c5b318': '{value1} in {value2}',
  'app_shell.publish.rename_field_in_1ba12c':
    'Rename field {from}{value2} in {value3}.',
  'app_shell.publish.undo_history_saved_ad5a91': 'undo history saved',
  'app_shell.publish.archived_values_a7ce61':
    'Archived values: {value1}{value2}.',
  'app_shell.publish.archived_tables_f302cc':
    'Archived tables: {value1}{value2}.',
  'app_shell.publish.change_calculated_as_b7dd88':
    'Change {value1}: calculated as {value2}.',
  'app_shell.publish.change_remove_calculation_use_values_62fddf':
    'Change {value1}: remove calculation; use {value2} values.',
  'app_shell.publish.change_to_2a937d':
    'Change {value1}: {value2} to {value3}.',
  'app_shell.publish.add_field_0534b9': 'Add field {value1}{value2}.',
  'app_shell.publish.load_records_into_inserted_updated_unchanged_rejected_b4bb42':
    'Load records into {model} ({value2}): {value3} inserted, {value4} updated, {value5} unchanged, {value6} rejected.',
  'app_shell.publish.extract_from_records_distinct_values_folded_created_matched_cbc4f1':
    'Extract from {model}: {value2} records, {value3} distinct values, {value4} folded, {value5} created, {value6} matched.',
  'app_shell.publish.in_44c095': '{count} {value2} in {value3}',
  'app_shell.publish.merge_in_references_repointed_eb735b':
    'Merge {value1} {value2} in {model}; references repointed ({references}).',
  'app_shell.publish.added_421e1f': '{value1} added',
  'app_shell.publish.updated_d8d2f0': '{value1} updated',
  'app_shell.publish.unchanged_bbbd95': '{value1} unchanged',
  'app_shell.publish.skipped_9dc024': '{value1} skipped',
  'app_shell.publish.added_6b02e0': 'Added',
  'app_shell.publish.removed_4118fb': 'Removed',
  'app_shell.publish.changed_2a6141': 'Changed',
  'app_shell.publish.archived_bdb865': 'Archived',
  'app_shell.publish.no_other_changes_635a8e': 'No other changes.',
  'app_shell.publish.no_changes_to_publish_01985e': 'No changes to publish.',
  'app_shell.publish.nothing_f54497': 'Nothing {value1}.',
  'app_shell.publish.models_added_fields_added_e9d2bb':
    'Models added: {value1}. Fields added: {added}.',
  'app_shell.publish.models_removed_fields_removed_228649':
    'Models removed: {value1}. Fields removed: {removed}.',
  'app_shell.publish.add_model_54ee56': 'Add model {value1}.',
  'app_shell.publish.add_recipe_847804': 'Add recipe {value1}.',
  'app_shell.publish.remove_model_b291a4': 'Remove model {value1}.',
  'app_shell.publish.remove_recipe_518169': 'Remove recipe {value1}.',
  'app_shell.publish.remove_field_726486': 'Remove field {value1}.',
  'app_shell.publish.add_method_e1b848': 'Add method {value1}.',
  'app_shell.publish.change_method_d1e67e': 'Change method {value1}.',
  'app_shell.publish.data_cec3a9': 'Data',
  'app_shell.publish.replayed_against_current_live_records_c642fe':
    'Replayed against current live records.',
  'app_shell.publish.field_type_changes_5f73c3':
    'Field type changes: {conversions}.',
  'app_shell.publish.change_to_your_app_7e6cfa': 'Change to your app',
  'app_shell.import.reading_the_workbook_150216': 'Reading the workbook',
  'app_shell.import.planning_the_import_fc1dbf': 'Planning the import',
  'app_shell.import.checking_the_plan_7d4291': 'Checking the plan',
  'app_shell.import.loading_your_data_110af8': 'Loading your data',
  'app_shell.import.proving_the_loaded_data_6f0f4f': 'Proving the loaded data',
  'app_shell.import.your_import_is_ready_to_review_6b433a':
    'Your import is ready to review',
  'app_shell.import.the_import_could_not_finish_28f4eb':
    'The import could not finish',
  'app_shell.import.import_cancelled_d71af6': 'Import cancelled',
  'app_shell.import.import_discarded_642406': 'Import discarded',
  'app_shell.import.import_applied_fbf423': 'Import applied',
  'app_shell.import.a_source_sheet_is_missing_9caebd':
    'A source sheet is missing',
  'app_shell.import.a_source_range_is_invalid_6183b0':
    'A source range is invalid',
  'app_shell.import.the_header_is_outside_the_selected_range_0c65bb':
    'The header is outside the selected range',
  'app_shell.import.a_source_column_is_outside_the_selected_range_4507f5':
    'A source column is outside the selected range',
  'app_shell.import.a_cell_does_not_fit_the_proposed_field_type_649606':
    'A cell does not fit the proposed field type',
  'app_shell.import.a_required_value_is_blank_04dd68':
    'A required value is blank',
  'app_shell.import.an_identifier_was_proposed_as_a_number_184c6c':
    'An identifier was proposed as a number',
  'app_shell.import.a_lookup_value_appears_more_than_once_4983d7':
    'A lookup value appears more than once',
  'app_shell.import.a_lookup_value_is_blank_49749a': 'A lookup value is blank',
  'app_shell.import.a_link_could_not_find_its_matching_record_798eb1':
    'A link could not find its matching record',
  'app_shell.import.a_source_column_has_not_been_mapped_00c87a':
    'A source column has not been mapped',
  'app_shell.import.a_total_is_too_large_to_prove_exactly_d8d658':
    'A total is too large to prove exactly',
  'app_shell.import.the_loaded_row_count_does_not_match_the_workbook_873e92':
    'The loaded row count does not match the workbook',
  'app_shell.import.a_loaded_total_does_not_match_the_workbook_933a10':
    'A loaded total does not match the workbook',
  'app_shell.import.a_calculated_value_is_invalid_87ba45':
    'A calculated value is invalid',
  'app_shell.import.a_calculation_does_not_match_the_workbooks_cached_result_e2aade':
    'A calculation does not match the workbook’s cached result',
  'app_shell.import.the_workbook_needs_a_correction_d180dc':
    'The workbook needs a correction',
  'app_shell.import.field_f45fc1': 'Field',
  'app_shell.import.table_16d1c9': 'Table',
  'app_shell.import.money_e4978a': 'money · {value1}',
  'app_shell.import.link_a15a43': 'link · {value1}',
  'app_shell.import.whole_number_24c327': 'whole number',
  'app_shell.import.yes_or_no_82b005': 'yes or no',
  'app_shell.import.yes_85a39a': 'Yes',
  'app_shell.import.no_1ea442': 'No',
  'app_shell.greeting.hello_c1e302': 'Hello, {name}.',
  'app_shell.greeting.hello_2d8bd7': 'Hello.',
  'app_shell.menu.home_3a7869': 'Home',
  'app_shell.menu.reports_dacca3': 'Reports',
  'app_shell.menu.approvals_2bfc34': 'Approvals',
  'app_shell.menu.waiting_for_your_decision_2ad69e':
    '{waiting} waiting for your decision',
  'app_shell.menu.history_0e7696': 'History',
  'app_shell.menu.import_workbook_690023': 'Import workbook',
  'app_shell.menu.attention': 'Needs your attention',
  'app_shell.menu.attention_waiting': 'Waiting for you: {count}',
  'app_shell.menu.help': 'Help',
  'app_shell.attention.title': 'Needs your attention',
  'app_shell.attention.intro':
    'Decisions waiting for you and changes waiting to be applied.',
  'app_shell.attention.empty': 'Nothing needs your attention.',
  'app_shell.attention.unavailable':
    'Your attention list is unavailable right now. Try again in a moment.',
  'app_shell.attention.count_label': 'Needs your attention: {count}',
  'app_shell.attention.link': 'Needs attention',
  'app_shell.attention.kind_approval': 'Waiting for your decision',
  'app_shell.attention.kind_change': 'Change waiting to apply',
  'app_shell.help.context.open': 'Help with this page',
  'app_shell.help.context.close': 'Close page help',
  'app_shell.help.context.loading': 'Loading page help…',
  'app_shell.help.context.unavailable': 'Help for this page is unavailable.',
  'app_shell.help.context.home':
    'Choose a task to go straight to the records you need.',
  'app_shell.help.context.list':
    'Search or sort the list, then open a record to see its details. Use Fields to choose which columns to show.',
  'app_shell.help.context.detail':
    'Review the saved values and any related records on this page. Use Edit when that action is available.',
  'app_shell.help.context.new':
    'Fill in the required fields before saving. Check the form for any missing or invalid values.',
  'app_shell.help.context.reports':
    'Open a report to see how it summarizes your records.',
  'app_shell.help.context.report':
    'This report summarizes records from the source shown below.',
  'app_shell.help.context.fields': 'Fields',
  'app_shell.help.context.required': 'Required',
  'app_shell.help.context.calculated': 'Calculated',
  'app_shell.help.context.tasks': 'Related tasks',
  'app_shell.help.context.source': 'Source records',
  'app_shell.help.context.grouped': 'Grouped by',
  'app_shell.help.context.summary': 'What it summarizes',
  'app_shell.help.context.filtered': 'The report applies filters.',
  'app_shell.help.context.count': 'Count',
  'app_shell.help.context.count_distinct': 'Distinct count',
  'app_shell.help.context.sum': 'Sum',
  'app_shell.help.context.average': 'Average',
  'app_shell.help.context.minimum': 'Minimum',
  'app_shell.help.context.maximum': 'Maximum',
  'app_shell.help.context.bucket.minute': 'By minute',
  'app_shell.help.context.bucket.hour': 'By hour',
  'app_shell.help.context.bucket.day': 'By day',
  'app_shell.help.context.bucket.week': 'By week',
  'app_shell.help.context.bucket.month': 'By month',
  'app_shell.help.context.bucket.quarter': 'By quarter',
  'app_shell.help.context.bucket.year': 'By year',
  'app_shell.help.context.full_manual': 'Open full manual',
  'app_shell.help.context.search': 'Search the manual',
  'app_shell.help.context.search_action': 'Search',
  'app_shell.help.context.results': 'Manual search results',
  'app_shell.help.context.no_results': 'No manual sections match that search.',
  'app_shell.help.title': 'Help',
  'app_shell.help.chapters': 'Help chapters',
  'app_shell.help.model': 'On-device model',
  'app_shell.help.qualification_required': 'Device testing required',
  'app_shell.help.models_failed':
    'On-device models could not be loaded. Reload the page or browse the chapters.',
  'app_shell.help.models_loading': 'Finding on-device models…',
  'app_shell.help.question': 'Question about using this app',
  'app_shell.help.ask': 'Ask Help',
  'app_shell.help.cancel': 'Cancel',
  'app_shell.help.searching': 'Finding an answer in Help…',
  'app_shell.help.no_coverage':
    'Help does not cover that question. Try different wording or browse the chapters.',
  'app_shell.help.failed':
    'Ask Help could not finish. Try again or browse the chapters.',
  'app_shell.help.incomplete':
    'The answer was incomplete. Try a shorter question or browse the chapters.',
  'app_shell.help.timeout':
    'The local model took too long. Try again or browse the chapters.',
  'app_shell.help.cancelled': 'Question cancelled.',
  'app_shell.help.browse_help':
    'Ask Help needs an available on-device model. You can still browse the chapters.',
  'app_shell.help.install_model':
    'Finish setting up the local model in your desktop app or browse the chapters.',
  'app_shell.help.wait':
    'The local model is getting ready. Try again in a moment or browse the chapters.',
  'app_shell.help.enable_apple_intelligence':
    'Turn on Apple Intelligence in System Settings or browse the chapters.',
  'app_shell.reports.is_not_e1bf15': 'is not',
  'app_shell.reports.is_more_than_cc0e5f': 'is more than',
  'app_shell.reports.is_at_least_d65b49': 'is at least',
  'app_shell.reports.is_less_than_ebc99a': 'is less than',
  'app_shell.reports.is_at_most_476639': 'is at most',
  'app_shell.reports.is_one_of_4b1120': 'is one of',
  'app_shell.reports.is_not_one_of_21fe99': 'is not one of',
  'app_shell.reports.is_empty_86aaa0': 'is empty',
  'app_shell.reports.is_not_empty_5a78c3': 'is not empty',
  'app_shell.reports.count_37bac4': 'Count',
  'app_shell.reports.distinct_count_33bee9': 'Distinct count',
  'app_shell.reports.sum_a21d7d': 'Sum',
  'app_shell.reports.average_b38ae2': 'Average',
  'app_shell.reports.lowest_5c5909': 'Lowest',
  'app_shell.reports.highest_d402ef': 'Highest',
  'app_shell.reports.removed_field_09e9e7': 'Removed field',
  'app_shell.reports.the_selected_record_ed63d0': 'the selected record',
  'app_shell.reports.of_c09641': ' of {value1}',
  'app_shell.reports.of_records_e24c9e': ' of records',
  'app_shell.reports.removed_measure_7a7b42': 'Removed measure',
  'app_shell.reports.from_6459ba': '{value1} from {value2}{value3}{value4}.',
  'app_shell.reports.is_284bd5': '{value1} is {value2}.',
  'app_shell.reports.untitled_report_96b574': 'Untitled report',
  'app_shell.reports.changed_the_link_of_report_7b3bef':
    'Changed the link of report {value1}.',
  'app_shell.reports.renamed_report_to_abe520':
    'Renamed report {value1} to {value2}.',
  'app_shell.reports.added_report_dad525': 'Added report {value1}.',
  'app_shell.reports.removed_report_94cb06': 'Removed report {value1}.',
  'app_shell.reports.changed_report_608bc8': 'Changed report {value1}.',
  'app_shell.tool_summary.that_search_used_a_comparison_the_app_cannot_do_so_nothing_was_looked__cb4228':
    'That search used a comparison the app cannot do, so nothing was looked up.',
  'app_shell.tool_summary.that_used_a_field_this_list_does_not_have_6a259d':
    'That used a field this list does not have.',
  'app_shell.tool_summary.that_field_is_private_so_it_cannot_be_used_to_search_60e39d':
    'That field is private, so it cannot be used to search.',
  'app_shell.tool_summary.a_record_with_those_details_already_exists_47d475':
    'A record with those details already exists.',
  'app_shell.tool_summary.a_required_value_was_missing_93be08':
    'A required value was missing.',
  'app_shell.tool_summary.that_could_not_be_found_it_may_have_been_removed_2e483e':
    'That could not be found. It may have been removed.',
  'app_shell.tool_summary.you_do_not_have_permission_to_do_that_5d6c52':
    'You do not have permission to do that.',
  'app_shell.tool_summary.that_took_too_long_and_was_stopped_7e053b':
    'That took too long and was stopped.',
  'app_shell.tool_summary.some_of_the_values_were_not_in_a_form_the_app_accepts_437253':
    'Some of the values were not in a form the app accepts.',
  'app_shell.reducer.the_assistant_is_not_available_088d7f':
    'The assistant is not available.',
  'app_shell.reducer.making_a_report_5d73a2': 'Making a report',
  'app_shell.reducer.renaming_a_report_5cd35a': 'Renaming a report',
  'app_shell.reducer.removing_a_report_7ab462': 'Removing a report',
  'app_shell.reducer.running_a_report_ae9884': 'Running a report',
  'app_shell.reducer.looking_at_your_app_eaabc7': 'Looking at your app',
  'app_shell.reducer.checking_recent_changes_d92d42': 'Checking recent changes',
  'app_shell.reducer.checking_what_needs_your_approval_823e18':
    'Checking what needs your approval',
  'app_shell.reducer.setting_up_a_calculated_field_8a15ad':
    'Setting up a calculated field',
  'app_shell.reducer.loading_records_262b94': 'Loading records',
  'app_shell.reducer.splitting_out_linked_records_8eed70':
    'Splitting out linked records',
  'app_shell.reducer.merging_records_abf355': 'Merging records',
  'app_shell.reducer.working_on_it_d55b6d': 'Working on it',
  'app_shell.reducer.i_stopped_to_keep_things_short_ask_me_to_continue_if_you_want_more_53518c':
    'I stopped to keep things short. Ask me to continue if you want more.',
  'app_shell.reducer.that_took_too_long_so_i_stopped_5d8f85':
    'That took too long, so I stopped.',
  'app_shell.reducer.waiting_for_your_decision_nothing_has_changed_yet_0d5bc3':
    'Waiting for your decision. Nothing has changed yet.',
  'app_shell.reducer.stopped_f8ec77': 'Stopped.',
  'app_shell.reducer.the_assistant_is_working_f375cb':
    'The assistant is working.',
  'app_shell.reducer.the_assistant_replied_a62ab0': 'The assistant replied.',
  'app_shell.reducer.waiting_for_your_decision_027404':
    'Waiting for your decision',
  'app_shell.reducer.writing_a_reply_28ab68': 'Writing a reply',
  'app_shell.reducer.thinking_a20d12': 'Thinking',
  'app_shell.reducer.added_6b02e0': 'Added',
  'app_shell.reducer.updated_3a5ecc': 'Updated',
  'app_shell.reducer.deleted_b48ff3': 'Deleted',
  'app_shell.reducer.this_did_not_work_001a2b': 'This did not work.',
  'app_shell.reducer.something_didnt_work_217fd6': "Something didn't work",
  'app_shell.reducer.and_more_aa4ef3': '{shown} and {more} more',
  'app_shell.settings_client.the_app_could_not_be_reached_30fdcd':
    'The app could not be reached.',
  'app_shell.settings_client.the_change_was_refused_fa8fe8':
    'The change was refused.',
  'app_shell.settings_client.the_change_failed_a1894a': 'The change failed.',
  'app_shell.onboarding_client.could_not_reach_the_app_b3c305':
    'Could not reach the app.',
  'app_shell.onboarding_client.request_failed_02ce5f':
    'Request failed ({value1}).',
  'app_shell.onboarding_client.something_went_wrong_0c953a':
    'Something went wrong.',
  'app_shell.count.record_one': '{count} record',
  'app_shell.count.record_other': '{count} records',
  'app_shell.count.reference_one': '{count} reference',
  'app_shell.count.reference_other': '{count} references',
  'app_shell.count.linked_record_one': '{count} linked record',
  'app_shell.count.linked_record_other': '{count} linked records',
  'app_shell.count.existing_record_one': '{count} existing record',
  'app_shell.count.existing_record_other': '{count} existing records',
  'app_shell.count.distinct_value_one': '{count} distinct value',
  'app_shell.count.distinct_value_other': '{count} distinct values',
  'app_shell.count.value_one': '{count} value',
  'app_shell.count.value_other': '{count} values',
  'app_shell.count.stored_value_one': '{count} stored value',
  'app_shell.count.stored_value_other': '{count} stored values',
  'app_shell.count.older_change_one': '{count} older change',
  'app_shell.count.older_change_other': '{count} older changes',
  'app_shell.count.archived_value_one': '{count} archived value',
  'app_shell.count.archived_value_other': '{count} archived values',
  'app_shell.count.archived_table_one': '{count} archived table',
  'app_shell.count.archived_table_other': '{count} archived tables',
  'app_shell.count.model_one': '{count} model',
  'app_shell.count.model_other': '{count} models',
  'app_shell.count.code_method_one': '{count} code method',
  'app_shell.count.code_method_other': '{count} code methods',
  'app_shell.count.starter_record_one': '{count} starter record',
  'app_shell.count.starter_record_other': '{count} starter records',
  'app_shell.count.inserted_record_one': '{count} inserted record',
  'app_shell.count.inserted_record_other': '{count} inserted records',
  'app_shell.count.updated_value_one': '{count} updated value',
  'app_shell.count.updated_value_other': '{count} updated values',
  'app_shell.count.removed_record_one': '{count} removed record',
  'app_shell.count.removed_record_other': '{count} removed records',
  'app_shell.count.created_linked_record_one': '{count} created linked record',
  'app_shell.count.created_linked_record_other':
    '{count} created linked records',
  'app_shell.count.change_one': '{count} change',
  'app_shell.count.change_other': '{count} changes',
  'app_shell.count.waiting_change_one': '{count} waiting change',
  'app_shell.count.waiting_change_other': '{count} waiting changes',
  'app_shell.count.question_one': '{count} question',
  'app_shell.count.question_other': '{count} questions',
  'app_shell.history.batch_undo_one':
    'This {count} change will be taken back. Records you added or edited since stay as they are, and anything the changes set aside comes back.',
  'app_shell.history.batch_undo_other':
    'All {count} of these changes will be taken back together. Records you added or edited since stay as they are, and anything the changes set aside comes back.',
  'app_shell.count.more_column_one': '{count} more column',
  'app_shell.count.more_column_other': '{count} more columns',
  'app_shell.format.now': 'just now',
  'app_shell.format.engine': 'engine',
  'app_shell.format.assistant': 'the assistant',
  'app_shell.format.owner': 'the owner',
  'app_shell.count.waiting_one': '{count} change waiting',
  'app_shell.count.waiting_other': '{count} changes waiting',
  'app_shell.count.waiting_label_one': 'change waiting',
  'app_shell.count.waiting_label_other': 'changes waiting',
  'app_shell.count.waiting_short': 'waiting',
  'app_shell.report_problem_placeholder':
    'Amount in {currency}, for example {example}',
  'app_shell.values.yes': 'Yes',
  'app_shell.values.no': 'No',
  'app_shell.formula.removed': 'Removed field',
  'app_shell.formula.nothing': 'nothing',
  'app_shell.formula.yes': 'Yes',
  'app_shell.formula.no': 'No',
  'app_shell.formula.mod': 'remainder after dividing by',
  'app_shell.formula.eq': 'equals',
  'app_shell.formula.ne': 'does not equal',
  'app_shell.formula.lt': 'is less than',
  'app_shell.formula.lte': 'is at most',
  'app_shell.formula.gt': 'is greater than',
  'app_shell.formula.gte': 'is at least',
  'app_shell.formula.least': 'Least of {values}',
  'app_shell.formula.greatest': 'Greatest of {values}',
  'app_shell.formula.join': 'Join {values}',
  'app_shell.formula.coalesce': 'First available of {values}',
  'app_shell.formula.and': ' and ',
  'app_shell.formula.or': ' or ',
  'app_shell.formula.if': 'if {condition} then {yes}, otherwise {no}',
  'app_shell.formula.branch': 'if {condition} then {result}',
  'app_shell.formula.otherwiseBranch': 'otherwise if {condition} then {result}',
  'app_shell.formula.case': '{branches}, otherwise {fallback}',
  'app_shell.formula.seconds': 'Seconds from {earlier} to {later}',
  'app_shell.formula.days': 'Days from {earlier} to {later}',
  'app_shell.formula.round': '{value} rounded to {digits} places',
  'app_shell.formula.abs': 'Absolute value of {value}',
  'app_shell.formula.floor': '{value} rounded down',
  'app_shell.formula.ceil': '{value} rounded up',
  'app_shell.formula.lower': '{value} in lowercase',
  'app_shell.formula.upper': '{value} in uppercase',
  'app_shell.formula.trim': '{value} without surrounding spaces',
  'app_shell.formula.length': 'Length of {value}',
  'app_shell.formula.substring':
    '{value} from character {start} for {length} characters',
  'app_shell.formula.year': 'Year of {value}',
  'app_shell.formula.month': 'Month of {value}',
  'app_shell.formula.day': 'Day of {value}',
  'app_shell.formula.addDays': '{value} plus {days} days',
  'app_shell.formula.not': 'Not {value}',
  'app_shell.formula.isNull': '{value} is empty',
  'app_shell.formula.isNotNull': '{value} is not empty',
  'app_shell.formula.asText': '{value} as text',
  'app_shell.formula.unknown': 'Unknown formula',
  'app_shell.assistantpanel.report_9378d5': 'Report: {value1}',
  'app_shell.approvalcard.deny_ec3620': 'Deny: {value1}',
  'app_shell.changecard.remove_choice_d36f79': 'Remove choice {c}',
  'app_shell.changecard.remove_this_change_632a47':
    'Remove this change: {value1}',
  'app_shell.changecard.comment_on_810e6e': 'Comment on: {value1}',
  'app_shell.changecard.quick_edit_6bf27c': 'Quick edit: {value1}',
  'app_shell.fieldinput.amount_for_example_9d1083':
    'Amount{value1}, for example {value2}',
  'app_shell.importreview.row_preview_107a1a': '{value1} row preview',
  'app_shell.importreview.workbook_result_in_column_db69c3':
    'workbook result in column {value1} · {value2}',
  'app_shell.importreview.calculated_7b0aaa': 'calculated: {value1}',
  'app_shell.importreview.column_f20745': 'column {value1}',
  'app_shell.limitnotices.times_0dffdd': '{n} times',
  'app_shell.methodrunner.run_a7307d': 'Run {value1}',
  'app_shell.recordform.delete_this_41c868': 'Delete this {singular}?',
  'app_shell.recordform.details_6b07a0': '{value1} details',
  'app_shell.recordlist.delete_this_3eab72': 'Delete this {value1}?',
  'app_shell.recordlist.actions_for_90b2bf': 'Actions for {value1}',
  'app_shell.relatedrecords.only_the_newest_were_searched_98cd21':
    ' (only the newest {FILTER_SCAN_LIMIT} {lower} were searched)',
  'app_shell.page.the_list_has_been_refreshed_eb6c9d':
    '{value1}. The list has been refreshed.',
  'app_shell.page.approved_but_it_failed_3dc51b':
    'Approved, but it failed: {summary}',
  'app_shell.page.approved_but_the_outcome_is_unknown_3cd558':
    'Approved, but the outcome is unknown: {summary}',
  'app_shell.page.put_back_857f4d': 'Put back: {value1}',
  'app_shell.page.removed_47641d': 'Removed: {summary}',
  'app_shell.page.changes_c7563b': '{value1} changes',
  'app_shell.page.undone_08e472': 'Undone: {value1}',
  'app_shell.page.applied_2c6dab': 'Applied {value1}',
  'app_shell.page.could_not_plan_this_import_your_workbook_is_saved_64e250':
    '{value1} could not plan this import. Your workbook is saved.',
  'app_shell.page.remove_0ab4d0': 'Remove {value1}',
  'app_shell.page.rename_6cb4f3': 'Rename {value1}',
  'app_shell.page.remove_origin_93f8bc': 'Remove origin {origin}',
  'app_shell.page.allow_public_field_on_f1b9d6':
    'Allow public field {value1} on {value2}',
  'app_shell.page.accept_public_submissions_dc895b':
    'Accept public submissions: {value1}',
  'app_shell.page.visible_to_the_public_721f7e':
    'Visible to the public: {value1}',
  'app_shell.vocabulary.numbers': 'numbers',
  'app_shell.vocabulary.text': 'text',
  'app_shell.vocabulary.yes_no': 'yes/no',
  'app_shell.vocabulary.dates': 'dates',
  'app_shell.vocabulary.links': 'links',
  'app_shell.vocabulary.choices': 'choices',
  'app_shell.vocabulary.records': 'records',
  'app_shell.vocabulary.linked_records': 'linked records',
  'app_shell.vocabulary.the_selected_model': 'the selected model',
  'app_shell.vocabulary.the_selected_record': 'the selected record',
  'app_shell.vocabulary.the_selected_action': 'the selected action',
  'app_shell.vocabulary.the_method': 'the method',
  'app_shell.vocabulary.keeps_its': 'keeps its',
  'app_shell.vocabulary.keep_their': 'keep their',
  'app_shell.vocabulary.value': 'value',
  'app_shell.vocabulary.values': 'values',
  'app_shell.vocabulary.it': 'it',
  'app_shell.vocabulary.them': 'them',
  'app_shell.vocabulary.holds': 'holds',
  'app_shell.vocabulary.hold': 'hold',
  'app_shell.vocabulary.converts': 'converts',
  'app_shell.vocabulary.convert': 'convert',
  'app_shell.vocabulary.remove': 'Remove',
  'app_shell.vocabulary.change': 'Change',
  'app_shell.vocabulary.add': 'Add',
  'app_shell.vocabulary.added': 'added',
  'app_shell.vocabulary.removed': 'removed',
  'app_shell.vocabulary.changed': 'changed',
  'app_shell.vocabulary.archived': 'archived',
  'app_shell.vocabulary.none': 'none',
  'app_shell.vocabulary.money': 'money',
  'app_shell.vocabulary.link': 'link',
  'app_shell.vocabulary.is': 'is',
  'app_shell.vocabulary.contains': 'contains',
  'app_shell.vocabulary.a_removed_model': 'a removed model',
  'app_shell.vocabulary.of_records': ' of records',
  'app_shell.vocabulary.and': ' and ',
  'app_shell.vocabulary.or': ' or ',
  'app_shell.vocabulary._original_values_retained_for_undo_':
    ' (original values retained for undo)',
  'app_shell.vocabulary._removed_tables_retained_for_undo_':
    ' (removed tables retained for undo)',
  'app_shell.count.original_text_value_one': '{count} original text value',
  'app_shell.count.original_text_value_other': '{count} original text values',
  'app_shell.count.original_stored_value_one': '{count} original stored value',
  'app_shell.count.original_stored_value_other':
    '{count} original stored values',
  'app_shell.count.archived_original_value_one':
    '{count} archived original value',
  'app_shell.count.archived_original_value_other':
    '{count} archived original values',
  'app_shell.attribution.by': ' by ',
  'app_shell.table.caption': '{model}, {field}, {direction}',
  'app_shell.table.ascending': 'ascending',
  'app_shell.table.descending': 'descending',
  'app_shell.method.done_one': 'Done · {count} change saved.',
  'app_shell.method.done_other': 'Done · {count} changes saved.',
  'app_shell.import.columns_one': '{count} column detected',
  'app_shell.import.columns_other': '{count} columns detected',
  'app_shell.import.formulas_one': '{count} formula',
  'app_shell.import.formulas_other': '{count} formulas',
  'app_shell.import.findings_one': '{count} finding',
  'app_shell.import.findings_other': '{count} findings',
  'app_shell.import.elapsed_one': 'Still working · {count} second elapsed',
  'app_shell.import.elapsed_other': 'Still working · {count} seconds elapsed',
  'app_shell.import_progress.title_file': 'Importing {name}',
  'app_shell.import_progress.ai_planning': 'AI is planning the import',
  'app_shell.import_progress.title': 'Importing your workbook',
  'app_shell.import_progress.paused': 'Import paused',
  'app_shell.import_progress.ready': 'Ready to review — passed its checks',
  'app_shell.import_progress.failed': 'The import could not finish',
  'app_shell.import_progress.sheets_rows': 'Sheets: {sheets} · Rows: {rows}',
  'app_shell.import_progress.plan_counts':
    'Tables: {tables} · Records: {planned}',
  'app_shell.import_progress.loaded': 'Records loaded: {loaded} of {planned}',
  'app_shell.import_progress.proved': 'Tables checked: {proved} of {tables}',
  'app_shell.import_progress.reason_engine': 'AI planning failed.',
  'app_shell.import_progress.reason_plan':
    'The assistant could not plan this workbook.',
  'app_shell.import_progress.reason_workbook':
    'The workbook needs a correction.',
  'app_shell.import_progress.reason_other': 'Something went wrong here.',
  'app_shell.import.waiting_one':
    'You have {count} change waiting. Apply or discard it before importing a workbook.',
  'app_shell.import.waiting_other':
    'You have {count} changes waiting. Apply or discard them before importing a workbook.',
  'app_shell.events.changed_summary': 'App changed: {summary}',
  'app_shell.events.changed': 'App changed',
  'app_shell.events.applied': 'Applied. Your app is live.',
  'app_shell.events.undone': 'Undone. Your app is as it was.',
  'app_shell.events.discarded': 'Changes discarded.',
  'app_shell.events.approval_pending': 'Needs approval: {summary}',
  'app_shell.events.approval_approved': 'Approval approved: {summary}',
  'app_shell.events.approval_denied': 'Approval denied: {summary}',
  'app_shell.events.approval_failed': 'Approval failed: {summary}',
  'app_shell.events.approval_unknown': 'Approval outcome unknown: {summary}',
  'app_shell.assistant_panel.assistant_label': 'Assistant',
  'app_shell.assistant_panel.the_assistant_is_off_sentence':
    'The assistant is off.',
  'app_shell.change_card.add_a_choice_label': 'Add a choice',
  'app_shell.related_records.yet_sentence': 'yet.',
  'app_shell.page.undo_these_changes_label': 'Undo these changes',
  'app_shell.page.undo_this_change_label': 'Undo this change',
  'app_shell.page.assistant_settings_label': 'Assistant settings',
  'app_shell.import.type_text': 'text',
  'app_shell.import.type_decimal': 'number',
  'app_shell.import.type_date': 'date',
  'app_shell.import.type_json': 'structured data',
  'app_shell.import.type_unknown': 'Unknown type',
  'app_shell.client.offline': 'Could not reach the app.',
  'app_shell.client.offline_hint':
    'Could not reach the app. Check your connection.',
  'app_shell.client.request_failed': 'Request failed ({status})',
  'app_shell.client.connection_dropped': 'The connection dropped.',
  'app_shell.client.unavailable': 'The assistant is not available.',
  'app_shell.client.sign_out_failed': 'Sign-out failed with status {status}',
  'app_shell.owner.save_failed':
    'The request could not be completed: that change could not be saved, try again.',
  'app_shell.owner.database_unavailable':
    'The request could not be completed: the database is unavailable, try again.',
  'app_shell.assistant.sign_in': 'Sign in with ChatGPT',
  'app_shell.assistant.set_up': 'Set up the assistant',
  'app_shell.assistant.open_inference': 'Open Inference settings',
  'app_shell.assistant.currently_unavailable':
    'The assistant is not available right now.',
  'app_shell.assistant.sign_in_message':
    'Sign in with ChatGPT to use the assistant.',
  'app_shell.assistant.configure_message':
    'The assistant needs an API key. Add one in Settings to turn it on.',
  'app_shell.assistant.problem': 'The assistant hit a problem. Try again.',
  'app_shell.assistant.timeout': 'The assistant took too long.',
  'app_shell.assistant.model_unreachable':
    'The assistant could not reach its model. Try again.',
  'app_shell.home.records_one': 'record',
  'app_shell.home.records_other': 'records',
  'app_shell.assistant.running': 'running',
  'app_shell.fields.amount_example': 'Amount, for example {example}',
  'app_shell.fields.currency_example':
    'Amount in {currency}, for example {example}',
  'app_shell.limit.refused_one': 'Refused once.',
  'app_shell.limit.refused_other': 'Refused {count} times.',
  'app_shell.approvals.calculates_as':
    'Calculates {field} in {model} as {expression}.',
  'app_shell.approvals.record_in': '“{record}” in {model}',
  'app_shell.approvals.one_record_in': 'one record in {model}',
  'app_shell.publish.rename_field_to':
    'Rename field {from} to {to} in {model}.',
  'app_shell.publish.add_calculated_field':
    'Add field {field}: calculated as {expression}.',
  'app_shell.publish.references_in': '{references} in {model}',
  'app_shell.publish.merge_records_references':
    'Merge {records} in {model}; references repointed ({references}).',
  'app_shell.publish.disjunction': '{head} or {last}',
  'app_shell.reports.grouped_by': ', grouped by {dimensions}',
  'app_shell.reports.by_bucket': ' by {bucket}',
  'app_shell.reports.where': ', where {conditions}',
  'app_shell.import.blank': 'blank',
  'app_shell.workbook_refresh.title': 'Refresh workbook sales',
  'app_shell.workbook_refresh.source': 'Approved workbook',
  'app_shell.workbook_refresh.source_placeholder': 'Choose a workbook',
  'app_shell.workbook_refresh.source_label': '{label} ({sheet})',
  'app_shell.workbook_refresh.updated_workbook': 'Updated workbook',
  'app_shell.workbook_refresh.append_help':
    'Keep the original rows in order and add new sales below them.',
  'app_shell.workbook_refresh.checking': 'Checking workbook…',
  'app_shell.workbook_refresh.check': 'Check for new sales',
  'app_shell.workbook_refresh.review_changes': 'Review changes before applying',
  'app_shell.workbook_refresh.no_sources':
    'Approved workbook sales imports that support a refresh will appear here.',
  'app_shell.workbook_refresh.unchanged': 'This workbook has no new sales.',
  'app_shell.workbook_refresh.failed':
    'The workbook could not be refreshed. Try again.',
  'app_shell.workbook_refresh.incompatible':
    'This workbook does not match the approved import. Keep the source headings, currency and existing rows unchanged, then append new sales rows after them. Review and reconfirm other changes through a new import.',
  'app_shell.workbook_refresh.late_line':
    'A new workbook line belongs to a sale already in the app. Review that sale before refreshing.',
  'app_shell.workbook_refresh.source_unavailable':
    'That approved workbook is unavailable.',
  'app_shell.workbook_refresh.changes_waiting':
    'You have changes waiting. Apply or discard them before refreshing your workbook.',
  'app_shell.workbook_refresh.upload_too_large':
    'The workbook exceeds the import limits. Choose a smaller workbook.',
  'app_shell.workbook_refresh.upload_invalid':
    'Choose a readable Excel workbook saved as .xlsx.',
  'app_shell.workbook_refresh.review_summary':
    '{sales}, {items}, {revenue} in added revenue.',
  'app_shell.workbook_refresh.change_summary':
    'Refresh workbook: {sales}, {items}',
  'app_shell.count.new_workbook_sale_one': '{count} new sale',
  'app_shell.count.new_workbook_sale_other': '{count} new sales',
  'app_shell.count.workbook_sale_item_one': '{count} item',
  'app_shell.count.workbook_sale_item_other': '{count} items',
  'app_shell.transaction_detail.record_fields': 'Record fields',
  'app_shell.transaction_print.invoice_note': 'Issuance and payment unverified',
  'app_shell.transaction_print.purchase_order_note': 'Issuance unverified',
  'app_shell.transaction_detail.remove_view':
    'Remove transaction view for {model}',
  'app_shell.transaction_detail.configure':
    'Configure transaction view for {model}',
  'app_shell.backup.title': 'Backup',
  'app_shell.backup.description':
    'Keep a copy of everything in the app, and restore it.',
  'app_shell.backup.intro':
    'Keep an encrypted copy of everything in the app somewhere else. Backups run by themselves while the app is open.',
  'app_shell.backup.where_title': 'Where and when',
  'app_shell.backup.target': 'Back up to',
  'app_shell.backup.target_none': 'Nowhere',
  'app_shell.backup.target_folder': 'A folder',
  'app_shell.backup.target_vault': 'Vault',
  'app_shell.backup.folder': 'Folder',
  'app_shell.backup.folder_help':
    'The full path of a folder on another drive, or one that a sync program such as Google Drive keeps in the cloud. Backups are encrypted before they are written.',
  'app_shell.backup.schedule': 'How often',
  'app_shell.backup.schedule_daily': 'Every day',
  'app_shell.backup.schedule_weekly': 'Every week',
  'app_shell.backup.schedule_off': 'Only when I ask',
  'app_shell.backup.save': 'Save',
  'app_shell.backup.saved': 'Saved.',
  'app_shell.backup.code_title': 'Recovery code',
  'app_shell.backup.code_why':
    'The recovery code opens your backups on another computer. Without it nobody can open them there, and it cannot be shown again. Keep it on paper or in a password manager, not on this computer.',
  'app_shell.backup.code_create': 'Create a recovery code',
  'app_shell.backup.code_new': 'Create another code',
  'app_shell.backup.code_shown':
    'Your recovery code. This is the only time it is shown:',
  'app_shell.backup.code_type': 'Type the code to confirm that you kept it',
  'app_shell.backup.code_enter_why':
    'This vault already has backups. Enter its recovery code to use them on this computer.',
  'app_shell.backup.code_enter': 'Recovery code',
  'app_shell.backup.code_confirm': 'Confirm',
  'app_shell.backup.code_kept': 'The recovery code is confirmed.',
  'app_shell.backup.status_title': 'Status',
  'app_shell.backup.last': 'Last backup',
  'app_shell.backup.last_value': '{when}, {size} in total',
  'app_shell.backup.never': 'Never',
  'app_shell.backup.next': 'Next backup',
  'app_shell.backup.next_none': 'Not scheduled',
  'app_shell.backup.next_soon': 'Shortly',
  'app_shell.backup.running': 'Backing up…',
  'app_shell.backup.run': 'Back up now',
  'app_shell.backup.failed_at': 'The last backup did not run ({when}).',
  'app_shell.backup.retries': 'It is tried again by itself.',
  'app_shell.backup.chain_unfollowed':
    'Nothing has been backed up to the vault from this computer yet.',
  'app_shell.backup.chain_unreadable':
    'This computer’s record of the vault’s history could not be read. Restore from the vault to repair it.',
  'app_shell.backup.fingerprint': 'Fingerprint of the latest backup',
  'app_shell.backup.fingerprint_help':
    'Another device with the same fingerprint here has the same history.',
  'app_shell.backup.pending':
    'There are changes that are not in the vault yet.',
  'app_shell.backup.read_only':
    'Another device has newer data in the vault, so changes made on this computer cannot be backed up.',
  'app_shell.backup.action_restore':
    'Restore the latest backup below to continue here.',
  'app_shell.backup.action_leave':
    'To stop using the vault on this computer, choose another place, or nowhere, under “Where and when” and save. Your data stays as it is.',
  'app_shell.backup.issue_lapsed':
    'The plan no longer includes the vault. The app works as usual and changes stay on this computer. Renew the plan, or choose a folder.',
  'app_shell.backup.issue_unavailable':
    'The vault cannot be reached right now. The app works as usual and backs up when it answers again. Check the internet connection if this lasts.',
  'app_shell.backup.issue_position':
    'This computer’s place in the vault’s history could not be read. Restore from the vault to repair it.',
  'app_shell.backup.restore_title': 'Restore',
  'app_shell.backup.restore_help':
    'Replace everything in the app on this computer with a backup. What is replaced is kept beside it.',
  'app_shell.backup.restore_from': 'Restore from',
  'app_shell.backup.find': 'Find backups',
  'app_shell.backup.which': 'Backup',
  'app_shell.backup.expect':
    'Fingerprint shown on your other device (optional)',
  'app_shell.backup.retired':
    'The computer that made this backup is no longer used with this app',
  'app_shell.backup.accept':
    'Restore it even though it cannot be proven to be the latest',
  'app_shell.backup.restore': 'Restore…',
  'app_shell.backup.restore_confirm': 'Replace everything with this backup?',
  'app_shell.backup.restore_confirm_body':
    'Changes made after the backup are not in it. The replaced data is kept on this computer.',
  'app_shell.backup.restore_do': 'Restore',
  'app_shell.backup.restarting':
    'The backup is ready. The app is starting again…',
  'app_shell.backup.reopen':
    'The backup is ready. Close the app and open it again to finish.',
  'app_shell.backup.cancel': 'Do not restore',
  'app_shell.backup.restored': 'Restored ({when}).',
  'app_shell.backup.previous':
    'The replaced data is in {path}. Delete it when you no longer need it.',
  'app_shell.backup.not_restored':
    'The restore did not happen ({when}), and nothing was changed.',
  'app_shell.backup.from_backup': 'Restore from a backup',
  'app_shell.backup.refused': 'That did not work. Try again.',
  'app_shell.backup.p_settings':
    'The saved backup settings could not be read, so nothing is backed up. Choose again and save.',
  'app_shell.backup.p_folder':
    'This folder cannot be used. Check that the drive is connected, that the folder is yours alone to write to, and that it is not the app’s own.',
  'app_shell.backup.p_sign_in':
    'Nobody is signed in to the vault account. Sign in, then try again.',
  'app_shell.backup.p_busy':
    'A backup or a restore is running. Try again when it is done.',
  'app_shell.backup.p_vault_busy':
    'Another device is using the vault. Try again shortly.',
  'app_shell.backup.p_refused':
    'The vault’s answer could not be trusted, so nothing was changed. If this lasts, contact support.',
  'app_shell.backup.p_not_offered': 'The vault is not available.',
  'app_shell.backup.p_code_needed': 'These backups need their recovery code.',
  'app_shell.backup.p_code_wrong':
    'This recovery code does not match. Check it and try again.',
  'app_shell.backup.p_code_not_kept':
    'Create a recovery code and confirm it first.',
  'app_shell.backup.p_code_exists': 'The recovery code was already confirmed.',
  'app_shell.backup.p_no_target': 'Choose where to back up first.',
  'app_shell.backup.p_damaged':
    'This backup is damaged or incomplete. Choose another one.',
  'app_shell.backup.p_none': 'No backup of this app was found there.',
  'app_shell.backup.p_other':
    'This backup is from another computer. If that one is no longer used with this app, say so below and restore again.',
  'app_shell.backup.p_other_kind':
    'This backup was made by another kind of app, so it cannot be opened here. Nothing was changed.',
  'app_shell.backup.p_newer':
    'A newer backup existed and is missing. Compare the fingerprint with another device, or accept this one below.',
  'app_shell.backup.p_unverified':
    'This backup cannot be proven to be the latest. Compare the fingerprint with another device, or accept it below.',
  'app_shell.backup.p_mismatch':
    'The vault’s latest backup has another fingerprint, so it was not restored.',
  'app_shell.backup.p_rolled_back':
    'The vault offers an older backup than this computer has already seen, so it was not used. Contact support.',
  'app_shell.backup.p_forked':
    'The vault’s history is not the one this computer followed, so it was not used. Contact support.',
  'app_shell.phone_access.title': 'Phone access',
  'app_shell.phone_access.description':
    'Use the app from your phone, at home or away.',
  'app_shell.phone_access.intro':
    'Let your phone reach the app on this computer. A phone you pair stays paired until you revoke it.',
  'app_shell.phone_access.switch': 'Let paired phones connect to this computer',
  'app_shell.phone_access.unavailable': 'This server cannot serve phones.',
  'app_shell.phone_access.now_on': 'Phone access is on.',
  'app_shell.phone_access.now_off': 'Phone access is off.',
  'app_shell.phone_access.saved': 'Saved.',
  'app_shell.phone_access.save': 'Save address',
  'app_shell.phone_access.retry': 'Try again',
  'app_shell.phone_access.refused': 'That did not work. Try again.',
  'app_shell.phone_access.problem_settings':
    'The saved phone access settings could not be read, so phone access is off. Turn it on to choose again.',
  'app_shell.phone_access.problem_phones':
    'The list of paired phones could not be read, so no phone can connect. The rest of the app works as usual.',
  'app_shell.phone_access.problem_identity':
    'This computer’s phone access key could not be read, so no phone can connect. The rest of the app works as usual.',
  'app_shell.phone_access.problem_port':
    'Another program is using the port your paired phones connect to. Close it, then try again.',
  'app_shell.phone_access.problem_start': 'Phone access is not running.',
  'app_shell.phone_access.pair_title': 'Pair a phone',
  'app_shell.phone_access.pair_help':
    'Scan this code with the app on your phone. Each code pairs one phone, and a new one appears by itself. Show it only to someone who may use this app.',
  'app_shell.phone_access.qr_label': 'Pairing code for your phone',
  'app_shell.phone_access.no_address':
    'This computer is not on a network a phone can reach. Connect it to your network, then try again.',
  'app_shell.phone_access.ways_title': 'How phones connect',
  'app_shell.phone_access.home_title': 'Home network',
  'app_shell.phone_access.home_none':
    'This computer has no address on a home network now.',
  'app_shell.phone_access.tailnet_title': 'Your tailnet',
  'app_shell.phone_access.tailnet_none': 'No tailnet address was found.',
  'app_shell.phone_access.tailnet_label':
    'This computer’s tailnet name or address',
  'app_shell.phone_access.tailnet_help':
    'Optional. Only needed to use a name, or when the address is not found. Phones already paired must be paired again to learn it.',
  'app_shell.phone_access.tailnet_link': 'How to set up a tailnet',
  'app_shell.phone_access.tailnet_invalid':
    'Enter only a name or address, such as my-mac or 100.64.0.7.',
  'app_shell.phone_access.relay_title': 'Away from home',
  'app_shell.phone_access.relay_help':
    'A relay passes the encrypted connection between your phone and this computer. It cannot read it.',
  'app_shell.phone_access.relay_switch': 'Connect through the relay',
  'app_shell.phone_access.relay_not_offered':
    'The relay is not available for your account.',
  'app_shell.phone_access.relay_off': 'The relay is not in use.',
  'app_shell.phone_access.relay_connecting': 'Connecting to the relay…',
  'app_shell.phone_access.relay_connected': 'Connected to the relay.',
  'app_shell.phone_access.relay_waiting':
    'The relay cannot be reached. It is tried again by itself.',
  'app_shell.phone_access.relay_failed': 'The relay could not be set up.',
  'app_shell.phone_access.relay_refused_entitlement':
    'The relay says your account does not include it.',
  'app_shell.phone_access.relay_refused_limit':
    'The relay has reached its limit for your account.',
  'app_shell.phone_access.relay_refused_replaced':
    'Another copy of this app took over the relay connection.',
  'app_shell.phone_access.relay_refused_unauthorized':
    'The relay did not accept this computer.',
  'app_shell.phone_access.phones_title': 'Paired phones',
  'app_shell.phone_access.phones_none': 'No phones are paired yet.',
  'app_shell.phone_access.phone': 'Phone',
  'app_shell.phone_access.paired': 'Paired',
  'app_shell.phone_access.last_seen': 'Last seen',
  'app_shell.phone_access.never': 'Never',
  'app_shell.phone_access.actions': 'Actions',
  'app_shell.phone_access.revoke': 'Revoke',
  'app_shell.phone_access.revoke_named': 'Revoke {name}',
  'app_shell.phone_access.revoke_title': 'Revoke {name}?',
  'app_shell.phone_access.revoke_body':
    'It is disconnected at once and must be paired again to connect.',
  'app_shell.phone_access.revoked': '{name} was revoked.',
  'app_shell.phone_access.phone_gone': 'This phone is no longer paired.',
});
