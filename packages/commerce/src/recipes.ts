/**
 * Declared recipes for smrt-commerce (#3590, #3604): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { CommerceOrderAction } from './models/CommerceOrderAction.js';
import {
  Agreement,
  Contract,
  Estimate,
  Lease,
  LicenseSale,
  Order,
  PurchaseOrder,
  WholesaleOrder,
} from './models/Contract.js';
import { ContractLineItem } from './models/ContractLineItem.js';
import { Customer } from './models/Customer.js';
import { Fulfillment } from './models/Fulfillment.js';
import { FulfillmentLineItem } from './models/FulfillmentLineItem.js';
import {
  HistoricalSale,
  HistoricalSaleSourceRow,
} from './models/HistoricalSale.js';
import { Invoice } from './models/Invoice.js';
import { InvoiceLineItem } from './models/InvoiceLineItem.js';
import { Payment } from './models/Payment.js';
import { PaymentAllocation } from './models/PaymentAllocation.js';
import { Vendor } from './models/Vendor.js';

/** Customers: Keep a list of the people and companies you sell to. */
export class CustomersRecipe extends SmrtRecipe {
  static id = 'commerce.customers';
  static help = './customers.recipe.md';
  static label = 'Customers';
  static labelKey = 'commerce.recipes.customers';
  static summary = 'Keep a list of the people and companies you sell to.';
  static summaryKey =
    'commerce.recipes.keep_a_list_of_the_people_and_companies_you_sell_to';
  static synonyms = ['clients', 'buyers', 'accounts'];
  static section = {
    id: 'sales',
    label: 'Sales',
    labelKey: 'commerce.recipes.sales',
    icon: 'shoppingBag',
    description: 'Customers, orders and quotes: everything you sell.',
    descriptionKey:
      'commerce.recipes.customers_orders_and_quotes_everything_you_sell',
  };
  static models = [Customer];
  static requires = ['profiles.identity'];
  static nav = [
    {
      label: 'Customers',
      labelKey: 'commerce.recipes.customers',
      model: Customer,
      icon: 'users',
      description:
        'The people and companies you sell to, with how to reach them.',
      descriptionKey:
        'commerce.recipes.the_people_and_companies_you_sell_to_with_how_to_reach_them',
    },
  ];
  static options = {
    Customer: {
      fields: {
        profileId: {
          label: 'Name',
          labelKey: 'commerce.recipes.name',
          order: -1,
        },
      },
    },
  } as const;
}

/** Purchases: Order from your vendors and track what you have bought. */
export class PurchasesRecipe extends SmrtRecipe {
  static id = 'commerce.purchases';
  static relationships = {
    emits: [
      {
        event: '@happyvertical/smrt-commerce:purchase-line-received',
        phase: 'transaction',
      },
    ],
  } as const;
  static help = './purchases.recipe.md';
  static label = 'Purchases';
  static labelKey = 'commerce.recipes.purchases';
  static summary = 'Order from your vendors and track what you have bought.';
  static summaryKey =
    'commerce.recipes.order_from_your_vendors_and_track_what_you_have_bought';
  static synonyms = ['purchase orders', 'buying', 'procurement'];
  static section = {
    id: 'purchasing',
    label: 'Purchasing',
    labelKey: 'commerce.recipes.purchasing',
    icon: 'truck',
    description: 'Vendors and purchase orders: everything you buy.',
    descriptionKey:
      'commerce.recipes.vendors_and_purchase_orders_everything_you_buy',
  };
  static models = [PurchaseOrder, ContractLineItem];
  static nav = [
    {
      label: 'Purchase orders',
      labelKey: 'commerce.recipes.purchase_orders',
      model: PurchaseOrder,
      icon: 'truck',
      description:
        'What you have ordered from your suppliers and when it arrives.',
      descriptionKey:
        'commerce.recipes.what_you_have_ordered_from_your_suppliers_and_when_it_arrives',
    },
  ];
  static requires = ['commerce.vendors'];
  static options = {
    PurchaseOrder: {
      fields: {
        contractType: {
          default: 'purchase_order',
          visibility: 'hidden',
          locked: true,
        },
        vendorId: {
          label: 'Vendor',
          labelKey: 'commerce.recipes.vendor',
          order: 1,
        },
        channelId: { visibility: 'hidden' },
        expiryDate: { visibility: 'hidden' },
      },
    },
    ContractLineItem: {
      fields: {
        sku: { visibility: 'hidden' },
        startDate: { visibility: 'hidden' },
        endDate: { visibility: 'hidden' },
        billingPeriod: { visibility: 'hidden' },
        sortOrder: { visibility: 'hidden' },
        discount: { visibility: 'hidden' },
        taxRate: { visibility: 'hidden' },
      },
    },
  } as const;
}

