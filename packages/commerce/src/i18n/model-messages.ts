/** English captions and sourced help for exposed stock Cookbook models. */
export const modelEnglishMessages = {
  'commerce.models.AccountingConnection.label': 'Accounting Connection',
  'commerce.models.AccountingConnection.description':
    "A tenant's connection to an accounting provider.",
  'commerce.models.AccountingInvoiceReadback.label':
    'Accounting Invoice Readback',
  'commerce.models.AccountingInvoiceReadback.description':
    'The stored provider readback of one synced invoice.',
  'commerce.models.AccountingMapping.label': 'Accounting Mapping',
  'commerce.models.AccountingMapping.description':
    'A mapping of one local record to one provider record.',
  'commerce.models.AccountingPaymentSync.label': 'Accounting Payment Sync',
  'commerce.models.AccountingPaymentSync.description':
    "One recorded payment's push to the accounting provider.",
  'commerce.models.Agreement.label': 'Agreement',
  'commerce.models.Agreement.description': 'Service or maintenance agreement',
  'commerce.models.Cart.label': 'Cart',
  'commerce.models.Cart.description':
    'Transient order-in-progress for a shopper.',
  'commerce.models.Contract.label': 'Contract',
  'commerce.models.Contract.description':
    'Contract is the base class for all commercial agreements.',
  'commerce.models.ContractLineItem.label': 'Contract Line Item',
  'commerce.models.ContractLineItem.description':
    'ContractLineItem represents a single line item on a contract.',
  'commerce.models.Customer.label': 'Customer',
  'commerce.models.Customer.description':
    'Customer represents the customer role for a Profile.',
  'commerce.models.DocumentTax.label': 'Document Tax',
  'commerce.models.Estimate.label': 'Estimate',
  'commerce.models.Estimate.description': 'Quote or proposal for a customer',
  'commerce.models.Fulfillment.label': 'Fulfillment',
  'commerce.models.Fulfillment.description':
    'Fulfillment tracks the delivery or completion of contract items.',
  'commerce.models.FulfillmentLineItem.label': 'Fulfillment Line Item',
  'commerce.models.FulfillmentLineItem.description':
    'FulfillmentLineItem tracks which contract line items are included in a specific fulfillment and how much was fulfilled.',
  'commerce.models.HistoricalCustomerFunds.label': 'Historical Customer Funds',
  'commerce.models.HistoricalCustomerFunds.description':
    'Retained original cash evidence. It is deliberately not a completed ledger-backed Payment.',
  'commerce.models.HistoricalCustomerFundsAllocation.label':
    'Historical Customer Funds Allocation',
  'commerce.models.HistoricalCustomerFundsAllocation.description':
    'Original applications have concrete identities; credit-audit records never count twice.',
  'commerce.models.HistoricalSalesLine.label': 'Historical Sales Line',
  'commerce.models.HistoricalSalesLine.description':
    'An immutable source line with explicit unknowns, never a calculated InvoiceLineItem.',
  'commerce.models.Invoice.label': 'Invoice',
  'commerce.models.Invoice.description':
    'Invoice represents a bill sent to a customer for goods or services.',
  'commerce.models.InvoiceLineItem.label': 'Invoice Line Item',
  'commerce.models.InvoiceLineItem.description':
    'InvoiceLineItem represents a single line item on an invoice.',
  'commerce.models.Lease.label': 'Lease',
  'commerce.models.Lease.description': 'Rental or lease agreement',
  'commerce.models.LicenseSale.label': 'License Sale',
  'commerce.models.LicenseSale.description':
    'Industry-neutral licensing primitive.',
  'commerce.models.Order.label': 'Order',
  'commerce.models.Order.description': 'Customer purchase order',
  'commerce.models.Payment.label': 'Payment',
  'commerce.models.Payment.description':
    'Payment represents a financial transaction against a contract.',
  'commerce.models.PaymentAllocation.label': 'Payment Allocation',
  'commerce.models.PaymentAllocation.description':
    'PaymentAllocation tracks how payments are applied to invoices.',
  'commerce.models.PaymentInstrument.label': 'Payment Instrument',
  'commerce.models.PaymentInstrument.description':
    'PaymentInstrument stores a reusable payment method a customer has saved with a payment backend (e.g. a card vaulted by Stripe), so it can be charged later without the customer present.',
  'commerce.models.PaymentIntent.label': 'Payment Intent',
  'commerce.models.Payout.label': 'Payout',
  'commerce.models.ProductionOrder.label': 'Production Order',
  'commerce.models.ProductionOrder.description':
    'Instruction to commission goods from an internal or external factory.',
  'commerce.models.PurchaseContract.label': 'Purchase Contract',
  'commerce.models.PurchaseContract.description':
    'Supplier-side contracts, including supplier quotes, purchase and production orders.',
  'commerce.models.PurchaseOrder.label': 'Purchase Order',
  'commerce.models.PurchaseOrder.description': 'Order sent to vendor/supplier',
  'commerce.models.SalesContract.label': 'Sales Contract',
  'commerce.models.SalesContract.description':
    'Customer-side contracts, including orders, estimates, and licenses.',
  'commerce.models.SupplierQuote.label': 'Supplier Quote',
  'commerce.models.SupplierQuote.description':
    'Supplier quotation received from a vendor; acceptance does not create an order.',
  'commerce.models.TaxCode.label': 'Tax Code',
  'commerce.models.TaxCode.description':
    'A reusable tax code whose ordered component list is safe to edit.',
  'commerce.models.TaxComponent.label': 'Tax Component',
  'commerce.models.TaxComponent.description':
    'One reusable tax rate component.',
  'commerce.models.TaxSettings.label': 'Tax Settings',
  'commerce.models.TaxSettings.description':
    'Tenant-level defaults and registration numbers for tax determination.',
  'commerce.models.TaxSummaryReport.label': 'Tax Summary Report',
  'commerce.models.TenantPaymentAccount.label': 'Tenant Payment Account',
  'commerce.models.TenantPaymentAccount.description':
    "A tenant's connected payment account for one backend and environment.",
  'commerce.models.Vendor.label': 'Vendor',
  'commerce.models.Vendor.description':
    'Vendor represents the vendor/supplier role for a Profile.',
  'commerce.models.WholesaleOrder.label': 'Wholesale Order',
  'commerce.models.WholesaleOrder.description':
    'B2B order placed by a wholesale customer.',
} as const;
