# @happyvertical/smrt-inventory

Multi-location stock tracking. Strictly industry-neutral — the same primitives serve apparel, furniture, automotive, CPG, electronics, and any other vertical that counts discrete units across locations.

## Models

| Model | Purpose |
|---|---|
| _(catalog shapes — `Product`, `Material`, `ProductVariant`, `Sku` — live in `@happyvertical/smrt-products`)_ | Sku is the smallest sellable / countable unit; its `attributes` JSON carries axis-value pins. ProductVariant is the per-product axis declaration. Import either from `@happyvertical/smrt-products` directly. |
| `InventoryLocation` | Warehouse / factory / retail / in-transit / virtual. Open-ended `kind` string. Optional `placeId` references `@happyvertical/smrt-places`. `conflictColumns: ['code', 'tenant_id']`. |
| `StockLevel` | Materialized `qty` for a `(skuId, locationId, state)` tuple. Upserted in place. **Mutated only by `StockService`.** States: `available`, `allocated`, `wip`, `qc_hold`, `damaged`. |
| `StockMovement` | Append-only audit log. Every `StockService` mutation writes one (or two for `transfer`). `sourceType` + `sourceId` carry cross-package attribution. |

| `Lot` | A traceable batch or serial (`inventory_lots`). `conflictColumns: ['identity_key','tenant_id']`, every create insert-only. **Written only by `LotService`.** |
| `LotStockLevel` | Per-lot balance for `(lotId, locationId, state)` (`inventory_lot_stock_levels`). **Mutated only by `StockService`** when `lotId` is passed. |
| `LotUsage` | A lot used by a consumer: the trace edge. Never deleted; `status: 'unlinked'` after a correction. `consumerType: 'Lot'` marks assembly lineage. |
| `LotCorrection` | Append-only correction trail (`conflictColumns: ['id']`); reason mandatory. |
| `LotDocument` | Asset attached to a lot (`assetId` is a cross-package ref); detached, never deleted. |

All inventory models (`InventoryLocation`, `StockLevel`, `StockMovement`, and the lot models) use `@TenantScoped({ mode: 'optional' })` + nullable `tenantId` so they can be used either tenant-scoped or globally. The catalog shapes (`Product`, `Material`, `ProductVariant`, `Sku`) live in `@happyvertical/smrt-products` and carry their own tenant decoration there.

## StockService — the only sanctioned way to mutate stock

```typescript
import { createStockService } from '@happyvertical/smrt-inventory';

const service = await createStockService({ db });
await service.receive(skuId, locationId, qty, { sourceType, sourceId });
await service.reserve(skuId, locationId, qty, { sourceType, sourceId });
await service.release(skuId, locationId, qty, { sourceType, sourceId });
await service.fulfill(skuId, locationId, qty, { sourceType, sourceId });
await service.transfer(skuId, fromLocId, toLocId, qty, { sourceType, sourceId });
await service.adjust(skuId, locationId, delta, { sourceType, sourceId });
```

| Method | Behavior | Movement reason |
|---|---|---|
| `receive` | +qty available — purchase receipt, return, production produce | `receipt` |
| `reserve` | available → allocated. Throws `InsufficientStockError` on overdraw | `reservation` |
| `release` | allocated → available (order cancel) | `release` |
| `fulfill` | -qty allocated. Stock leaves the building | `fulfillment` |
| `transfer` | move stock between locations (writes two movements) | `transfer_out`, `transfer_in` |
| `adjust` | signed delta — cycle counts and one-off corrections | `adjustment` |

All methods reject zero / negative / non-finite quantities except `adjust`, which accepts non-zero signed deltas. Negative deltas that would drive a state below zero throw `InsufficientStockError`.

## Products whose stock is not counted (#6503)

Products marks labour, services and fees with `Product.stockCounted = false`.
`postReceipt`, `postCorrection`, `postIssue` and `postReservation` read the
SKU's product in the posting transaction and refuse such a product with
`StockNotCountedError`, a `StockPostingValidationError`. The mounted `inventory.stock` surface answers
`invalid` with the same plain message. Nothing is written. A replay of a
posting that was accepted earlier still returns its receipt. Turning counting
off on a product that already has stock leaves its levels and movements as
they are and stops new receipts, corrections, issues and reservations until
counting is turned on again. `postFulfillment` is not refused: it finishes a
reservation that was accepted while the product was counted, so stock an
order already holds can still leave. A missing marker (an older row) means
counted.

The raw methods in the table above (`receive`, `reserve`, `adjust`,
`transfer` and the rest) do not read the catalog and do not check the marker.
A caller that composes them checks first with `stockCountedReader`.

