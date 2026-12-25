import type { InvoiceDocumentData } from '../invoice-document-types.js';
import { COMMERCE_MODULE_META } from '../ui.js';

const noop = () => {};

const sampleInvoice = {
  id: 'invoice-2026-0142',
  invoiceNumber: 'INV-2026-0142',
  status: 'sent',
  issueDate: '2026-03-15T00:00:00.000Z',
  dueDate: '2026-03-29T00:00:00.000Z',
  totalAmount: 128450,
  customerName: 'Riverstone Newsroom',
  projectName: 'Editorial Systems Retainer',
};

const sampleInvoiceDocument: InvoiceDocumentData = {
  kind: 'invoice',
  state: 'issued',
  number: 'INV-2026-0142',
  reference: 'PO-7781',
  creditedInvoiceNumber: '',
  issueDate: '2026-03-15',
  dueDate: '2026-03-29',
  seller: {
    legalName: 'Northlight Studio Ltd.',
    address: '200 Example Street\nEdmonton AB  T5J 0K1',
    email: 'billing@northlight.example',
    phone: '780 555 0100',
    paymentInstructions:
      'e-Transfer to billing@northlight.example.\nPut the invoice number in the message.',
  },
  taxRegistrations: [{ label: 'GST', number: '00000 0000 RT0001' }],
  billTo: {
    name: 'Riverstone Newsroom',
    address: '88 River Avenue\nEdmonton AB  T5J 0K1',
    email: 'accounts@riverstone.example',
  },
  currency: 'CAD',
  pricesIncludeTax: false,
  lines: [
    {
      description: 'Editorial system, final milestone',
      quantity: 1,
      unitPriceMinor: 1200000,
      discountMinor: 0,
      amountMinor: 1200000,
    },
    {
      description: 'Less deposit already billed',
      quantity: 1,
      unitPriceMinor: -400000,
      discountMinor: 0,
      amountMinor: -400000,
    },
  ],
  subtotalMinor: 800000,
  taxes: [
    {
      name: 'GST',
      percent: '5',
      registrationNumber: '00000 0000 RT0001',
      amountMinor: 40000,
    },
  ],
  taxMinor: 40000,
  totalMinor: 840000,
  payments: [{ date: '2026-03-20', method: 'e_transfer', amountMinor: 200000 }],
  paidMinor: 200000,
  creditedMinor: 0,
  holdbackMinor: 0,
  balanceDueMinor: 640000,
  terms: 'Net 14',
  message: 'Thank you for your business.',
};

const sampleUnbilledItems = [
  {
    id: 'unbilled-time-1',
    type: 'time',
    description: 'Governance workflow setup',
    date: '2026-03-12T00:00:00.000Z',
    amount: 42000,
    category: 'Implementation',
    selected: true,
  },
  {
    id: 'unbilled-expense-1',
    type: 'expense',
    description: 'Contributor QA workshop',
    date: '2026-03-14T00:00:00.000Z',
    amount: 18500,
    category: 'Training',
  },
  {
    id: 'unbilled-time-2',
    type: 'time',
    description: 'Release validation and docs cleanup',
    date: '2026-03-18T00:00:00.000Z',
    amount: 33950,
    category: 'QA',
  },
];

const sampleCustomer = {
  id: 'customer-riverstone',
  profileId: 'profile-riverstone',
  profile: {
    id: 'profile-riverstone',
    name: 'Riverstone Newsroom',
    email: 'accounts@riverstone.example',
    description: 'Independent newsroom and publishing customer.',
    identityKind: 'business',
  },
  status: 'active',
  customerType: 'wholesale',
  creditLimitMinor: 250000,
  paymentTerms: 'Net 30',
  taxExempt: false,
  defaultShippingAddress: {
    street1: '88 River Avenue',
    city: 'Edmonton',
    state: 'AB',
    postalCode: 'T5J 0K1',
    country: 'Canada',
  },
  contacts: [
    {
      id: 'contact-avery',
      name: 'Avery Chen',
      label: 'Accounts payable',
      email: 'avery@riverstone.example',
      phone: '+1 780 555 0142',
    },
  ],
};

const sampleVendor = {
  id: 'vendor-northstar',
  profileId: 'profile-northstar',
  profile: {
    id: 'profile-northstar',
    name: 'Northstar Supply',
    email: 'orders@northstar.example',
    description: 'Regional materials and equipment supplier.',
    identityKind: 'business',
  },
  status: 'active',
  leadTimeDays: 7,
  minimumOrderMinor: 50000,
  paymentTerms: 'Net 45',
  currency: 'CAD',
  defaultContactEmail: 'orders@northstar.example',
  defaultContactPhone: '+1 403 555 0188',
  contacts: [
    {
      id: 'contact-morgan',
      name: 'Morgan Lee',
      label: 'Order desk',
      email: 'morgan@northstar.example',
      phone: '+1 403 555 0117',
    },
  ],
};

