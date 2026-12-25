/**
 * Commerce Module UI Slot Declarations
 *
 * This file defines the UI extension points for the commerce module.
 * UI components are implemented in the ./svelte subpath.
 *
 * @example Usage
 * ```typescript
 * // In application code
 * import { COMMERCE_MODULE_META } from '@happyvertical/smrt-commerce';
 * console.log(COMMERCE_MODULE_META.uiSlots);
 * ```
 */

import type { ModuleUISlot, SmrtModuleMeta } from '@happyvertical/smrt-types';

/**
 * Commerce module UI slots
 */
export const COMMERCE_UI_SLOTS: Record<string, ModuleUISlot> = {
  'purchase-order-header-form': {
    id: 'purchase-order-header-form',
    label: 'Purchase Order Header',
    labelKey: 'commerce.metadata.purchase_order_header',
    description: 'Native vendor, reference, delivery date and ship-to editing',
    descriptionKey:
      'commerce.metadata.native_vendor_reference_delivery_date_and_ship_to_editing',
    icon: 'file-text',
    category: 'form',
    order: 32,
    propsInterface: 'PurchaseOrderHeaderFormProps',
  },
  'purchase-order-editor': {
    id: 'purchase-order-editor',
    label: 'Purchase / Award Editor',
    labelKey: 'commerce.metadata.purchase_award_editor',
    description:
      'Native allocation preparation, review and explicit confirmation',
    descriptionKey:
      'commerce.metadata.native_allocation_preparation_review_and_explicit_confirmation',
    icon: 'file-text',
    category: 'form',
    order: 30,
    propsInterface: 'PurchaseOrderEditorProps',
  },
  'purchase-source-selector': {
    id: 'purchase-source-selector',
    label: 'Purchasing Source',
    labelKey: 'commerce.metadata.purchasing_source',
    description: 'Caller-authorized vendor and source selection',
    descriptionKey:
      'commerce.metadata.caller_authorized_vendor_and_source_selection',
    icon: 'list',
    category: 'form',
    order: 31,
    propsInterface: 'PurchaseSourceSelectorProps',
  },

  'quote-editor': {
    id: 'quote-editor',
    label: 'Quotation / Estimate Editor',
    labelKey: 'commerce.metadata.quotation_estimate_editor',
    description:
      'Native retained-value document editor with caller-owned actions',
    descriptionKey:
      'commerce.metadata.native_retained_value_document_editor_with_caller_owned_actions',
    icon: 'file-text',
    category: 'form',
    order: 20,
    propsInterface: 'QuoteEditorProps',
  },
  'quote-revision-history': {
    id: 'quote-revision-history',
    label: 'Quote Revision History',
    labelKey: 'commerce.metadata.quote_revision_history',
    description: 'Read-only retained quotation and estimate revisions',
    descriptionKey:
      'commerce.metadata.read_only_retained_quotation_and_estimate_revisions',
    icon: 'clock',
    category: 'list',
    order: 21,
    propsInterface: 'QuoteRevisionHistoryProps',
  },
  'quote-revision-comparison': {
    id: 'quote-revision-comparison',
    label: 'Quote Revision Comparison',
    labelKey: 'commerce.metadata.quote_revision_comparison',
    description: 'Compare explicit minor-unit revision totals and scope',
    descriptionKey:
      'commerce.metadata.compare_explicit_minor_unit_revision_totals_and_scope',
    icon: 'file-text',
    category: 'display',
    order: 22,
    propsInterface: 'QuoteRevisionComparisonProps',
  },

  'pricing-version-summary': {
    id: 'pricing-version-summary',
    label: 'Pricing Version Summary',
    labelKey: 'commerce.metadata.pricing_version_summary',
    description: 'Retained estimate version and source amounts',
    descriptionKey:
      'commerce.metadata.retained_estimate_version_and_source_amounts',
    icon: 'file-text',
    category: 'display',
    order: 30,
    propsInterface: 'PricingVersionSummaryProps',
  },
  'pricing-version-decision': {
    id: 'pricing-version-decision',
    label: 'Pricing Version Decision',
    labelKey: 'commerce.metadata.pricing_version_decision',
    description: 'Caller-owned native decisions over retained pricing',
    descriptionKey:
      'commerce.metadata.caller_owned_native_decisions_over_retained_pricing',
    icon: 'file-text',
    category: 'form',
    order: 31,
    propsInterface: 'PricingVersionDecisionProps',
  },
  'customer-directory': {
    id: 'customer-directory',
    label: 'Customer Directory',
    labelKey: 'commerce.metadata.customer_directory',
    description: 'Searchable and paginated customer directory',
    descriptionKey:
      'commerce.metadata.searchable_and_paginated_customer_directory',
    icon: 'users',
    category: 'list',
    order: 1,
    propsInterface: 'CustomerDirectoryProps',
  },
  'customer-detail': {
    id: 'customer-detail',
    label: 'Customer Detail',
    labelKey: 'commerce.metadata.customer_detail',
    description: 'Customer identity, terms, addresses, and contacts',
    descriptionKey:
      'commerce.metadata.customer_identity_terms_addresses_and_contacts',
    icon: 'user',
    category: 'display',
    order: 2,
    propsInterface: 'CustomerDetailProps',
  },
  'customer-form': {
    id: 'customer-form',
    label: 'Customer Form',
    labelKey: 'commerce.metadata.customer_form',
    description: 'Native create and edit form for customer data',
    descriptionKey:
      'commerce.metadata.native_create_and_edit_form_for_customer_data',
    icon: 'edit',
    category: 'form',
    order: 3,
    propsInterface: 'CustomerFormProps',
  },
  'vendor-directory': {
    id: 'vendor-directory',
    label: 'Vendor Directory',
    labelKey: 'commerce.metadata.vendor_directory',
    description: 'Searchable and paginated vendor directory',
    descriptionKey:
      'commerce.metadata.searchable_and_paginated_vendor_directory',
    icon: 'users',
    category: 'list',
    order: 4,
    propsInterface: 'VendorDirectoryProps',
  },
  'vendor-detail': {
    id: 'vendor-detail',
    label: 'Vendor Detail',
    labelKey: 'commerce.metadata.vendor_detail',
    description: 'Vendor identity, purchasing terms, and contacts',
    descriptionKey:
      'commerce.metadata.vendor_identity_purchasing_terms_and_contacts',
    icon: 'building',
    category: 'display',
    order: 5,
    propsInterface: 'VendorDetailProps',
  },
  'vendor-form': {
    id: 'vendor-form',
    label: 'Vendor Form',
    labelKey: 'commerce.metadata.vendor_form',
    description: 'Native create and edit form for vendor data',
    descriptionKey:
      'commerce.metadata.native_create_and_edit_form_for_vendor_data',
    icon: 'edit',
    category: 'form',
    order: 6,
    propsInterface: 'VendorFormProps',
  },
  'customer-select': {
    id: 'customer-select',
    label: 'Customer Select',
    labelKey: 'commerce.metadata.customer_select',
    description:
      'Searchable customer picker for relation fields; the caller supplies the lookup',
    descriptionKey:
      'commerce.metadata.searchable_customer_picker_for_relation_fields_the_caller_supplies_the_lookup',
    icon: 'users',
    category: 'form',
    order: 10,
    propsInterface: 'CustomerSelectProps',
    selects: '@happyvertical/smrt-commerce:Customer',
  },
  'vendor-select': {
    id: 'vendor-select',
    label: 'Vendor Select',
    labelKey: 'commerce.metadata.vendor_select',
    description:
      'Searchable vendor picker for relation fields; the caller supplies the lookup',
    descriptionKey:
      'commerce.metadata.searchable_vendor_picker_for_relation_fields_the_caller_supplies_the_lookup',
    icon: 'building',
    category: 'form',
    order: 11,
    propsInterface: 'VendorSelectProps',
    selects: '@happyvertical/smrt-commerce:Vendor',
  },
  'party-contact-fields': {
    id: 'party-contact-fields',
    label: 'Party Contact Fields',
    labelKey: 'commerce.metadata.party_contact_fields',
    description: 'Repeatable native contact editor shared by party forms',
    descriptionKey:
      'commerce.metadata.repeatable_native_contact_editor_shared_by_party_forms',
    icon: 'contact',
    category: 'form',
    order: 7,
    propsInterface: 'PartyContactFieldsProps',
  },
  'invoice-editor': {
    id: 'invoice-editor',
    label: 'Invoice Preparation',
    labelKey: 'commerce.metadata.invoice_preparation',
    description:
      'Invoice lines with tax codes and server-computed money totals; frozen documents show stored facts',
    descriptionKey:
      'commerce.metadata.invoice_lines_with_tax_codes_and_server_computed_money_totals_frozen_documents_show_stored_fact',
    icon: 'file-text',
    category: 'form',
    order: 8,
    propsInterface: 'InvoiceEditorProps',
  },
  'invoice-review': {
    id: 'invoice-review',
    label: 'Invoice Review',
    labelKey: 'commerce.metadata.invoice_review',
    description: 'Caller-authoritative review and approval presentation',
    descriptionKey:
      'commerce.metadata.caller_authoritative_review_and_approval_presentation',
    icon: 'file-text',
    category: 'display',
    order: 9,
    propsInterface: 'InvoiceReviewProps',
  },
  'invoice-card': {
    id: 'invoice-card',
    label: 'Invoice Card',
    labelKey: 'commerce.metadata.invoice_card',
    description: 'Compact invoice display with status and amount',
    descriptionKey:
      'commerce.metadata.compact_invoice_display_with_status_and_amount',
    icon: 'file-text',
    category: 'display',
    order: 20,
    propsInterface: 'InvoiceCardProps',
  },
  'invoice-header': {
    id: 'invoice-header',
    label: 'Invoice Header',
    labelKey: 'commerce.metadata.invoice_header',
    description: 'Invoice header with customer and date information',
    descriptionKey:
      'commerce.metadata.invoice_header_with_customer_and_date_information',
    icon: 'file-text',
    category: 'display',
    order: 21,
    propsInterface: 'InvoiceHeaderProps',
  },
  'invoice-line-items': {
    id: 'invoice-line-items',
    label: 'Invoice Line Items',
    labelKey: 'commerce.metadata.invoice_line_items',
    description: 'Table of invoice line items',
    descriptionKey: 'commerce.metadata.table_of_invoice_line_items',
    icon: 'list',
    category: 'list',
    order: 22,
    propsInterface: 'InvoiceLineItemsProps',
  },
  'invoice-totals': {
    id: 'invoice-totals',
    label: 'Invoice Totals',
    labelKey: 'commerce.metadata.invoice_totals',
    description: 'Invoice subtotal, tax, and total display',
    descriptionKey: 'commerce.metadata.invoice_subtotal_tax_and_total_display',
    icon: 'calculator',
    category: 'display',
    order: 23,
    propsInterface: 'InvoiceTotalsProps',
  },
  'invoice-document': {
    id: 'invoice-document',
    label: 'Printable Invoice',
    labelKey: 'commerce.metadata.printable_invoice',
    description: 'Invoice or credit note laid out for A4 or Letter paper',
    descriptionKey:
      'commerce.metadata.invoice_or_credit_note_laid_out_for_a4_or_letter_paper',
    icon: 'printer',
    category: 'display',
    order: 23,
    propsInterface: 'InvoiceDocumentProps',
  },
  'seller-identity-form': {
    id: 'seller-identity-form',
    label: 'Business Details Form',
    labelKey: 'commerce.metadata.business_details_form',
    description: 'Seller details and payment instructions printed on invoices',
    descriptionKey:
      'commerce.metadata.seller_details_and_payment_instructions_printed_on_invoices',
    icon: 'building',
    category: 'form',
    order: 23,
    propsInterface: 'SellerIdentityFormProps',
  },
  'invoice-actions': {
    id: 'invoice-actions',
    label: 'Invoice Actions',
    labelKey: 'commerce.metadata.invoice_actions',
    description: 'Action buttons for invoice operations',
    descriptionKey: 'commerce.metadata.action_buttons_for_invoice_operations',
    icon: 'more-horizontal',
    category: 'action',
    order: 24,
    propsInterface: 'InvoiceActionsProps',
  },
  'unbilled-items': {
    id: 'unbilled-items',
    label: 'Unbilled Items',
    labelKey: 'commerce.metadata.unbilled_items',
    description: 'List of items ready for billing',
    descriptionKey: 'commerce.metadata.list_of_items_ready_for_billing',
    icon: 'clock',
    category: 'list',
    order: 25,
    propsInterface: 'UnbilledItemsProps',
  },
};

/**
 * Commerce module metadata
 */
export const COMMERCE_MODULE_META: SmrtModuleMeta = {
  name: '@happyvertical/smrt-commerce',
  displayName: 'Commerce',
  displayNameKey: 'commerce.metadata.commerce',
  description: 'Commerce models: contracts, invoices, payments',
  descriptionKey:
    'commerce.metadata.commerce_models_contracts_invoices_payments',
  uiSlots: COMMERCE_UI_SLOTS,
  models: [
    'Customer',
    'Vendor',
    'Contract',
    'ContractLineItem',
    'Fulfillment',
    'FulfillmentLineItem',
    'Payment',
  ],
  collections: [
    'CustomerCollection',
    'VendorCollection',
    'ContractCollection',
    'ContractLineItemCollection',
    'FulfillmentCollection',
    'FulfillmentLineItemCollection',
    'PaymentCollection',
  ],
};