`stockCountedReader({ database, tenantId })` answers per SKU and reads each
SKU once. Hand it to `StockLevelsReader.isStockCounted` and
`resolveStockLevelQuery` returns `{ status: 'not_counted', product }` for
such a product, not a zero. A list of levels is not filtered by the marker:
a product that had stock when counting was turned off keeps its level rows,
and they show in a list until counting is turned on again and they are
corrected. The same function is there for a caller that wants them left out.

## Stock-level reads (#6293)

`INVENTORY_STOCK_LEVELS_READ` and `resolveStockLevelQuery(reader, input)`
(`src/stock/levels-read.ts`) let a host answer "how much X is at Y" without
writes. They are deliberately **not** in `INVENTORY_STOCK_OPERATIONS`: adding an
operation to the shipped `stock` offer changes every approved tenant's authority
fingerprint and forces re-approval. The definition is an `effect: 'read'`
operation under `stocklevels.read`; the host also requires `skus.read` and
`inventorylocations.read` (`STOCK_LEVEL_READ_PERMISSIONS`) so labels are never
replaced by raw ids. The host supplies a permission-checked, tenant-scoped
reader; the resolver imports no stock writer. It returns the exact stored
quantity, up to ten scoped alternatives (`ambiguous`), `not_found`, or
`too_many`, and never guesses between candidates. Units are not stored here: the
host passes the owner-approved stock-binding unit, or `unitConflict` when
approved bindings disagree. Older hosts without the export simply do not offer
the lookup.

## The stock recipe's operations export

`StockRecipe.operationSurface` names `inventoryStockRecipeSurface`, a core
`RecipeSurfaceFactory`: `(host) => definition`, the one shape every package's
recipe surface has (`packages/core/agents/recipes.md`). Keep it that shape. A
host finds it in the manifest and calls it with its `RecipeSurfaceFactoryHost`;
add nothing a host must pass that is not on that contract (extend the contract
in core instead). The root entry it is exported from must stay loadable in
plain Node with no UI code so applications can import it in a worker thread.
Applications can exercise the import graph in their own worker tests.

## First-use stock location

The native `inventory.stock` surface exposes `setupLocation` under the
`inventory.stock.setup-location` permission. The host grants this operation
to a verified human owner after explicit setup confirmation. Give it the
owner's chosen `name` and a stable `operationId` from that submission. It
returns the tenant-owned location's ID, code, and name without writing any
stock levels or movements.

The operation records its submission using core's transaction-backed
`runOnce`. It creates the first location with a stable tenant-specific ID and
code, or reuses a single active exact-name location. If the current tenant
has several locations or its sole location has a different name or is
inactive, choose an authorized existing location in the host instead. The
host still verifies the selected location when approving a stock binding.
`isActiveInventoryStockLocation` checks the exact location ID and tenant on
the supplied executor. Use it when reviewing a binding and again when the
composed operation executes. The exported stock model lists identify
protected evidence and the internal storage that StockService needs.

## LotService — lots and serials (additive, #3459)

`createLotService({ db })` (with `withTransaction`, same pattern as `StockService`) is the only writer of the lot tables. `receiveLot` records identity only and moves no stock; compose with `StockService` in one transaction via `createLotService({ db: tx.db })`. Passing `lotId` to a `StockService` mutation applies the same deltas to `LotStockLevel`, enforces non-negative at lot level (`InsufficientStockError.lotId`), validates the lot (`LotNotFoundError`, `LotMismatchError` when `lot.skuId` differs), and stamps `StockMovement.lotId`.

- `Lot.identityKey` is the only DB-unique key: `u:<kind>:<sku>:<SEARCHKEY>` for unique lots and all serials (hashed if over 160 chars), `k:<idempotencyKey>` for idempotent receipts, else a random `r:` key. So a lot number repeats by default (one supplier lot, two receipts); `DuplicateLotError` only for unique ones.
- Corrections (`correctLotNumber`, `correctAttributes`, `setStatus`, `unlinkUsage`, `detachDocument`) require a reason, are refused when nothing changes, and write a `LotCorrection`. They `save()` the lot so concurrent changes conflict on its revision; retry the loser.
- `recordUsage` is idempotent per consumer; `exclusive` (default for serials) throws `LotInUseError` for a second consumer.
- `traceForward(lotId)` / `traceBack(consumerType, consumerId)` follow `consumerType: 'Lot'` usages with a path-based cycle guard and `depth` (default 10).
- `StockService` does not consult `lot.status`: callers decide what a quarantined or void lot may do. A repeated `idempotencyKey` returns the first lot even if the other fields differ; a repeated `recordUsage` for the same consumer returns the existing usage unchanged (its `qty` is ignored).
- No authorization inside the package; callers authorize. Nothing assumes an id format, so a consumer's data migration may insert rows with its own ids.
- Schema upgrade is additive: five new tables and one nullable column, `inventory_stock_movements.lot_id`. `StockLevel`'s unique key is unchanged. Runtime never creates schema: generate and apply the normal migration first (`smrt doctor --db`); no data copy is needed.