/** Sales: Take customer orders and track them. */
export class SalesRecipe extends SmrtRecipe {
  static id = 'commerce.sales';
  static relationships = {
    emits: [
      {
        event: '@happyvertical/smrt-commerce:sale-posted',
        phase: 'transaction',
      },
      {
        event: '@happyvertical/smrt-commerce:sale-reversed',
        phase: 'transaction',
      },
    ],
  } as const;
  static help = './sales.recipe.md';
  static label = 'Sales';
  static labelKey = 'commerce.recipes.sales';
  static summary = 'Take customer orders and track them.';
  static summaryKey = 'commerce.recipes.take_customer_orders_and_track_them';
  static synonyms = ['sales orders', 'orders', 'customer orders'];
  static section = {
    id: 'sales',
    label: 'Sales',
    labelKey: 'commerce.recipes.sales',
    icon: 'shoppingBag',
    description: 'Customers, orders and quotes: everything you sell.',
    descriptionKey:
      'commerce.recipes.customers_orders_and_quotes_everything_you_sell',
  };
  static models = [Order, ContractLineItem];
  static nav = [
    {
      label: 'Sales orders',
      labelKey: 'commerce.recipes.sales_orders',
      model: Order,
      icon: 'shoppingBag',
      description: 'Orders from your customers, from placed to delivered.',
      descriptionKey:
        'commerce.recipes.orders_from_your_customers_from_placed_to_delivered',
    },
  ];
  static requires = ['commerce.customers'];
  static options = {
    Order: {
      fields: {
        contractType: { default: 'order', visibility: 'hidden', locked: true },
        customerId: {
          label: 'Customer',
          labelKey: 'commerce.recipes.customer',
          order: 1,
        },
        channelId: { visibility: 'hidden' },
        expiryDate: { visibility: 'hidden' },
      },
    },
    ContractLineItem: {
      fields: {
        sku: { visibility: 'hidden' },
        startDate: { visibility: 'hidden' },
        endDate: { visibility: 'hidden' },
        billingPeriod: { visibility: 'hidden' },
        sortOrder: { visibility: 'hidden' },
        discount: { visibility: 'hidden' },
        taxRate: { visibility: 'hidden' },
      },
    },
  } as const;
}

/** Historical receipts appear alongside operational orders in Sales. */
export class HistoricalSalesRecipe extends SmrtRecipe {
  static id = 'commerce.historical-sales';
  static label = 'Historical sales';
  static summary = 'Keep reviewed sales from a previous source.';
  static help = './historical-sales.recipe.md';
  static requires = ['commerce.sales'];
  static models = [HistoricalSale, HistoricalSaleSourceRow];
}

/** Vendors: Keep a list of the suppliers you buy from. */
export class VendorsRecipe extends SmrtRecipe {
  static id = 'commerce.vendors';
  static help = './vendors.recipe.md';
  static label = 'Vendors';
  static labelKey = 'commerce.recipes.vendors';
  static summary = 'Keep a list of the suppliers you buy from.';
  static summaryKey =
    'commerce.recipes.keep_a_list_of_the_suppliers_you_buy_from';
  static synonyms = ['suppliers', 'sellers'];
  static section = {
    id: 'purchasing',
    label: 'Purchasing',
    labelKey: 'commerce.recipes.purchasing',
    icon: 'truck',
    description: 'Vendors and purchase orders: everything you buy.',
    descriptionKey:
      'commerce.recipes.vendors_and_purchase_orders_everything_you_buy',
  };
  static models = [Vendor];
  static requires = ['profiles.identity'];
  static operationSurface =
    '@happyvertical/smrt-commerce#commerceVendorRecipeSurface' as const;
  static relationships = {
    offers: [
      {
        id: 'vendors',
        interface: '@happyvertical/smrt-commerce:vendors',
        version: 1,
        operations: { addVendor: 'addVendor' },
      },
    ],
  } as const;
  static nav = [
    {
      label: 'Vendors',
      labelKey: 'commerce.recipes.vendors',
      model: Vendor,
      icon: 'briefcase',
      description: 'The suppliers you buy from, with terms and contacts.',
      descriptionKey:
        'commerce.recipes.the_suppliers_you_buy_from_with_terms_and_contacts',
    },
  ];
  static options = {
    Vendor: {
      fields: {
        profileId: {
          label: 'Name',
          labelKey: 'commerce.recipes.name',
          order: -1,
        },
      },
    },
  } as const;
}

