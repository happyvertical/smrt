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

## Stock recipe policies

The market, warehouse, and purchase stock recipes use the approved
`@happyvertical/smrt-inventory:stock` interface version 1 through a named
`stock` binding. The market recipe issues available stock when posting a sale.
The warehouse recipe reserves available stock at acceptance and consumes those
exact reservations for a saved shipment covering all the posted stock lines. The
purchase recipe invokes receive only after an explicit receipt against the
issued PO. Each effect key derives from the Commerce action ID and source line.
Warehouse shipment evidence links to the sale action whose reservations it used.

Each stock recipe names its operations factory in `static operationSurface`
(`commerceMarketStockRecipeSurface`, `commerceWarehouseStockRecipeSurface`,
`commercePurchaseStockRecipeSurface`; `commerceStockRecipeSurfaces` is the same
three by recipe id). Each is a core `RecipeSurfaceFactory`: it takes the host
and nothing else. The host's `bindingSettings` hands back the trusted saved
provider and location identity and the unit approved for every linked Products
SKU, and its `check` asks the stock package whether the location is active
(`'@happyvertical/smrt-inventory:stock-location'`). The operation returns
`unavailable` if either hook is missing or the owner has yet to approve
settings. The package takes actor and tenant from the permitted operation
context. The host provides its transaction and scoped sibling invoker, and
rolls back if any sibling operation fails. Exact retries in the original
approved scope return the retained action without running a second effect.
The scope identity pins the
selected policy, saved provider binding and location. Commerce also checks each
affected frozen line against the current approved SKU and unit. Adding another
SKU to the approval preserves work on already approved lines. Changing a used
unit or choosing another location requires resolving the existing order before
continuing under the new approval.

Direct callers can continue using
`commerceStockRecipeSurface(recipeId, loadApprovedBinding, validateLocation)`.
The loader must return a named binding with `id`, `locationId` and `skuUnits`.
The installed provider must confirm the location on the same transaction.
For manifest-based mounting, select the matching factory and supply
`bindingSettings` and `check` through the host. Both paths need permission
checks and an active transaction. Vendor setup accepts
`commerceVendorRecipeSurface(host)` or `commerceVendorRecipeSurface()` and
requires a separate grant when mounted.

Earlier v1 receipts hashed the whole SKU/unit map. Their original approval
can still replay them and continue orders that use them. The earlier map
cannot be recovered from its digest, so a changed map cannot authorize a
continuation against v1 evidence. The runtime must verify the recipe
registration and reject a second active owner for the same event and effect,
including legacy dispatch.

## Lines that move no stock

Products marks a product whose stock is not counted with
`Product.stockCounted = false`: labour, a service, a fee. A market or
warehouse sale carries such a line like any other. It keeps its SKU, it is
priced and taxed, and it is in the posted totals. It needs no approved unit,
and Commerce never sends it to the stock provider. A line with no SKU link is
handled the same way.

Commerce reads the marker when the sale posts, inside the posting
transaction, and the action receipt keeps the answer: `lines` lists the lines
that moved stock and `unlinkedLineCount` counts the rest. A replay and a
warehouse shipment work from that receipt, so changing the marker later
changes nothing for a sale that is already posted: no line is added to it or
dropped from it, and Inventory still ships what the sale reserved. Undoing a
posted sale (`reverseMarketSale`) puts back the lines on that receipt and
nothing else, so no stock goes back for a line that moved none. Changing a
draft applies the same rule as creating one, and cancelling a draft touches
no stock.

One undo waits. If a product was counted when its sale posted and counting is
turned off afterwards, undoing the sale still asks the stock provider to take
that line back, and Inventory refuses a receipt for a product that is not
counted. The undo is refused whole: the sale stays posted and no stock moves.
It goes through once counting is on again. Commerce does not skip the line,
because the stock would then be short by that quantity when counting resumes.

A product that is counted again
before the sale posts needs an approved unit like any other counted line. A
sale of uncounted lines alone posts with no stock operation.