const loadCustomerDirectory = () =>
  import('./components/CustomerDirectory.svelte');
const loadCustomerDetail = () => import('./components/CustomerDetail.svelte');
const loadPartySelectPreview = () =>
  import('./playground/PartySelectPreview.svelte');
const loadPartyFormPreview = () =>
  import('./playground/PartyFormPreview.svelte');
const loadInvoiceActions = () => import('./components/InvoiceActions.svelte');
const loadInvoiceDocumentView = () =>
  import('./components/InvoiceDocument.svelte');
const loadSellerIdentityForm = () =>
  import('./components/SellerIdentityForm.svelte');
const loadInvoiceCard = () => import('./components/InvoiceCard.svelte');
const loadUnbilledItems = () => import('./components/UnbilledItems.svelte');
const loadVendorDirectory = () => import('./components/VendorDirectory.svelte');
const loadVendorDetail = () => import('./components/VendorDetail.svelte');

export default {
  packageName: '@happyvertical/smrt-commerce',
  displayName: COMMERCE_MODULE_META.displayName,
  displayNameKey: COMMERCE_MODULE_META.displayNameKey,
  description: COMMERCE_MODULE_META.description,
  descriptionKey: COMMERCE_MODULE_META.descriptionKey,
  moduleMeta: COMMERCE_MODULE_META,
  entries: [
    {
      id: 'purchase-order-header-form',
      title: 'Purchase order header',
      titleKey: 'commerce.metadata.purchase_order_header',
      description:
        'Retained delivery header with caller-owned validation and native transport.',
      descriptionKey:
        'commerce.metadata.retained_delivery_header_with_caller_owned_validation_and_native_transport',
      loadComponent: () =>
        import('./components/PurchaseOrderHeaderForm.svelte'),
      order: 32,
      props: {
        action: '#',
        readonly: true,
        vendors: [{ value: 'vendor-1', label: 'North Studio' }],
        values: {
          vendorId: 'vendor-1',
          reference: 'PO-104',
          expectedDate: '2026-11-02',
          shipTo: 'Receiving dock',
          notes: 'Call before delivery',
        },
      },
      modes: {
        mock: {
          label: 'Header preview',
          labelKey: 'commerce.metadata.header_preview',
        },
      },
    },
    {
      id: 'purchase-order-editor',
      title: 'Purchase and award preparation',
      titleKey: 'commerce.metadata.purchase_and_award_preparation',
      description:
        'Native allocation entry, review and retained uncertain-response recovery.',
      descriptionKey:
        'commerce.metadata.native_allocation_entry_review_and_retained_uncertain_response_recovery',
      loadComponent: () => import('./components/PurchasingPlayground.svelte'),
      order: 30,
      props: { reduction: false },
      modes: {
        mock: {
          label: 'Interactive demo',
          labelKey: 'commerce.metadata.interactive_demo',
        },
      },
    },
    {
      id: 'purchase-reduction',
      title: 'Explicit allocation reduction',
      titleKey: 'commerce.metadata.explicit_allocation_reduction',
      description:
        'Every retained allocation remains present; zero is explicit, never inferred from blank.',
      descriptionKey:
        'commerce.metadata.every_retained_allocation_remains_present_zero_is_explicit_never_inferred_from_blank',
      loadComponent: () => import('./components/PurchasingPlayground.svelte'),
      order: 31,
      props: { reduction: true },
      modes: {
        mock: {
          label: 'Interactive demo',
          labelKey: 'commerce.metadata.interactive_demo',
        },
      },
    },

    {
      id: 'quote-editor',
      title: 'Vendor quotation editor',
      titleKey: 'commerce.metadata.vendor_quotation_editor',
      description:
        'Edit, add/remove rows and recover a simulated rejected native submission.',
      descriptionKey:
        'commerce.metadata.edit_add_remove_rows_and_recover_a_simulated_rejected_native_submission',
      loadComponent: () => import('./components/QuotePlayground.svelte'),
      order: 20,
      props: { kind: 'vendor-quotation' },
      modes: {
        mock: {
          label: 'Interactive demo',
          labelKey: 'commerce.metadata.interactive_demo',
        },
      },
    },
    {
      id: 'customer-estimate-editor',
      title: 'Customer estimate editor',
      titleKey: 'commerce.metadata.customer_estimate_editor',
      description:
        'Customer estimate draft and retained revision comparison, without acceptance or budget writes.',
      descriptionKey:
        'commerce.metadata.customer_estimate_draft_and_retained_revision_comparison_without_acceptance_or_budget_writes',
      loadComponent: () => import('./components/QuotePlayground.svelte'),
      order: 21,
      props: { kind: 'customer-estimate' },
      modes: {
        mock: {
          label: 'Interactive demo',
          labelKey: 'commerce.metadata.interactive_demo',
        },
      },
    },

    {
      id: 'pricing-version-decision',
      title: 'Pricing version decisions',
      titleKey: 'commerce.metadata.pricing_version_decisions',
      description:
        'Compare retained estimates and rehearse a rejected decision without losing input.',
      descriptionKey:
        'commerce.metadata.compare_retained_estimates_and_rehearse_a_rejected_decision_without_losing_input',
      loadComponent: () => import('./playground/PricingVersionPreview.svelte'),
      order: 30,
      props: {},
      modes: { mock: { label: 'Mock', labelKey: 'commerce.metadata.mock' } },
    },
    {
      id: 'customer-directory',
      title: 'Customer Directory',
      titleKey: 'commerce.metadata.customer_directory',
      description:
        'Search, paging, responsive cards, and consumer-owned links.',
      descriptionKey:
        'commerce.metadata.search_paging_responsive_cards_and_consumer_owned_links',
      loadComponent: loadCustomerDirectory,
      order: 1,
      props: {
        items: [{ data: sampleCustomer, href: '#customer-detail' }],
        total: 26,
        page: 1,
        pageSize: 25,
        nextHref: '#customer-page-2',
        addHref: '#add-customer',
        canCreate: true,
      },
      modes: { mock: { label: 'Mock', labelKey: 'commerce.metadata.mock' } },
    },
    {
      id: 'customer-detail',
      title: 'Customer Detail',
      titleKey: 'commerce.metadata.customer_detail',
      description:
        'Profile identity, commercial terms, addresses, and contacts.',
      descriptionKey:
        'commerce.metadata.profile_identity_commercial_terms_addresses_and_contacts',
      loadComponent: loadCustomerDetail,
      order: 2,
      props: {
        customer: sampleCustomer,
        currency: 'CAD',
        backHref: '#customers',
        editHref: '#edit-customer',
        canEdit: true,
      },
      modes: { mock: { label: 'Mock', labelKey: 'commerce.metadata.mock' } },
    },
    {
      id: 'customer-form',
      title: 'Customer Form',
      titleKey: 'commerce.metadata.customer_form',
      description:
        'Native create/edit submission with retained values and contacts.',
      descriptionKey:
        'commerce.metadata.native_create_edit_submission_with_retained_values_and_contacts',
      loadComponent: loadPartyFormPreview,
      order: 3,
      props: { kind: 'customer' },
      modes: { mock: { label: 'Mock', labelKey: 'commerce.metadata.mock' } },
    },
    {
      id: 'vendor-directory',
      title: 'Vendor Directory',
      titleKey: 'commerce.metadata.vendor_directory',
      description:
        'Search, paging, empty/error states, and consumer-owned links.',
      descriptionKey:
        'commerce.metadata.search_paging_empty_error_states_and_consumer_owned_links',
      loadComponent: loadVendorDirectory,
      order: 4,
      props: {
        items: [{ data: sampleVendor, href: '#vendor-detail' }],
        total: 1,
        addHref: '#add-vendor',
        canCreate: true,
      },
      modes: { mock: { label: 'Mock', labelKey: 'commerce.metadata.mock' } },
    },
    {
      id: 'vendor-detail',
      title: 'Vendor Detail',
      titleKey: 'commerce.metadata.vendor_detail',
      description:
        'Profile identity, purchasing terms, and contact composition.',
      descriptionKey:
        'commerce.metadata.profile_identity_purchasing_terms_and_contact_composition',
      loadComponent: loadVendorDetail,
      order: 5,
      props: {
        vendor: sampleVendor,
        backHref: '#vendors',
        editHref: '#edit-vendor',
        canEdit: true,
      },
      modes: { mock: { label: 'Mock', labelKey: 'commerce.metadata.mock' } },
    },
    {
      id: 'vendor-form',
      title: 'Vendor Form',
      titleKey: 'commerce.metadata.vendor_form',
      description:
        'Native create/edit submission with retained currency text and contacts.',
      descriptionKey:
        'commerce.metadata.native_create_edit_submission_with_retained_currency_text_and_contacts',
      loadComponent: loadPartyFormPreview,
      order: 6,
      props: { kind: 'vendor' },
      modes: { mock: { label: 'Mock', labelKey: 'commerce.metadata.mock' } },
    },
    {
      id: 'customer-select',
      title: 'Customer Select',
      titleKey: 'commerce.metadata.customer_select',
      description:
        'Searchable customer picker with status and type, resolving the current value and offering a new-customer action.',
      descriptionKey:
        'commerce.metadata.searchable_customer_picker_with_status_and_type_resolving_the_current_value_and_offering_a_new_',
      loadComponent: loadPartySelectPreview,
      order: 10,
      props: { kind: 'customer' },
      modes: { mock: { label: 'Mock', labelKey: 'commerce.metadata.mock' } },
    },
    {
      id: 'vendor-select',
      title: 'Vendor Select',
      titleKey: 'commerce.metadata.vendor_select',
      description:
        'Searchable vendor picker with status; the caller supplies the lookup.',
      descriptionKey:
        'commerce.metadata.searchable_vendor_picker_with_status_the_caller_supplies_the_lookup',
      loadComponent: loadPartySelectPreview,
      order: 11,
      props: { kind: 'vendor' },
      modes: { mock: { label: 'Mock', labelKey: 'commerce.metadata.mock' } },
    },
    {
      id: 'invoice-preparation',
      title: 'Invoice Preparation',
      titleKey: 'commerce.metadata.invoice_preparation',
      description:
        'Edit invoice lines, prices and discounts with tax codes; issued invoices show their frozen stored totals.',
      descriptionKey:
        'commerce.metadata.edit_invoice_lines_prices_and_discounts_with_tax_codes_issued_invoices_show_their_frozen_stored',
      loadComponent: () =>
        import('./playground/InvoicePreparationPreview.svelte'),
      order: 7,
      props: {},
      modes: { mock: { label: 'Mock', labelKey: 'commerce.metadata.mock' } },
    },
    {
      id: 'invoice-card',
      title: 'Invoice Card',
      titleKey: 'commerce.metadata.invoice_card',
      description:
        'Compact invoice summary card used in billing and receivables views.',
      descriptionKey:
        'commerce.metadata.compact_invoice_summary_card_used_in_billing_and_receivables_views',
      loadComponent: loadInvoiceCard,
      order: 20,
      props: {
        invoice: sampleInvoice,
        currency: 'CAD',
        onclick: noop,
      },
      modes: {
        mock: {
          label: 'Mock',
          labelKey: 'commerce.metadata.mock',
        },
      },
    },
    {
      id: 'invoice-document',
      title: 'Printable Invoice',
      titleKey: 'commerce.metadata.printable_invoice',
      description: 'Invoice or credit note laid out for A4 or Letter paper',
      descriptionKey:
        'commerce.metadata.invoice_or_credit_note_laid_out_for_a4_or_letter_paper',
      loadComponent: loadInvoiceDocumentView,
      order: 21,
      props: { document: sampleInvoiceDocument, paper: 'letter' },
      modes: {
        mock: {
          label: 'Mock',
          labelKey: 'commerce.metadata.mock',
        },
      },
    },
    {
      id: 'seller-identity-form',
      title: 'Business Details Form',
      titleKey: 'commerce.metadata.business_details_form',
      description:
        'Seller details and payment instructions printed on invoices',
      descriptionKey:
        'commerce.metadata.seller_details_and_payment_instructions_printed_on_invoices',
      loadComponent: loadSellerIdentityForm,
      order: 22,
      props: {
        values: sampleInvoiceDocument.seller,
        taxes: [
          { taxComponentId: 'gst', label: 'GST', number: '00000 0000 RT0001' },
        ],
      },
      modes: {
        mock: {
          label: 'Mock',
          labelKey: 'commerce.metadata.mock',
        },
      },
    },
    {
      id: 'invoice-actions',
      title: 'Invoice Actions',
      titleKey: 'commerce.metadata.invoice_actions',
      description:
        'Status-aware billing actions for sending, printing, exporting, and payment confirmation.',
      descriptionKey:
        'commerce.metadata.status_aware_billing_actions_for_sending_printing_exporting_and_payment_confirmation',
      loadComponent: loadInvoiceActions,
      order: 21,
      props: {
        status: 'sent',
        onmarkpaid: noop,
        onprint: noop,
        onexport: noop,
      },
      modes: {
        mock: {
          label: 'Mock',
          labelKey: 'commerce.metadata.mock',
        },
      },
    },
    {
      id: 'unbilled-items',
      title: 'Unbilled Items',
      titleKey: 'commerce.metadata.unbilled_items',
      description:
        'Selectable unbilled work list for creating a new invoice from accumulated items.',
      descriptionKey:
        'commerce.metadata.selectable_unbilled_work_list_for_creating_a_new_invoice_from_accumulated_items',
      loadComponent: loadUnbilledItems,
      order: 22,
      props: {
        items: sampleUnbilledItems,
        currency: 'CAD',
        onselectionchange: noop,
        oncreate: noop,
      },
      modes: {
        mock: {
          label: 'Mock',
          labelKey: 'commerce.metadata.mock',
        },
      },
    },
  ],
};