/** Estimates: Send customers a price quote before they commit. */
export class EstimatesRecipe extends SmrtRecipe {
  static id = 'commerce.estimates';
  static help = './estimates.recipe.md';
  static label = 'Estimates';
  static labelKey = 'commerce.recipes.estimates';
  static summary = 'Send customers a price quote before they commit.';
  static summaryKey =
    'commerce.recipes.send_customers_a_price_quote_before_they_commit';
  static synonyms = ['quotes', 'quotations', 'proposals', 'bids'];
  static section = {
    id: 'sales',
    label: 'Sales',
    labelKey: 'commerce.recipes.sales',
    icon: 'shoppingBag',
    description: 'Customers, orders and quotes: everything you sell.',
    descriptionKey:
      'commerce.recipes.customers_orders_and_quotes_everything_you_sell',
  };
  static models = [Estimate, ContractLineItem];
  static surfaces = [
    {
      kind: 'record-panel',
      model: 'Estimate',
      export: '@happyvertical/smrt-commerce/svelte#DocumentLinesPanel',
      label: 'Lines',
      labelKey: 'commerce.recipes.lines',
    },
  ] as const;
  static nav = [
    {
      label: 'Estimates',
      labelKey: 'commerce.recipes.estimates',
      model: Estimate,
      icon: 'fileText',
      description: 'Price quotes you have sent to customers.',
      descriptionKey:
        'commerce.recipes.price_quotes_you_have_sent_to_customers',
    },
  ];
  static requires = ['commerce.customers'];
  static options = {
    Estimate: {
      fields: {
        contractType: {
          default: 'estimate',
          visibility: 'hidden',
          locked: true,
        },
        customerId: {
          label: 'Customer',
          labelKey: 'commerce.recipes.customer',
          order: 1,
        },
        channelId: { visibility: 'hidden' },
      },
    },
    ContractLineItem: {
      fields: {
        sku: { visibility: 'hidden' },
        startDate: { visibility: 'hidden' },
        endDate: { visibility: 'hidden' },
        billingPeriod: { visibility: 'hidden' },
        sortOrder: { visibility: 'hidden' },
        discount: { visibility: 'hidden' },
        taxRate: { visibility: 'hidden' },
      },
    },
  } as const;
}

/** Wholesale orders: Take bulk orders from trade customers. */
export class WholesaleRecipe extends SmrtRecipe {
  static id = 'commerce.wholesale';
  static help = './wholesale.recipe.md';
  static label = 'Wholesale orders';
  static labelKey = 'commerce.recipes.wholesale_orders';
  static summary = 'Take bulk orders from trade customers.';
  static summaryKey = 'commerce.recipes.take_bulk_orders_from_trade_customers';
  static synonyms = ['bulk orders', 'trade orders', 'b2b'];
  static section = {
    id: 'sales',
    label: 'Sales',
    labelKey: 'commerce.recipes.sales',
    icon: 'shoppingBag',
    description: 'Customers, orders and quotes: everything you sell.',
    descriptionKey:
      'commerce.recipes.customers_orders_and_quotes_everything_you_sell',
  };
  static models = [WholesaleOrder, ContractLineItem];
  static surfaces = [
    {
      kind: 'record-panel',
      model: 'WholesaleOrder',
      export: '@happyvertical/smrt-commerce/svelte#DocumentLinesPanel',
      label: 'Lines',
      labelKey: 'commerce.recipes.lines',
    },
  ] as const;
  static nav = [
    {
      label: 'Wholesale orders',
      labelKey: 'commerce.recipes.wholesale_orders',
      model: WholesaleOrder,
      icon: 'shoppingBag',
      description: 'Bulk orders from cafes, shops and other businesses.',
      descriptionKey:
        'commerce.recipes.bulk_orders_from_cafes_shops_and_other_businesses',
    },
  ];
  static requires = ['commerce.customers'];
  static options = {
    WholesaleOrder: {
      fields: {
        contractType: {
          default: 'wholesale_order',
          visibility: 'hidden',
          locked: true,
        },
        customerId: {
          label: 'Customer',
          labelKey: 'commerce.recipes.customer',
          order: 1,
        },
        channelId: { visibility: 'hidden' },
        expiryDate: { visibility: 'hidden' },
      },
    },
    ContractLineItem: {
      fields: {
        sku: { visibility: 'hidden' },
        startDate: { visibility: 'hidden' },
        endDate: { visibility: 'hidden' },
        billingPeriod: { visibility: 'hidden' },
        sortOrder: { visibility: 'hidden' },
        discount: { visibility: 'hidden' },
        taxRate: { visibility: 'hidden' },
      },
    },
  } as const;
}