Short stock on a counted line still refuses the whole sale. Purchase orders
that receive stock are unchanged: every line names a counted product with an
approved unit, and a purchase draft that names an uncounted product is
refused. The rules live in `src/order-uncounted-lines.ts`.

## Native order drafts

The market stock recipe exposes `createDraftOrder` under
`commerce.stock.create-draft-order`. The purchase stock recipe exposes
`createDraftPurchaseOrder` under `commerce.stock.create-draft-purchase-order`.
Posting, issuing, and receiving each require their own permission. Native
hosts can keep generic lifecycle CRUD disabled and grant draft creation
separately.

Each stock recipe says which lists it keeps in `static keeps` (market: `Order`,
`ContractLineItem`, `CommerceOrderAction`; warehouse adds `Fulfillment` and
`FulfillmentLineItem`; purchase: `PurchaseOrder`, `ContractLineItem`,
`CommerceOrderAction`). A host that reads the manifest refuses
generic create, update and delete on those lists while the recipe is on.

Supply an operation ID, UTC effective instant, uppercase supported currency,
an active customer or vendor for the same tenant, and one to 100 lines.
An optional business reference is trimmed and retained with the draft and
its action receipt. Use up to 80 characters.
Each line takes a distinct approved SKU, positive quantity with at most six
decimal places, and the explicitly agreed unit price in integer minor units.
The command looks up current tenant-owned SKU and product records, snapshots
their linkage and description with the approved unit, and uses the existing
Commerce tax and total calculation. The command owns the item description,
SKU code, unit, initial status, discount and tax fields.

The SDK transaction commits a real DRAFT Order or PurchaseOrder, its lines,
and the creation receipt together. Draft creation has no sibling stock
operation. Retrying the same intent in the same approved binding and with the
same actor returns the retained snapshot, even if a product name later changes.
Changing an accepted request under the same operation ID returns a conflict.

## Correcting market sales

`commerce.market-stock` also offers three corrections (#6496), one
`CommerceOrderAction` each, with the same operation ID and replay rules:

| Operation | Accepts | Does |
|---|---|---|
| `changeDraftOrder` | a DRAFT Order | Takes the full new content. Lines match by `skuId` and keep their identity, discount and tax choice; others are added or deleted. Units come from the current approval. The receipt keeps the `previous` content. |
| `cancelDraftOrder` | a DRAFT Order | Sets CANCELLED. Skips the unit check, so a draft that can no longer be posted can still be closed. |
| `reverseMarketSale` | an ACCEPTED Order with a retained `sale-post` receipt | Sets CANCELLED and receives the receipt's own lines back through the `reversal-stock` effect, reason `sale-reversal`. The receipt links `saleActionId`. |

A reversal ignores today's units and hidden products: it returns what was
issued. It refuses another stock location, a date before posting, and a live
invoice, payment or delivery. Changing or cancelling a draft refuses the same
linked records, since a deposit can be taken before posting. A payment
[reversed](payment-reversal.md) as a mistake no longer counts. On the day of
posting, the undo is stamped no earlier than the sale. Posted orders, their
lines and stock movements are never edited or deleted.

A hidden SKU (`active: false`) keeps its approved unit, so binding validation
accepts it; otherwise hiding one product would pause recording. Only new draft
lines need an active SKU. `openOrderCodeReason` tells a host why a SKU code
cannot change while a draft order still carries it.

Adding these operations changes the approval fingerprint. An app approved
before them asks its owner once to review recording again, with the saved
choices filled in.

Commerce owns the native stock binding settings reader. Use
`normalizeCommerceStockBindingSettings` to read the saved location and SKU
units with their existing binding identity. Review the choices with
`validateCommerceStockBindingSettings` using the installed stock provider's
location validator. The surface's definition carries both as
`bindings.stock` (`normalize`, `validate`), so a host approves settings
without naming Commerce, and the command rechecks the selected location (the
host's `check`) and catalog in its transaction. The definition's `checks`
answer `'@happyvertical/smrt-products:sku-code-change'` with
`openOrderCodeReason`.
A valid choice names an active tenant SKU and its current tenant Product.
SKU units come from the approved settings. Product availability can change
independently, including when a receipt replenishes an empty product.