## Opt-in DispatchBus hooks

Off by default. Wire them up explicitly in the application's `smrt.ts`:

```typescript
import { installInventoryDispatchHandlers } from '@happyvertical/smrt-inventory';

const handlers = await installInventoryDispatchHandlers({
  dispatchBus: bus,
  db, // or stockService: existingService
});
```

This subscribes to:
- `contract:created` → calls `service.reserve()` for every line inside one `stockService.withTransaction(...)`, attributed to `('Contract', payload.contractId)`
- `fulfillment:shipped` → calls `service.fulfill()` for every line inside one `stockService.withTransaction(...)`, attributed to `('Fulfillment', payload.fulfillmentId)`

Both handlers are atomic across lines: a shortfall on line N rolls back lines 1..N-1 so the event is all-or-nothing. Without this guarantee, `DispatchBus` would only log the async handler error and a partially-reserved (or partially-fulfilled) contract would have no compensating event to fix it.

Per-handler toggles: `installContractReserved`, `installFulfillmentShipped`. The `production_order:posted` hook is deliberately not installed here — it depends on the BOM model and ships in `@happyvertical/smrt-manufacturing` (issue #1250).

## Schema migration (Phase 1 release)

The `Sku` model moved out of this package and into `@happyvertical/smrt-products`. Previously it lived in this package's `inventory_skus` table; it now lives in `product_skus` over there.

**Upgrade procedure** for deployed consumers:

1. **Create the destination table with the explicit migration workflow first.** Runtime never creates application schema, so booting the new version does not create `product_skus`. With `@happyvertical/smrt-products` registered, generate and apply the normal migration (`smrt db:status`, then `smrt db:migrate`) and confirm `smrt db:status --parity` is clean. That creates `product_skus` with the right primary key, NOT NULL, UNIQUE (`code`, `tenant_id`), and indexes derived from the `Sku` model decorators; a raw `CREATE TABLE AS SELECT` would strip them. Do this before step 2 so the keys and indexes exist before any rows are copied.

2. **Idempotently copy rows across.** SQLite + Postgres:

   ```sql
   BEGIN;
   INSERT INTO product_skus (
     id, slug, context, created_at, updated_at,
     tenant_id, product_id, code, barcode, name,
     attributes, weight_grams, parent_sku_id, active
   )
   SELECT
     id, slug, context, created_at, updated_at,
     tenant_id, product_id, code, barcode, name,
     attributes, weight_grams, parent_sku_id, active
   FROM inventory_skus
   WHERE NOT EXISTS (
     SELECT 1 FROM product_skus p WHERE p.id = inventory_skus.id
   );
   COMMIT;
   ```

3. **Drop the legacy table** once you've verified row counts match:

   ```sql
   DROP TABLE IF EXISTS inventory_skus;
   ```

`StockLevel.skuId` and `StockMovement.skuId` carry plain string ids that still resolve to the same rows after the rename, so no inventory data has to move.

## Gotchas

- **Movements are append-only.** The materialized `StockLevel` row is derived state; the `StockMovement` ledger is the source of truth. Never let CRUD UIs expose update/delete on the movement table. If you find yourself wanting to "fix" a movement row, write a compensating `adjust()` call instead.
- **Never call `StockLevel.create()` or `save()` directly.** Going around `StockService` silently desyncs the audit log and breaks cycle counts.
- **Cross-industry constraint.** This package's vocabulary stays generic: `InventoryLocation`, `StockLevel`, `StockMovement`. Apparel-specific concepts (`Style`, `Makeup`, `Colorway`, fashion `Season`, tech-pack metadata) and their analogues in furniture / automotive / CPG live in the relevant template package, never here. PRs that introduce industry vocabulary should be rejected.
- **Cross-package references are plain strings.** `skuId`, `placeId`, `sourceId` — all plain string ids, never `@foreignKey()`. The raw stock-motion methods only ever read StockLevel/StockMovement; they don't follow `skuId` back to the catalog's Sku table, so the layering stays loose. Only the replayable postings read the catalog: the SKU, and its product's `stockCounted` marker.
- **`conflictColumns` include `tenant_id`** on `InventoryLocation` and `StockLevel`. NULL-matching semantics (`(code, NULL) IS NOT DISTINCT FROM (code, NULL)`) are handled by `@happyvertical/sql >= 0.74.0` natively, so two saves with the same `(code, NULL)` tuple correctly merge in place. Pass `nullsDistinct: true` at the sql layer to opt back into NULL-distinct semantics.
- **Atomic per-method, transactional across composition.** Each `StockService` mutation (`receive` / `reserve` / `release` / `fulfill` / `transfer` / `adjust`) wraps every write in a single `db.transaction(...)` (via `@happyvertical/sql >= 0.74.0`). Partial failure rolls the whole call back — level writes and the matching `StockMovement` audit row commit together or not at all. `transfer` writes both legs (source decrement, destination increment, and both audit rows) inside one tx, so a failure mid-`transfer` is fully reverted.
  Callers composing multiple `StockService` calls into one logical unit (e.g. consuming materials line-by-line for a production order) should wrap them in `await stockService.withTransaction(async (tx) => { ... })` — `tx` is a tx-bound `StockService` with the same public API; mutation calls inside the callback share one transaction and either all commit or all roll back.
  If the underlying SQL adapter does not expose `transaction()` (extremely rare — all four built-in `@happyvertical/sql >= 0.74.0` adapters implement it), the service degrades to non-atomic serial writes and emits a one-time `console.warn`.
- **Concurrent reservations: tightened, not bulletproof.** `@happyvertical/sql >= 0.74.0` serialises null-aware *upserts* via a per-key in-process lock (SQLite) or advisory lock (Postgres). That lock fixed the row-creation race (issue #1246) — two concurrent `create()` calls on the same conflict-column tuple no longer race the underlying `INSERT ... ON CONFLICT`. The first `StockLevel` row for a key is now created insert-only (#3204): a concurrent first write fails on the unique key and its transaction rolls back (retry it) instead of upserting over the winner's qty. It does NOT serialise the read-modify-write compound that `reserve` / `fulfill` / `transfer` / `adjust` perform on an existing row: each method reads the current level (`SELECT`), computes the new value in JS, then writes it back (`UPDATE` via `save()` on the loaded row). The whole compound is inside one `db.transaction(...)` from round-3, so the level write and audit row commit together — but two concurrent transactions on the same `(skuId, locationId)` can each see the same starting balance, compute the same decrement, and double-spend. Awaited (serial) calls always behave correctly. Use a job queue (e.g. `@happyvertical/smrt-jobs`) or your own mutex when you need hard atomicity across concurrent callers. The full fix is `SELECT ... FOR UPDATE` inside the same transaction (Postgres) or upgrading the journal mode (SQLite); deferred until we see a real high-contention workload that warrants it.

## Source attribution

Every `StockMovement` carries `sourceType` + `sourceId` so downstream queries can reconstruct "what caused this movement". Conventions used by the built-in dispatch handlers:

| sourceType | Emitter | Note |
|---|---|---|
| `Contract` | `smrt-commerce` `contract:created` | All reservation/release/fulfilment legs caused by a contract |
| `Fulfillment` | `smrt-commerce` `fulfillment:shipped` | Outbound shipment |
| `PurchaseOrder` | (your code) | Inbound receipt |
| `CycleCount` | (your code) | Adjustments from physical counts |
| `TransferOrder` | (your code) | Both legs of a transfer |
| `ProductionOrder` | `smrt-manufacturing` (issue #1250) | Materials consumed + finished goods produced |

## Replenishment and browser components

`StockService.setReorderPolicy()` is the sanctioned metadata writer for nullable
`StockLevel.reorderPoint` / `reorderQuantity` on the available SKU/location row.
It does not change quantity or emit a movement. `findBelowReorderPoint()` uses
public tenant-filtered collection reads and strict less-than semantics.
`StockMutationOptions.actorProfileId` propagates to every movement, including
both transfer legs; null retains compatibility for automation. It is a qualified
cross-package profile reference, not an authorization decision.

`src/svelte/` exports data-driven components through `./svelte`. Server callers
own authentication and persistence callbacks; never import backend models into
this entry or expose ledger mutations as CRUD. Package `typecheck` includes
Svelte checks and `test` includes DOM component tests. See README for the public
props, service contracts, and additive schema upgrade requirements.

Named location intake uses the existing owner-approved `setupLocation` operation with
`mode: 'named'`. It reuses exactly one active tenant-owned exact-name match, rejects
ambiguous/inactive matches, or inserts a deterministic tenant/name identity. Omit
mode to retain the original first/sole-location behavior. Replay binds name and mode.