/** Invoicing: Bill customers and record the payments that come in. */
export class InvoicingRecipe extends SmrtRecipe {
  static id = 'commerce.invoicing';
  static help = './invoicing.recipe.md';
  static label = 'Invoicing';
  static labelKey = 'commerce.recipes.invoicing';
  static summary = 'Bill customers and record the payments that come in.';
  static summaryKey =
    'commerce.recipes.bill_customers_and_record_the_payments_that_come_in';
  static synonyms = ['invoices', 'billing', 'payments', 'receivables'];
  static group = {
    id: 'billing',
    label: 'Billing & shipping',
    labelKey: 'commerce.recipes.billing_shipping',
    summary:
      'Invoice your customers, record what they pay and ship what they ordered.',
    summaryKey:
      'commerce.recipes.invoice_your_customers_record_what_they_pay_and_ship_what_they_ordered',
  };
  static section = {
    id: 'billing',
    label: 'Billing',
    labelKey: 'commerce.recipes.billing',
    icon: 'receipt',
    description: 'Invoices and the payments against them.',
    descriptionKey: 'commerce.recipes.invoices_and_the_payments_against_them',
  };
  static models = [Invoice, InvoiceLineItem, Payment, PaymentAllocation];
  static surfaces = [
    {
      kind: 'record-panel',
      model: 'Invoice',
      export: '@happyvertical/smrt-commerce/svelte#DocumentLinesPanel',
      label: 'Lines and payments',
      labelKey: 'commerce.recipes.lines_and_payments',
    },
  ] as const;
  static nav = [
    {
      label: 'Invoices',
      labelKey: 'commerce.recipes.invoices',
      model: Invoice,
      icon: 'receipt',
      description:
        'Bills you have sent and which ones are still waiting to be paid.',
      descriptionKey:
        'commerce.recipes.bills_you_have_sent_and_which_ones_are_still_waiting_to_be_paid',
    },
    {
      label: 'Payments',
      labelKey: 'commerce.recipes.payments',
      model: Payment,
      icon: 'creditCard',
      description: 'Money received, matched to the invoices it paid.',
      descriptionKey:
        'commerce.recipes.money_received_matched_to_the_invoices_it_paid',
    },
  ];
  static requires = ['commerce.customers'];
  static options = {
    Invoice: {
      fields: {
        historicalSourceKeyHash: { visibility: 'hidden' },
        providerTaxAmount: { visibility: 'hidden' },
        arJournalId: { visibility: 'hidden' },
        revenueJournalId: { visibility: 'hidden' },
        externalId: { visibility: 'hidden' },
        customerExternalId: { visibility: 'hidden' },
        externalProvider: { visibility: 'hidden' },
        syncedAt: { visibility: 'hidden' },
        collectionMethod: { visibility: 'hidden' },
        sentAt: { visibility: 'hidden' },
        viewedAt: { visibility: 'hidden' },
        remindersSent: { visibility: 'hidden' },
        lastReminderAt: { visibility: 'hidden' },
        reference: { visibility: 'hidden' },
        customerId: { required: true },
      },
    },
    InvoiceLineItem: {
      fields: {
        sourceType: { visibility: 'hidden' },
        sourceId: { visibility: 'hidden' },
        sourceReservationId: { visibility: 'hidden' },
        periodStart: { visibility: 'hidden' },
        periodEnd: { visibility: 'hidden' },
        revenueAccountId: { visibility: 'hidden' },
        sortOrder: { visibility: 'hidden' },
        sku: { visibility: 'hidden' },
        discount: { visibility: 'hidden' },
        taxRate: { visibility: 'hidden' },
      },
    },
    Payment: {
      fields: {
        journalId: { visibility: 'hidden' },
        externalId: { visibility: 'hidden' },
        externalProvider: { visibility: 'hidden' },
        syncedAt: { visibility: 'hidden' },
        backendId: { visibility: 'hidden' },
        backendTxRef: { visibility: 'hidden' },
        nativeAmount: { visibility: 'hidden' },
        nativeCurrency: { visibility: 'hidden' },
        usdAtQuote: { visibility: 'hidden' },
        usdAtConfirmation: { visibility: 'hidden' },
        transactionId: { visibility: 'hidden' },
        connectedAccountId: { visibility: 'hidden' },
        connectedFeePolicyRef: { visibility: 'hidden' },
        applicationFeeCents: { visibility: 'hidden' },
        refundOfPaymentId: { visibility: 'hidden' },
        connectedRefundState: { visibility: 'hidden' },
        applicationFeeRefunded: { visibility: 'hidden' },
        reversedBy: { visibility: 'hidden' },
        reversalJournalId: { visibility: 'hidden' },
        reversalRequestId: { visibility: 'hidden' },
      },
    },
    PaymentAllocation: { fields: { allocatedBy: { visibility: 'hidden' } } },
  } as const;
}

