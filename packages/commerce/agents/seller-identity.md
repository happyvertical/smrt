# Seller identity and printable invoices (#6340)

For apps that write their own invoice pages. A generated app shell keeps its
own business settings and printable documents; the two are not connected.

## Seller details

The tenant's `TaxSettings` row holds the legal name, address, email, phone and
default payment instructions. Tax registration numbers stay in
`taxRegistrations`, tied to the tenant's tax components.

- `getSellerIdentity({ db, tenantId })` reads them.
- `saveSellerIdentity({ db, tenantId, ...changes })` changes them. An omitted
  detail keeps its value, `''` clears it, and `taxRegistrations` replaces the
  whole list.

Both refuse a tenant other than the active one. The host checks who may read or
change the details before calling. `SellerIdentityForm` (`./svelte`) is a native
form for them; `readSellerIdentityForm(formData)` returns the values to save.

## Stamped when issued

Issuing an invoice writes the details to `Invoice.sellerSnapshotJson` in the
same transaction, under the same settings lock and at the same two places in
`document-money.ts` as `sellerTaxRegistrationsJson`. Every path that issues
through `Invoice.save()` gets it: a create that is already issued, draft to
issued, a payment on a draft, contract milestones and billing-period close.

`Invoice.paymentInstructions` replaces the default for one invoice. Set it
before issue. The snapshot holds the text that applied; the field and the
snapshot are then frozen (`FROZEN_DOCUMENT`).

`invoice.getSellerSnapshot()` returns the details, or `null` for a draft and for
an invoice issued before this existed. A null snapshot is final. Never fill it
from current settings: that would print details the customer was never sent.
Missing details never block issue, so a host that requires them checks first.
A snapshot value supplied by a caller is dropped.

Imported historical invoices (`moneyAuthority: 'historical'`) were issued
elsewhere, get no snapshot, and `loadInvoiceDocument` refuses them.

## Printing

`loadInvoiceDocument({ db, tenantId, invoiceId, billTo, timeZone? })` returns
plain data with no record ids. `InvoiceDocument` (`./svelte`) shows it for
`paper="letter"` or `"a4"`, in black on white whatever the app's theme.

```svelte
<InvoiceDocument document={data.invoice} paper="letter" />
```

- Render it on a page without app navigation; the component has no print button
  and does not hide the rest of the page. The host calls `window.print()`.
- `billTo` comes from the host. Commerce freezes the customer's tax number but
  not their name or address, so keep your own copy if a reprint must match.
- The sheet is always black on white, but component styles are layered, so an
  app's own `html` or `body` rules win around it. An app that sets colours,
  height, margin or overflow there adds this, or pages can be dark or cut off:
  `@media print { html, body { background: #fff; color: #000; height: auto;
  margin: 0; overflow: visible } }`.
- Payment rows always add up to the stored paid amount. Money applied without a
  payment record, such as an imported deposit, is one last undated "Payment" row.
- Only drafts use current settings, as a preview marked "Draft".
- Payment instructions show only while a balance is due.
- Tax rows are one per tax and rate and always add up to the stored tax; any
  part without a named tax, such as provider tax, is one "Tax" row.

## Deductions

A line may have a negative unit price and its own tax code, for example "Less
deposit already billed". Subtotal, tax and total must each stay at zero or above
after every save, so add the positive lines first. For a contract milestone, the
approved amounts are the invoice after the deduction. QuickBooks sync refuses
negative lines.

## Upgrade

Seven text columns are added with a default of `''`: five `seller_*` columns on
the tax settings table, and `seller_snapshot_json` and `payment_instructions` on
invoices. No data is rewritten and issued invoices are not backfilled.
