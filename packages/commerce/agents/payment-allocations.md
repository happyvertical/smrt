# Payment allocation integrity

`PaymentAllocation.save()` owns the financial boundary for every direct or
collection write. Both payment and invoice must exist, belong to the same
exact tenant (global is distinct), have the same customer and currency, and
have room for the positive safe-integer minor-unit amount. Zero-total invoices
have no room. Missing or zero-total invoice fixtures no longer bypass the cap.
Pending payments remain allocatable; this command does not establish settlement
proof. Generated REST/MCP/CLI allocation writes remain closed. Applications
must authorize the actor before invoking these backend commands.

Use `PaymentAllocationCollection.allocatePayment({ paymentId, allocations,
allocatedBy })` for a split. Each allocation is `{ id, invoiceId, amount }`, with
a caller-generated stable UUID retained across retries. Exact replay
reuses the existing rows without applying money again; an existing id with
different parents or amount fails. Replay preserves an already-paid invoice's
recorded payment date. Reversing
payment clears that date; reaching full payment again records the new date.
The complete batch and invoice payment-status refresh share one transaction. Invoices must
already be in a status that permits payment (normally SENT); WRITTEN_OFF retains
its terminal status. A failed leg rolls back every leg and parent revision.
Direct allocation saves continue to leave status refresh to the caller. Allocation
writes advance both parent revisions: reload a previously held parent with
`await parent.loadFromId()` before applying later edits or status refresh.
Stale parent saves continue to fail the core revision guard; no implicit
revision refresh bypasses another editor. In-package billing follows this rule.

Once inserted, allocation tenant/payment/invoice identity is immutable. Amount
corrections are capped against the other allocations. Parent saves reject
changes to tenant, customer, currency or amount that would invalidate committed
allocations. A payment may be increased or reduced to its allocated total;
invoice totals continue to derive from persisted invoice lines where present.
Standalone payments remain saveable when allocation storage has not been
provisioned. An existing allocation table always participates in validation;
storage probes and permission errors propagate instead of disabling the guard.

All participating writes bind collections to the owning transaction executor.
They claim parent revisions before reading balances. Concurrent writers can
receive a revision conflict or database serialization failure; reload and retry
the complete transaction with the same allocation ids. Never retry only the
last leg inside an already failed transaction. PostgreSQL Repeatable Read
snapshots fail closed through the same revision writes. SQLite serializes the
owning write transaction. DuckDB is not a supported commerce allocation store:
the existing declared foreign keys require ON UPDATE CASCADE, which its DDL
boundary explicitly refuses; no weaker schema is substituted.

### Undelivered invoice payment progress

Allocation may move an undelivered DRAFT invoice to PARTIAL or PAID without a
customer delivery event. Neither operation invents `sentAt` or `viewedAt`.
After allocations are removed, reload the parent and call
`updatePaymentStatus(remainingTotal)` and `save()` within the caller transaction.
Zero remaining allocations restore DRAFT only for an undelivered invoice;
a delivered invoice returns to SENT/VIEWED according to its delivery history.
DRAFT cannot conceal positive allocations. A DRAFT save checks both its supplied
delivery timestamps and the currently persisted timestamps, so clearing them
locally during reversal cannot bypass the undelivered requirement. This guard
does not introduce an immutable lifetime delivery-history record.

If a prepaid invoice is actually delivered later, call `markSent()` and save.
For PARTIAL/PAID invoices it records the first `sentAt` while preserving payment
status, paid amount, paid date and any existing view timestamp. Repeating this
call preserves the first send timestamp. It records the caller's delivery
event; it does not send a customer message or manufacture earlier delivery.


## Original settlement dates (#4099)

`Payment.recordPayment` and `recordRefund` accept optional `effectiveOn`, a strict
real `YYYY-MM-DD` calendar date. Explicit dates set the posted journal and `paidAt`
to noon UTC on that date; omission preserves current-clock ordinary posting.
Customer-funds commands retain their reviewed date and reject a conflicting
explicit override. Recording cash evidence does not initiate a provider transfer.
Completed or refunded payment settlement dates and journal identities are immutable,
including direct save; correcting evidence requires the explicit
[reversal command](payment-reversal.md).
Posting retains the caller transaction and rejects duplicate completion.

Validation: shared payment-posting contracts and customer-funds proofs pass on
SQLite and PostgreSQL (55 passed, one PostgreSQL-only case skipped in the SQLite
lane). They cover leap-day settlement, malformed/impossible dates, immutable
reloads, duplicate posting, rollback, concurrency and conflicting managed dates.
Package typecheck/Svelte check (zero errors/warnings) and build pass. Initial
failures retained in the MVP evidence identified the missing direct-save date
freeze and an order-dependent journal assertion; both were corrected.

## Allocation deletion versus retained-refund reservation (#4063 / PR #4101)

Deletion claims the persisted Payment revision in its owning transaction before
checking provider or customer-funds authority. It holds that revision through the
allocation DELETE. A retained-refund reservation uses the same Payment revision
claim when saving its binding, so a stale unbound parent read cannot authorize
removal after the provider reservation commits. If deletion commits first, the
provider reservation must fail its stale Payment claim before provider I/O.
Ordinary deletion advances the Payment revision; reload held Payment instances
before subsequent edits. Invoice status refresh remains caller-owned.

The accepted review fix is high risk because concurrent deletion could remove
settlement evidence already reserved by an external accounting operation. No API,
schema, accounting mapping or bank execution contract changes.

| Behavior / reachable trigger | Positive / negative case | Actor / executor / runtime | External edge / focused evidence |
| --- | --- | --- | --- |
| Direct allocation deletion | Ordinary unbound row deletes; failed outer transaction preserves row and parent revision | Active owning tenant; one caller transaction; SQLite and PostgreSQL | No bank I/O; dedicated allocation-delete suite |
| Existing provider binding | Protected row remains and rejected delete rolls back parent revision; foreign tenant cannot delete | Owning versus foreign active tenant; transaction-bound parent claim; both dialects | Public retained-refund sync plus immutable binding readback |
| Claimed deletion commits first | Provider reservation reaches its Payment revision claim, then fails without binding, refund reservation or provider I/O | Separate native PostgreSQL transactions; deterministic claim barriers | Public refund operation fails closed after its stale settlement evidence is removed |
| Stale unbound parent read | Provider reservation commits while delete is paused, then stale delete fails and exact allocation remains | Separate native PostgreSQL transactions; deterministic read barrier | Real public provider saga with fake provider port; exact retry creates no extra provider operation |

The PostgreSQL concurrency interleaving is intentionally not run on SQLite:
SQLite serializes the owning write transaction instead of allowing PostgreSQL's
stale-read interleaving. Shared mutation/rollback/tenant/binding cases run on both.
The dedicated native test must fail against the pre-fix implementation before
claiming regression coverage. External outcome recovery and malformed provider
inputs are unchanged and covered by the retained-accounting suite; no new provider
request shape is introduced here.

Focused validation: the dedicated SQLite/PostgreSQL test file passes all four
cases; both PostgreSQL races use real independent transactions and explicit
method barriers, without sleeps or mocked database results. The stale deletion
case fails against the unchanged base because deletion succeeds after provider
reservation. Existing SQLite allocation-integrity and customer-funds suites also
pass (19 cases), including the managed reversal caller. Scoped model/test
TypeScript passes. Run the dedicated PostgreSQL proof with the standard managed
`run-with-ci-postgres.mjs` wrapper; it creates and cleans its own database.