/** Shipping: Pack, ship and deliver orders, with tracking. */
export class FulfillmentRecipe extends SmrtRecipe {
  static id = 'commerce.fulfillment';
  static relationships = {
    emits: [
      {
        event: '@happyvertical/smrt-commerce:fulfillment-shipped',
        phase: 'transaction',
      },
    ],
  } as const;
  static help = './fulfillment.recipe.md';
  static label = 'Shipping';
  static labelKey = 'commerce.recipes.shipping';
  static summary = 'Pack, ship and deliver orders, with tracking.';
  static summaryKey =
    'commerce.recipes.pack_ship_and_deliver_orders_with_tracking';
  static synonyms = ['fulfillment', 'delivery', 'shipments', 'tracking'];
  static group = {
    id: 'billing',
    label: 'Billing & shipping',
    labelKey: 'commerce.recipes.billing_shipping',
    summary:
      'Invoice your customers, record what they pay and ship what they ordered.',
    summaryKey:
      'commerce.recipes.invoice_your_customers_record_what_they_pay_and_ship_what_they_ordered',
  };
  static section = {
    id: 'operations',
    label: 'Operations',
    labelKey: 'commerce.recipes.operations',
    icon: 'wrench',
    description: 'Fulfillment and the day-to-day work behind an order.',
    descriptionKey:
      'commerce.recipes.fulfillment_and_the_day_to_day_work_behind_an_order',
  };
  static models = [Fulfillment, FulfillmentLineItem];
  static nav = [
    {
      label: 'Shipments',
      labelKey: 'commerce.recipes.shipments',
      model: Fulfillment,
      icon: 'truck',
      description: 'What has gone out the door and where it is now.',
      descriptionKey:
        'commerce.recipes.what_has_gone_out_the_door_and_where_it_is_now',
    },
  ];
  static requiresAny = [['commerce.sales', 'commerce.wholesale']];
  static options = {
    Fulfillment: {
      fields: {
        estimatedDelivery: { visibility: 'hidden' },
        shippingAddress: { visibility: 'hidden' },
      },
    },
    FulfillmentLineItem: { fields: { notes: { visibility: 'hidden' } } },
  } as const;
}

/** General agreements: Keep signed agreements with customers, and see every contract in one list. */
export class AgreementsRecipe extends SmrtRecipe {
  static id = 'commerce.agreements';
  static help = './agreements.recipe.md';
  static label = 'General agreements';
  static labelKey = 'commerce.recipes.general_agreements';
  static summary =
    'Keep signed agreements with customers, and see every contract in one list.';
  static summaryKey =
    'commerce.recipes.keep_signed_agreements_with_customers_and_see_every_contract_in_one_list';
  static synonyms = ['contracts', 'terms', 'deals'];
  static group = {
    id: 'agreements',
    label: 'Agreements',
    labelKey: 'commerce.recipes.agreements',
    summary:
      'Contracts with customers: general agreements, leases and licence sales.',
    summaryKey:
      'commerce.recipes.contracts_with_customers_general_agreements_leases_and_licence_sales',
  };
  static section = {
    id: 'agreements',
    label: 'Agreements',
    labelKey: 'commerce.recipes.agreements',
    icon: 'fileText',
    description: 'Contracts, leases and licenses with customers.',
    descriptionKey:
      'commerce.recipes.contracts_leases_and_licenses_with_customers',
  };
  static models = [Agreement, Contract, ContractLineItem];
  static nav = [
    {
      // Not "Agreements": that is the section, and an entry repeating it
      // reads as a duplicate once the section is expanded.
      label: 'General agreements',
      labelKey: 'commerce.recipes.general_agreements',
      model: Agreement,
      icon: 'fileText',
      description: 'Signed deals and terms with your customers, in one place.',
      descriptionKey:
        'commerce.recipes.signed_deals_and_terms_with_your_customers_in_one_place',
    },
    {
      label: 'All contracts',
      labelKey: 'commerce.recipes.all_contracts',
      model: Contract,
      icon: 'fileText',
      description: 'Every contract you hold, whoever it is with.',
      descriptionKey:
        'commerce.recipes.every_contract_you_hold_whoever_it_is_with',
    },
  ];
  static requires = ['commerce.customers'];
  static options = {
    Agreement: {
      fields: {
        contractType: {
          default: 'agreement',
          visibility: 'hidden',
          locked: true,
        },
        customerId: {
          label: 'Customer',
          labelKey: 'commerce.recipes.customer',
          order: 1,
        },
        subtotal: { visibility: 'hidden' },
        taxAmount: { visibility: 'hidden' },
        channelId: { visibility: 'hidden' },
      },
    },
    ContractLineItem: {
      fields: {
        sku: { visibility: 'hidden' },
        startDate: { visibility: 'hidden' },
        endDate: { visibility: 'hidden' },
        billingPeriod: { visibility: 'hidden' },
        sortOrder: { visibility: 'hidden' },
        discount: { visibility: 'hidden' },
        taxRate: { visibility: 'hidden' },
      },
    },
    Contract: { fields: { channelId: { visibility: 'hidden' } } },
  } as const;
}

