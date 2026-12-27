# Reversing a payment recorded by hand (#6512)

Source: `src/payment-reversal.ts`.

`reverseRecordedPayment({ db, tenantId, paymentId, actorId, reason, requestId,
effectiveOn? })` undoes a payment someone typed in by mistake: against the wrong
invoice, twice, or for money that never arrived. Run it inside the tenant
context, after checking that the actor may. It moves no money. Money that did
arrive goes back as a refund, not a reversal.

Nothing is deleted or edited. The payment keeps its amount, date, method and
journal, and its status becomes `reversed` with `reversedAt`, `reversedBy`,
`reversalReason` and `reversalJournalId`. Its allocations keep their amounts and
get `reversedAt`. A new journal posts the original entries with debit and credit
swapped, in the same ledger, dated `effectiveOn` (noon UTC; default now) and
never before the payment. smrt-ledgers has no closed periods today. If it gains
them, posting must refuse a closed date and the caller picks an open one.

It all happens in one transaction under the tenant money lock. Every invoice the
payment was applied to is recomputed and returns to `sent`, `viewed`, `partial`,
`overdue` (past due with nothing paid) or `draft` (never delivered). A part-paid
invoice stays `partial` when past due, as elsewhere; ask `isOverdue()`. Cancelled
and written-off invoices keep their status. Totals and tax do not change.

`requestId` is made by the caller and kept across retries. The same id, actor and
reason returns the first result with `replayed: true`. Anything else gets
`ALREADY_REVERSED`.

## Refusals

`PaymentReversalRefusedError` carries a `code` and a plain `publicMessage`.

| Code | When |
| --- | --- |
| `PROVIDER_COLLECTED` | `backendId`, `externalProvider`, `externalId`, a connected account or a native currency is set; a card or crypto payment has a `transactionId` or `backendTxRef`, even if a person typed it; a `PaymentIntent` or billing payment attempt points at it |
| `ALREADY_SYNCED` | `syncedAt` or a QuickBooks reference is set, or an `AccountingPaymentSync` row could exist at the provider (anything but a plain rejection) |
| `ALREADY_REVERSED` | reversed by another request |
| `HAS_REFUND_OR_CREDIT` | the payment was refunded, has a refund against it, or settled an invoice with an issued or refunded credit note |
| `HAS_PAYOUT` | a payout that has not failed was funded by it |
| `MANAGED_FUNDS` | a customer advance; use the [customer funds](customer-funds.md) commands |
| `IS_REFUND`, `NOT_RECORDED`, `NOT_FOUND` | not a payment received, never completed, or not this tenant's |
| `JOURNAL_UNAVAILABLE` | the original journal is missing or not posted |
| `ACCOUNT_INACTIVE` | an account in the original ledger journal has been turned off |
| `DATE_BEFORE_PAYMENT`, `INVALID_INPUT` | a date before the payment; a missing reason, actor or request id |

A `transactionId` or `backendTxRef` on any other method is taken as a typed reference, because
hosts store cheque and transfer references there. A host that collects bank
transfers through a provider must set `backendId` or `externalProvider`. Once a
payment is completed these references can be added or changed but not cleared.

## Reading allocations

The named readers on `PaymentAllocationCollection` (`findByPayment`,
`findByInvoice`, `findByPaymentAndInvoice`, `findByAllocator`, `findByDateRange`
and the totals) leave reversed rows out, so paid amounts, over-pay caps, refund
availability, accounting sync and the printed invoice all ignore them.
`findReversedByPayment` reads the history. `list()`, `get()` and the tenant
helpers return every row; a caller that sums those must skip rows with
`reversedAt`. Payment sums must count only `completed` payments.

Only the command can write these fields. A reversed payment or allocation cannot
be changed, deleted or applied again.
