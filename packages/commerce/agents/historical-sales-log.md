# Historical sales log

The `commerce.historical-sales` recipe activates the Commerce
`HistoricalSale` and `HistoricalSaleSourceRow` tables. It depends on
`commerce.sales`. Both models are private to Commerce commands. Register
`commerceHistoricalSalesPermissions` with the host before seeding role
permissions.

The workbook host owns source interpretation, grouping, review and import
receipt storage. Pass the authorized human principal and its effective
`commerce.historical-sales.record` permission to `recordHistoricalSale` on
the same tenant-bound transaction used to save the host's review receipt.
The package verifies links to tenant-owned customers and SKUs.

Choose stable source, group and row identifiers independent of the current
workbook digest, date and amounts. A group must express one reviewed sale in
one currency on one calendar date. Keep singleton groups if the source does
not establish a common sale. The package claims each row once per tenant and
source. A replay with identical facts returns the original receipt. Changed
facts or a row claimed under another group fail with a conflict and require
a separate correction workflow.

Each row retains its recorded amount in exact minor units. When the review
specifies straight quantity times unit price, use
`historicalSaleAmountFromUnitPrice` and pass
`amountBasis: 'quantity-times-unit-price'`. Commerce checks the extension
again when recording the row and rejects fractional minor units. An original
source amount uses `amountBasis: 'source'` and may differ from the extension.
Missing quantities, units, prices and counterparties stay unknown.

`listHistoricalSales` returns a newest-first page. `getHistoricalSale`
returns the immutable header, source references and rows for a **Historical
sale** detail or print view alongside operational orders. Both and
`reportHistoricalSales` require the current tenant and
`commerce.historical-sales.read`. Reports return recorded totals and counts
per currency for an inclusive date range. They reject scopes above 10,000
sales. Sales from this log do not create orders, invoices, payments, tax
recognition or stock movements.