/** Leases: Rent things out and track the term and the payments due. */
export class LeasesRecipe extends SmrtRecipe {
  static id = 'commerce.leases';
  static help = './leases.recipe.md';
  static label = 'Leases';
  static labelKey = 'commerce.recipes.leases';
  static summary = 'Rent things out and track the term and the payments due.';
  static summaryKey =
    'commerce.recipes.rent_things_out_and_track_the_term_and_the_payments_due';
  static synonyms = ['rentals', 'renting', 'hire'];
  static group = {
    id: 'agreements',
    label: 'Agreements',
    labelKey: 'commerce.recipes.agreements',
    summary:
      'Contracts with customers: general agreements, leases and licence sales.',
    summaryKey:
      'commerce.recipes.contracts_with_customers_general_agreements_leases_and_licence_sales',
  };
  static section = {
    id: 'agreements',
    label: 'Agreements',
    labelKey: 'commerce.recipes.agreements',
    icon: 'fileText',
    description: 'Contracts, leases and licenses with customers.',
    descriptionKey:
      'commerce.recipes.contracts_leases_and_licenses_with_customers',
  };
  static models = [Lease, ContractLineItem];
  static nav = [
    {
      label: 'Leases',
      labelKey: 'commerce.recipes.leases',
      model: Lease,
      icon: 'home',
      description: 'Rentals you give or take, with terms and dates.',
      descriptionKey:
        'commerce.recipes.rentals_you_give_or_take_with_terms_and_dates',
    },
  ];
  static requires = ['commerce.customers'];
  static options = {
    Lease: {
      fields: {
        contractType: { default: 'lease', visibility: 'hidden', locked: true },
        customerId: {
          label: 'Customer',
          labelKey: 'commerce.recipes.customer',
          order: 1,
        },
        subtotal: { visibility: 'hidden' },
        taxAmount: { visibility: 'hidden' },
        channelId: { visibility: 'hidden' },
      },
    },
    ContractLineItem: {
      fields: {
        sku: { visibility: 'hidden' },
        startDate: { visibility: 'hidden' },
        endDate: { visibility: 'hidden' },
        billingPeriod: { visibility: 'hidden' },
        sortOrder: { visibility: 'hidden' },
        discount: { visibility: 'hidden' },
        taxRate: { visibility: 'hidden' },
      },
    },
  } as const;
}

