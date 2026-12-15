# Commerce order actions

`postSale`, `issuePurchaseOrder`, and `receivePurchaseOrderLine` are exported
by `@happyvertical/smrt-commerce`. Hosts supply the trusted tenant and actor
separately from arguments and apply their own grants before invoking a command.
Each operation takes the database executor, the principal and its arguments.

Posting accepts a saved draft Order and freezes its priced lines. Issuing moves
a saved draft PurchaseOrder to Sent and records the approved receiving location
when supplied. A project may issue a standalone PO with no receiving location.
The explicit receipt workflow needs a location in the issue record. Issue never
records received stock.

To link a draft line to stock, set its Products `skuId` and ordered `unit`.
The package checks the SKU’s tenant and any existing line product or SKU code
when posting or issuing, then freezes the linkage. Unlinked lines participate in
Commerce totals. Receipt input must specify an issued linked line, its SKU,
unit, location and the actual positive quantity. Quantities use up to six
fractional digits. The receipt keeps its original remaining quantity even when
replayed later. Partial and full receipts keep the current contract status.

Each command records a tenant-scoped operation ID, actor, effective time, and
immutable evidence. Effective time uses an ISO 8601 UTC instant with optional
three-digit milliseconds and must describe a valid date. A receipt may be
recorded after its effective time if the effective time is on or after issue.
A changed input with the same tenant operation ID fails. Legacy Sent or Accepted
POs need a separate evidence migration before this receipt command can recognize
their issue. Continuing to use the original contract workflow requires no
reconstruction of earlier shipments as receipts.

The host must apply the Commerce manifest migration before enabling the
commands. It adds the optional line SKU and unit and the action evidence table
with a tenant/contract lookup index. Initialize tenant Commerce money settings
via `ensureCommerceTenant`. The commands participate in the tenant money
transaction. For a coordinated recipe, run Commerce and the bound sibling
operation under one admitted transaction and pass its executor to Commerce.
On an effect failure, abort the enclosing transaction to roll back the order
status and action evidence together with the effect. The recipe uses the
receipt ID as its durable source and the frozen linked lines as its inputs.
