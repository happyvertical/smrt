import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const fieldMessages = defineMessages({
  'commerce.fields.contract.contracttype.description':
    'The kind of contract: order, estimate, lease, agreement and so on.',
  'commerce.fields.contract.status.description':
    'Where the order or agreement stands, for example draft, sent, accepted or completed.',
  'commerce.fields.contract.subtotal.description': 'The amount before tax.',
  'commerce.fields.contract.taxamount.description': 'The tax charged.',
  'commerce.fields.contract.totalamount.description':
    'The full amount, tax included.',
  'commerce.fields.contract.currency.description':
    'The currency of the amounts.',
  'commerce.fields.contract.moneyauthority.description':
    'Whether amounts were calculated or recorded from reviewed original paperwork.',
  'commerce.fields.contract.issuedate.description':
    'The date it was issued or placed.',
  'commerce.fields.contract.duedate.description':
    'The date payment or delivery is due.',
  'commerce.fields.contract.expirydate.description':
    'The last day the price or offer is good for.',
  'commerce.fields.contract.reference.description':
    'Your own number or note for finding this later, such as a purchase order or quote number.',
  'commerce.fields.contract.notes.description':
    'Anything worth remembering about this.',
  'commerce.fields.contract.terms.description':
    'The conditions agreed, such as deposits, payment or delivery conditions.',
  'commerce.fields.contract.channelid.description':
    'Where it came from, for example your shop, a marketplace or a phone call.',
  'commerce.fields.salescontract.customerid.description':
    'The customer a sales order or agreement is for.',
  'commerce.fields.purchasecontract.vendorid.description':
    'The vendor supplying this quote or purchase contract.',
  'commerce.fields.order.sourceestimateid.description':
    'The accepted estimate this order was converted from, if any.',
  'commerce.fields.order.conversionrequestid.description':
    'The request identity of the conversion that created this order.',
  'commerce.fields.order.acceptanceevidenceref.description':
    'Where the proof of the customer accepting the estimate is kept.',
  'commerce.fields.purchaseorder.expecteddate.description':
    'The date you expect the delivery, as YYYY-MM-DD. Leave blank if it is not known.',
  'commerce.fields.purchaseorder.shipto.description':
    'Where this order should be delivered, including any delivery instructions.',
  'commerce.fields.contractlineitem.contractid.description':
    'The order, quote or agreement this line belongs to.',
  'commerce.fields.contractlineitem.description.description':
    'What is being sold or bought on this line.',
  'commerce.fields.contractlineitem.quantity.description': 'How many.',
  'commerce.fields.contractlineitem.unitprice.description':
    "The price of one, before discount; includes tax when the document's prices include tax.",
  'commerce.fields.contractlineitem.taxrate.description':
    'The stored fractional tax rate for this line (0.05 means 5%).',
  'commerce.fields.contractlineitem.amount.description':
    "The line amount: net of discount, and including tax only when the document's prices include tax.",
  'commerce.fields.contractlineitem.productid.description':
    'The product this line is for, if it is one you list.',
  'commerce.fields.customer.profileid.description':
    'Choose an existing contact, or enter a new name above.',
  'commerce.fields.customer.creditlimit.description':
    'The most this customer may owe you at one time. Leave it at zero if you do not set limits.',
  'commerce.fields.customer.paymentterms.description':
    'How long the customer has to pay, written the way you would say it, for example "Net 30".',
  'commerce.fields.customer.taxexempt.description':
    'Turn this on if you do not charge this customer sales tax.',
  'commerce.fields.customer.taxid.description':
    'The tax or VAT number of the customer, kept on file for tax-exempt sales.',
  'commerce.fields.customer.defaulttaxcodeid.description':
    'The tax code normally used when selling to this customer.',
  'commerce.fields.customer.defaultshippingaddress.description':
    'Where you usually send goods to this customer, so you do not retype it on every order.',
  'commerce.fields.customer.defaultbillingaddress.description':
    'Where you send invoices to this customer.',
  'commerce.fields.customer.status.description':
    'Whether you are still dealing with this customer: active, inactive or suspended.',
  'commerce.fields.customer.customertype.description':
    'The kind of customer: a direct shopper, a wholesale buyer or a retail customer.',
  'commerce.fields.customer.notes.description':
    'Anything worth remembering about this customer.',
  'commerce.fields.customer.contacts.description':
    'The people you deal with at this customer, with their role and how to reach them.',
  'commerce.fields.documenttax.taxableminor.description':
    'Actual component taxable basis, including prior compound taxes.',
  'commerce.fields.documenttax.netminor.description':
    'Net basis when different from the component taxable basis.',
  'commerce.fields.documenttax.taxminor.description':
    'Tax total in integer minor units.',
  'commerce.fields.documenttax.recoverableminor.description':
    'Recoverable purchase tax in integer minor units.',
  'commerce.fields.fulfillment.contractid.description':
    'The order being fulfilled.',
  'commerce.fields.fulfillment.fulfillmenttype.description':
    'How it gets to the customer: shipment, delivery, pickup, digital or service.',
  'commerce.fields.fulfillment.status.description':
    'Where it stands: pending, processing, shipped, delivered or cancelled.',
  'commerce.fields.fulfillment.trackingnumber.description':
    "The carrier's tracking number.",
  'commerce.fields.fulfillment.carrier.description': 'The company carrying it.',
  'commerce.fields.fulfillment.shippedat.description':
    'When it was dispatched.',
  'commerce.fields.fulfillment.deliveredat.description': 'When it arrived.',
  'commerce.fields.fulfillment.notes.description':
    'Anything worth remembering about this shipment.',
  'commerce.fields.fulfillmentlineitem.fulfillmentid.description':
    'The shipment this line belongs to.',
  'commerce.fields.fulfillmentlineitem.contractlineitemid.description':
    'The order line being sent.',
  'commerce.fields.fulfillmentlineitem.quantityfulfilled.description':
    'How many of that line are in this shipment.',
  'commerce.fields.invoice.moneyauthority.description':
    'Whether amounts were calculated or retained from an original issued invoice.',
  'commerce.fields.invoice.kind.description':
    'Invoice or customer credit note.',
  'commerce.fields.invoice.customerid.description':
    'The customer being billed.',
  'commerce.fields.invoice.contractid.description':
    'The order or agreement this invoice bills for, if any.',
  'commerce.fields.invoice.invoicenumber.description':
    'The number printed on the invoice.',
  'commerce.fields.invoice.issuedate.description':
    'The date the invoice was issued.',
  'commerce.fields.invoice.duedate.description':
    'The date payment is expected; null when the original source did not establish it.',
  'commerce.fields.invoice.paiddate.description':
    'The date it was paid in full.',
  'commerce.fields.invoice.subtotal.description': 'The amount before tax.',
  'commerce.fields.invoice.taxamount.description': 'The tax charged.',
  'commerce.fields.invoice.totalamount.description':
    'What the customer owes in all, tax included.',
  'commerce.fields.invoice.amountpaid.description':
    'How much of the total has been paid so far.',
  'commerce.fields.invoice.currency.description':
    'The currency of the invoice.',
  'commerce.fields.invoice.status.description':
    'Where the invoice stands: draft, sent, viewed, paid, overdue or cancelled.',
  'commerce.fields.invoice.notes.description':
    'Private notes, not shown to the customer.',
  'commerce.fields.invoice.customernotes.description':
    'A message shown to the customer on the invoice.',
  'commerce.fields.invoice.paymentinstructions.description':
    'How to pay this invoice. Leave blank to use your usual instructions.',
  'commerce.fields.invoice.terms.description':
    'The payment conditions, such as Net 30.',
  'commerce.fields.invoicelineitem.invoiceid.description':
    'The invoice this line belongs to.',
  'commerce.fields.invoicelineitem.creditcalculationbasisjson.description':
    'Frozen source basis used to cap and reproduce an issued credit line.',
  'commerce.fields.invoicelineitem.description.description':
    'What is being billed on this line.',
  'commerce.fields.invoicelineitem.quantity.description': 'How many.',
  'commerce.fields.invoicelineitem.unitprice.description':
    "The price of one, before discount; includes tax when the document's prices include tax.",
  'commerce.fields.invoicelineitem.taxrate.description':
    'The stored fractional tax rate for this line (0.05 means 5%).',
  'commerce.fields.invoicelineitem.amount.description':
    "The line amount: net of discount, and including tax only when the document's prices include tax.",
  'commerce.fields.payment.contractid.description':
    'The order or agreement this payment is for, if any.',
  'commerce.fields.payment.customerid.description': 'The customer who paid.',
  'commerce.fields.payment.amount.description': 'How much was paid.',
  'commerce.fields.payment.currency.description':
    'The currency of the payment.',
  'commerce.fields.payment.method.description':
    'How it was paid: cash, check, card, bank transfer or other.',
  'commerce.fields.payment.status.description':
    'Whether the payment is pending, completed, failed, refunded or reversed.',
  'commerce.fields.payment.reference.description':
    'A reference note, such as a check number.',
  'commerce.fields.payment.paidat.description': 'When the money was received.',
  'commerce.fields.payment.notes.description':
    'Anything worth remembering about this payment.',
  'commerce.fields.payment.reversedat.description':
    'When this payment was reversed, if it was.',
  'commerce.fields.payment.reversalreason.description':
    'Why this payment was reversed.',
  'commerce.fields.paymentallocation.paymentid.description':
    'The payment being applied.',
  'commerce.fields.paymentallocation.invoiceid.description':
    'The invoice it settles.',
  'commerce.fields.paymentallocation.amount.description':
    'How much of the payment goes to this invoice.',
  'commerce.fields.paymentallocation.allocatedat.description':
    'When it was applied.',
  'commerce.fields.paymentallocation.notes.description':
    'Anything worth remembering about this allocation.',
  'commerce.fields.paymentallocation.reversedat.description':
    'When the payment was reversed. A reversed row counts for nothing.',
  'commerce.fields.taxcode.code.description':
    'A stable short code, for example gst-pst-bc.',
  'commerce.fields.taxcode.name.description':
    'The name people see for this tax code.',
  'commerce.fields.taxcode.kind.description': 'How the tax code is reported.',
  'commerce.fields.taxcode.appliesto.description':
    'Whether the code applies to sales, purchases or both.',
  'commerce.fields.taxcode.components.description':
    'The ordered tax components in this code.',
  'commerce.fields.taxcode.active.description':
    'Whether users may select this code for new documents.',
  'commerce.fields.taxcomponent.name.description':
    'The name of this tax component, for example GST.',
  'commerce.fields.taxcomponent.percent.description':
    'The tax percentage, for example 7.125 for 7.125 percent.',
  'commerce.fields.taxcomponent.liabilityaccountid.description':
    'The liability account that receives this tax component.',
  'commerce.fields.taxcomponent.recoverable.description':
    'Whether purchases using this component may recover the full input tax. Partial recovery is not supported.',
  'commerce.fields.taxcomponent.active.description':
    'Whether new tax codes and overrides may select it.',
  'commerce.fields.taxsettings.defaultsalestaxcodeid.description':
    'The default tax code for sales documents.',
  'commerce.fields.taxsettings.defaultpurchasetaxcodeid.description':
    'The default tax code for purchase documents.',
  'commerce.fields.taxsettings.defaultlineamounttype.description':
    'Whether new document amounts are exclusive, inclusive or out of scope.',
  'commerce.fields.taxsettings.taxroundingscope.description':
    'Whether components round per line or per document.',
  'commerce.fields.taxsettings.taxregistrations.description':
    'Registration numbers by tax component, for issued-document snapshots.',
  'commerce.fields.taxsettings.sellerlegalname.description':
    'The legal name printed on invoices.',
  'commerce.fields.taxsettings.selleraddress.description':
    'The business address printed on invoices.',
  'commerce.fields.taxsettings.selleremail.description':
    'The contact email printed on invoices.',
  'commerce.fields.taxsettings.sellerphone.description':
    'The contact phone number printed on invoices.',
  'commerce.fields.taxsettings.sellerpaymentinstructions.description':
    'How customers should pay, unless an invoice has its own instructions.',
  'commerce.fields.taxsummaryreport.periodfrom.description':
    'The inclusive start of this report period.',
  'commerce.fields.taxsummaryreport.periodto.description':
    'The inclusive end of this report period.',
  'commerce.fields.taxsummaryreport.currency.description':
    'The currency group; report rows never mix currencies.',
  'commerce.fields.taxsummaryreport.rowkind.description':
    'The materialized tax-summary row category.',
  'commerce.fields.taxsummaryreport.dimensionkey.description':
    'The stable dimension identity inside this report row.',
  'commerce.fields.taxsummaryreport.direction.description':
    'Sales, purchase, expense or reconciliation direction.',
  'commerce.fields.taxsummaryreport.taxcomponentid.description':
    'Tenant tax component snapshot identity.',
  'commerce.fields.taxsummaryreport.taxcodekind.description':
    'Stored tax-code kind snapshot.',
  'commerce.fields.taxsummaryreport.liabilityaccountid.description':
    'Liability account used for reconciliation.',
  'commerce.fields.taxsummaryreport.taxableminor.description':
    'Stored taxable base in integer minor units.',
  'commerce.fields.taxsummaryreport.taxminor.description':
    'Collected tax or reconciliation tax amount in integer minor units.',
  'commerce.fields.taxsummaryreport.recoverableminor.description':
    'Recoverable tax in integer minor units, or null when incomplete.',
  'commerce.fields.taxsummaryreport.ledgermovementminor.description':
    'Posted ledger movement in raw commerce minor units.',
  'commerce.fields.taxsummaryreport.nettaxminor.description':
    'Collected less recoverable tax in integer minor units.',
  'commerce.fields.taxsummaryreport.differenceminor.description':
    'Ledger movement minus collected tax.',
  'commerce.fields.taxsummaryreport.documentcount.description':
    'Distinct stored document count.',
  'commerce.fields.taxsummaryreport.sourcescopes.description':
    'Comma-separated source classes used to reproduce this row drilldown.',
  'commerce.fields.taxsummaryreport.complete.description':
    'Whether this row belongs to a complete tax-summary result.',
  'commerce.fields.taxsummaryreport.warningcode.description':
    'Incomplete-source warning code.',
  'commerce.fields.taxsummaryreport.warningsourcetype.description':
    'Warning source category.',
  'commerce.fields.taxsummaryreport.warningsourceid.description':
    'Warning source identity.',
  'commerce.fields.taxsummaryreport.warningmessage.description':
    'Operator-facing incomplete-source warning.',
  'commerce.fields.vendor.profileid.description':
    'Links this vendor to their profile record, where their name and contact details are kept.',
  'commerce.fields.vendor.leadtimedays.description':
    'How many days the vendor usually takes between your order and delivery.',
  'commerce.fields.vendor.minimumorderamount.description':
    'The smallest order the vendor will accept.',
  'commerce.fields.vendor.paymentterms.description':
    'How long you have to pay this vendor, written the way you would say it, for example "Net 30".',
  'commerce.fields.vendor.currency.description':
    'The currency this vendor bills you in.',
  'commerce.fields.vendor.taxid.description':
    'The vendor tax or VAT registration number kept on file.',
  'commerce.fields.vendor.defaulttaxcodeid.description':
    'The tax code normally used when buying from this vendor.',
  'commerce.fields.vendor.defaultcontactemail.description':
    'The email address you normally use to reach this vendor.',
  'commerce.fields.vendor.defaultcontactphone.description':
    'The phone number you normally use to reach this vendor.',
  'commerce.fields.vendor.status.description':
    'Whether you still buy from this vendor: active, inactive or suspended.',
  'commerce.fields.vendor.notes.description':
    'Anything worth remembering about this vendor.',
  'commerce.fields.vendor.payoutaddresses.description':
    'Where payments to this vendor should be sent.',
  'commerce.fields.vendor.contacts.description':
    'The people you deal with at this vendor, with their role and how to reach them.',
});