/** Licence sales: Sell licences to software, content or other rights. */
export class LicensesRecipe extends SmrtRecipe {
  static id = 'commerce.licenses';
  static help = './licenses.recipe.md';
  static label = 'Licence sales';
  static labelKey = 'commerce.recipes.licence_sales';
  static summary = 'Sell licences to software, content or other rights.';
  static summaryKey =
    'commerce.recipes.sell_licences_to_software_content_or_other_rights';
  static synonyms = ['licenses', 'licensing', 'subscriptions'];
  static group = {
    id: 'agreements',
    label: 'Agreements',
    labelKey: 'commerce.recipes.agreements',
    summary:
      'Contracts with customers: general agreements, leases and licence sales.',
    summaryKey:
      'commerce.recipes.contracts_with_customers_general_agreements_leases_and_licence_sales',
  };
  static section = {
    id: 'agreements',
    label: 'Agreements',
    labelKey: 'commerce.recipes.agreements',
    icon: 'fileText',
    description: 'Contracts, leases and licenses with customers.',
    descriptionKey:
      'commerce.recipes.contracts_leases_and_licenses_with_customers',
  };
  static models = [LicenseSale, ContractLineItem];
  static nav = [
    {
      label: 'Licence sales',
      labelKey: 'commerce.recipes.licence_sales',
      model: LicenseSale,
      icon: 'shoppingBag',
      description: 'Licences you have sold and who holds them.',
      descriptionKey:
        'commerce.recipes.licences_you_have_sold_and_who_holds_them',
    },
  ];
  static requires = ['commerce.customers'];
  static options = {
    LicenseSale: {
      fields: {
        contractType: {
          default: 'license_sale',
          visibility: 'hidden',
          locked: true,
        },
        customerId: {
          label: 'Customer',
          labelKey: 'commerce.recipes.customer',
          order: 1,
        },
        subtotal: { visibility: 'hidden' },
        taxAmount: { visibility: 'hidden' },
        channelId: { visibility: 'hidden' },
      },
    },
    ContractLineItem: {
      fields: {
        sku: { visibility: 'hidden' },
        startDate: { visibility: 'hidden' },
        endDate: { visibility: 'hidden' },
        billingPeriod: { visibility: 'hidden' },
        sortOrder: { visibility: 'hidden' },
        discount: { visibility: 'hidden' },
        taxRate: { visibility: 'hidden' },
      },
    },
  } as const;
}

/** Sell available stock directly when posting a market sale. */
export class MarketStockRecipe extends SmrtRecipe {
  static id = 'commerce.market-stock';
  static help = './market-stock.recipe.md';
  static label = 'Market sales with stock';
  static summary = 'Deduct available stock when you post a sale.';
  static models = [CommerceOrderAction];
  // While this is on, these lists change only through its operations, which
  // move the stock with them. Order lines of every kind are one list.
  static keeps = [Order, ContractLineItem, CommerceOrderAction];
  static requires = ['commerce.sales'];
  static operationSurface =
    '@happyvertical/smrt-commerce#commerceMarketStockRecipeSurface' as const;
  static relationships = {
    offers: [
      {
        id: 'market-stock',
        interface: '@happyvertical/smrt-commerce:market-stock',
        version: 1,
        operations: {
          createDraftOrder: 'createDraftOrder',
          changeDraftOrder: 'changeDraftOrder',
          cancelDraftOrder: 'cancelDraftOrder',
          postMarketSale: 'postMarketSale',
          reverseMarketSale: 'reverseMarketSale',
        },
      },
    ],
    bindings: [
      {
        id: 'stock',
        interface: '@happyvertical/smrt-inventory:stock',
        versions: [1],
        required: true,
        operations: ['issue', 'receive'],
      },
    ],
    triggers: [
      {
        event: '@happyvertical/smrt-commerce:sale-posted',
        effect: '@happyvertical/smrt-commerce:order-stock',
        phase: 'transaction',
        binding: 'stock',
        operation: 'issue',
        implementation: 'postMarketSale',
      },
      {
        event: '@happyvertical/smrt-commerce:sale-reversed',
        effect: '@happyvertical/smrt-commerce:reversal-stock',
        phase: 'transaction',
        binding: 'stock',
        operation: 'receive',
        implementation: 'reverseMarketSale',
      },
    ],
  } as const;
}

/** Reserve stock on acceptance and consume it when the warehouse ships. */
export class WarehouseStockRecipe extends SmrtRecipe {
  static id = 'commerce.warehouse-stock';
  static help = './warehouse-stock.recipe.md';
  static label = 'Warehouse sales with stock';
  static summary =
    'Reserve stock for a sale and deduct it when the order ships.';
  static models = [CommerceOrderAction];
  // While this is on, these lists change only through its operations, which
  // move the stock with them. Order lines of every kind are one list.
  static keeps = [
    Order,
    ContractLineItem,
    Fulfillment,
    FulfillmentLineItem,
    CommerceOrderAction,
  ];
  static requires = ['commerce.sales', 'commerce.fulfillment'];
  static operationSurface =
    '@happyvertical/smrt-commerce#commerceWarehouseStockRecipeSurface' as const;
  static relationships = {
    offers: [
      {
        id: 'warehouse-stock',
        interface: '@happyvertical/smrt-commerce:warehouse-stock',
        version: 1,
        operations: {
          acceptWarehouseSale: 'acceptWarehouseSale',
          shipWarehouseFulfillment: 'shipWarehouseFulfillment',
        },
      },
    ],
    bindings: [
      {
        id: 'stock',
        interface: '@happyvertical/smrt-inventory:stock',
        versions: [1],
        required: true,
        operations: ['reserve', 'fulfill'],
      },
    ],
    triggers: [
      {
        event: '@happyvertical/smrt-commerce:sale-posted',
        effect: '@happyvertical/smrt-commerce:order-stock',
        phase: 'transaction',
        binding: 'stock',
        operation: 'reserve',
        implementation: 'acceptWarehouseSale',
      },
      {
        event: '@happyvertical/smrt-commerce:fulfillment-shipped',
        effect: '@happyvertical/smrt-commerce:shipment-stock',
        phase: 'transaction',
        binding: 'stock',
        operation: 'fulfill',
        implementation: 'shipWarehouseFulfillment',
      },
    ],
  } as const;
}

/** Add stock for the quantity actually received on a purchase order. */
export class PurchaseStockRecipe extends SmrtRecipe {
  static id = 'commerce.purchase-stock';
  static help = './purchase-stock.recipe.md';
  static label = 'Purchase receipts with stock';
  static summary =
    'Add available stock when you record delivery against a purchase order.';
  static models = [CommerceOrderAction];
  // While this is on, these lists change only through its operations, which
  // move the stock with them. Order lines of every kind are one list.
  static keeps = [PurchaseOrder, ContractLineItem, CommerceOrderAction];
  static requires = ['commerce.purchases'];
  static operationSurface =
    '@happyvertical/smrt-commerce#commercePurchaseStockRecipeSurface' as const;
  static relationships = {
    offers: [
      {
        id: 'purchase-stock',
        interface: '@happyvertical/smrt-commerce:purchase-stock',
        version: 1,
        operations: {
          createDraftPurchaseOrder: 'createDraftPurchaseOrder',
          issueStockedPurchaseOrder: 'issueStockedPurchaseOrder',
          receiveStockedPurchaseLine: 'receiveStockedPurchaseLine',
        },
      },
    ],
    bindings: [
      {
        id: 'stock',
        interface: '@happyvertical/smrt-inventory:stock',
        versions: [1],
        required: true,
        operations: ['receive'],
      },
    ],
    triggers: [
      {
        event: '@happyvertical/smrt-commerce:purchase-line-received',
        effect: '@happyvertical/smrt-commerce:receipt-stock',
        phase: 'transaction',
        binding: 'stock',
        operation: 'receive',
        implementation: 'receiveStockedPurchaseLine',
      },
    ],
  } as const;
}

/** Lifecycle storage exposed for reads while the native stock policies are active. */
export const commerceStockProtectedModelIds = [
  '@happyvertical/smrt-commerce:Order',
  '@happyvertical/smrt-commerce:PurchaseOrder',
  '@happyvertical/smrt-commerce:ContractLineItem',
  '@happyvertical/smrt-commerce:Contract',
  '@happyvertical/smrt-commerce:SalesContract',
  '@happyvertical/smrt-commerce:PurchaseContract',
  '@happyvertical/smrt-commerce:Fulfillment',
  '@happyvertical/smrt-commerce:FulfillmentLineItem',
  '@happyvertical/smrt-commerce:CommerceOrderAction',
] as const;

/** Authored relationship registrations for the package's mounted recipe operations. */
export const commerceStockRelationshipRegistrations = {
  offers: [
    MarketStockRecipe,
    WarehouseStockRecipe,
    PurchaseStockRecipe,
  ].flatMap((recipe) =>
    recipe.relationships.offers.map(({ id: offerId, ...offer }) => ({
      recipeId: recipe.id,
      offerId,
      interface: offer.interface,
      version: offer.version,
      operations: offer.operations,
    })),
  ),
  events: [SalesRecipe, FulfillmentRecipe, PurchasesRecipe].flatMap((recipe) =>
    recipe.relationships.emits.map((event) => ({
      recipeId: recipe.id,
      ...event,
    })),
  ),
  triggers: [
    MarketStockRecipe,
    WarehouseStockRecipe,
    PurchaseStockRecipe,
  ].flatMap((recipe) =>
    recipe.relationships.triggers.map((trigger) => ({
      recipeId: recipe.id,
      ...trigger,
    })),
  ),
};

export const commerceVendorRelationshipRegistrations = {
  offers: VendorsRecipe.relationships.offers.map(
    ({ id: offerId, ...offer }) => ({
      recipeId: VendorsRecipe.id,
      offerId,
      ...offer,
    }),
  ),
};

export const commerceVendorSetupOperation = {
  recipeId: VendorsRecipe.id,
  operation: VendorsRecipe.relationships.offers[0].operations.addVendor,
} as const;

export const commerceVendorSetupProtectedModels = [
  '@happyvertical/smrt-commerce:Vendor',
] as const;
