# @happyvertical/smrt-inventory

Multi-location stock tracking for the smrt framework. Strictly industry-neutral — the same primitives serve apparel, furniture, automotive, CPG, electronics, and any other vertical that counts discrete units across locations.

## Installation

```bash
pnpm add @happyvertical/smrt-inventory
```

## Usage

### Set up SKUs, locations, and a stock service

```typescript
import {
  createStockService,
  InventoryLocationCollection,
} from '@happyvertical/smrt-inventory';
// The `@happyvertical/smrt-products` root entry pulls in Vite virtual
// modules (`@smrt/client` etc.) and won't resolve under plain Node /
// tsx. Import from the `/collections` subpath for server-side scripts,
// tests, and SSR runtimes that don't run the Vite plugin.
import { SkuCollection } from '@happyvertical/smrt-products/collections';

const db = { type: 'sqlite', url: 'app.db' };
const skus = await SkuCollection.create({ db });
const locations = await InventoryLocationCollection.create({ db });
const stock = await createStockService({ db });

const widget = await skus.create({
  productId: 'prod-1',
  code: 'WIDGET-001',
  barcode: '0123456789012',
  attributes: { finish: 'matte' },
});
await widget.save();

const warehouse = await locations.create({
  code: 'WH-EAST',
  name: 'Warehouse East',
  kind: 'warehouse',
});
await warehouse.save();
```

### Move stock through its lifecycle

Every method writes one (or two, for transfers) `StockMovement` audit rows so the ledger stays in lockstep with the materialized levels.

```typescript
// Inbound receipt — +qty available.
await stock.receive(widget.id!, warehouse.id!, 100, {
  sourceType: 'PurchaseOrder',
  sourceId: po.id,
});

// Reserve against an order — available → allocated.
// Throws InsufficientStockError if there isn't enough available.
await stock.reserve(widget.id!, warehouse.id!, 10, {
  sourceType: 'Contract',
  sourceId: order.id,
});

// Ship — removes from allocated, leaves the building.
await stock.fulfill(widget.id!, warehouse.id!, 10, {
  sourceType: 'Fulfillment',
  sourceId: shipment.id,
});

// Cycle count caught five extra units — non-zero signed delta.
await stock.adjust(widget.id!, warehouse.id!, 5, {
  sourceType: 'CycleCount',
  sourceId: count.id,
});

// Move stock between locations — writes transfer_out + transfer_in legs.
await stock.transfer(widget.id!, warehouse.id!, store.id!, 12, {
  sourceType: 'TransferOrder',
  sourceId: xfer.id,
});
```

### Query balances and the audit log

```typescript
import {
  StockLevelCollection,
  StockMovementCollection,
} from '@happyvertical/smrt-inventory';

const levels = await StockLevelCollection.create({ db });
const movements = await StockMovementCollection.create({ db });

// What's on hand at this location across every state?
const here = await levels.findByLocation(warehouse.id!);

// What's the available total for a SKU across all locations?
const availableTotal = await levels.totalForSku(widget.id!, 'available');

// What movements were caused by a particular contract?
const audit = await movements.findBySource('Contract', order.id);
```

### Catch the insufficient-stock error

```typescript
import { InsufficientStockError } from '@happyvertical/smrt-inventory';

try {
  await stock.reserve(widget.id!, warehouse.id!, 9999);
} catch (err) {
  if (err instanceof InsufficientStockError) {
    console.log(
      `Only ${err.available} available for ${err.skuId} at ${err.locationId}, requested ${err.requested}`,
    );
  } else {
    throw err;
  }
}
```

### Multi-tenancy

The inventory models (`InventoryLocation`, `StockLevel`, `StockMovement`, and the lot models `Lot`, `LotUsage`, `LotCorrection`, `LotDocument`, `LotStockLevel`) use `@TenantScoped({ mode: 'optional' })` with a nullable `tenantId`. The catalog shapes (`Sku`, `Product`, `ProductVariant`, `Material`) live in `@happyvertical/smrt-products` and carry their own tenant decoration there; the cross-package id refs flow through unchanged. Wrap mutations in `withTenant()` from `@happyvertical/smrt-tenancy` to scope queries automatically.

```typescript
import { withTenant } from '@happyvertical/smrt-tenancy';

await withTenant({ tenantId: 'tenant-a' }, async () => {
  // Every read/write through skus, locations, levels, movements, and the
  // StockService is filtered by tenant_id = 'tenant-a'.
  await stock.receive(widget.id!, warehouse.id!, 100);
});
```

### Opt-in DispatchBus wiring

The package ships handlers that bridge `contract:created` → `reserve()` and `fulfillment:shipped` → `fulfill()`. Off by default; install them explicitly in your `smrt.ts` to enable automatic stock motion:

```typescript
import { createDispatchBus } from '@happyvertical/smrt-core';
import { installInventoryDispatchHandlers } from '@happyvertical/smrt-inventory';

const bus = await createDispatchBus({ db });
const handlers = await installInventoryDispatchHandlers({
  dispatchBus: bus,
  db,
});

// In smrt-commerce (or your own code):
await bus.emit('contract:created', {
  contractId: order.id,
  lines: [{ skuId, locationId, qty }],
});

// Later, on shipment:
await bus.emit('fulfillment:shipped', {
  fulfillmentId: shipment.id,
  lines: [{ skuId, locationId, qty }],
});
```

Per-handler toggles (`installContractReserved`, `installFulfillmentShipped`) let consumers pick exactly the signals they care about. The `production_order:posted` handler is intentionally *not* installed here; that bridge lives in `@happyvertical/smrt-manufacturing`.

## API

### Models

| Export | Description |
|---|---|
| `InventoryLocation` | Physical or virtual stocking site with open-ended `kind`. |
| `StockLevel` | Materialized `(skuId, locationId, state) → qty` row. **Never mutate directly — use `StockService`.** |
| `StockMovement` | Append-only audit row. One per mutation; two for transfers. Carries a nullable `lotId`. |
| `Lot` | A batch (`kind: 'lot'`) or single unit (`'serial'`) with a number, attributes and status. **Write via `LotService`.** |
| `LotStockLevel` | Materialized `(lotId, locationId, state) → qty` row. **Written only by `StockService`.** |
| `LotUsage` | A lot used by a consumer (`consumerType` + `consumerId`; `'Lot'` for assemblies). Never deleted; `unlinked` instead. |
| `LotCorrection` | Append-only record of every correction, with reason, old and new value. |
| `LotDocument` | A stored file (an Asset id) attached to a lot. Detached, never deleted. |

### Collections

| Export | Description |
|---|---|
| `InventoryLocationCollection` | `findByCode`, `findByKind`, `findByPlace`, `findActive` |
| `StockLevelCollection` | `getLevel`, `findBySku`, `findByLocation`, `totalForSku`, `totalForLocation` |
| `StockMovementCollection` | `findBySku`, `findByLocation`, `findBySource`, `findByReason` |
| `LotCollection` | `findByLotNumber(number, { skuId? })` (case-insensitive) |
| `LotStockLevelCollection` | `getLevel(lotId, locationId, state?)`, `onHand(lotId, state?)` |
| `LotUsageCollection` | `findActiveForLot`, `findForConsumer` |
| `LotCorrectionCollection`, `LotDocumentCollection` | Read access |

All catalog shapes (`Product`, `Material`, `ProductVariant`, `Sku`) live in [`@happyvertical/smrt-products`](../products). This package adds the stock-motion layer (`InventoryLocation`, `StockLevel`, `StockMovement`, `StockService`) on top.

### Service

| Export | Description |
|---|---|
| `StockService` | The only sanctioned mutation surface. Six methods: `receive`, `reserve`, `release`, `fulfill`, `transfer`, `adjust`. |
| `createStockService({ db })` | Convenience factory. |
| `InsufficientStockError` | Thrown by `reserve` / `fulfill` / `transfer` / negative `adjust` when stock would go negative. Carries `skuId`, `locationId`, `state`, `requested`, `available`. |
| `LotService` / `createLotService({ db })` | Lots and serials: `receiveLot`, `correctLotNumber`, `correctAttributes`, `setStatus`, `recordUsage`, `unlinkUsage`, `attachDocument`, `detachDocument`, `history`, `traceForward`, `traceBack`, `withTransaction`. |
| `DuplicateLotError`, `LotInUseError`, `LotMismatchError`, `LotNotFoundError`, `LotCorrectionError` | Lot failures. |
| `installInventoryDispatchHandlers({ dispatchBus, db })` | Opt-in DispatchBus wiring for `contract:created` and `fulfillment:shipped`. |

### Lots and serials

Pass `lotId` to any `StockService` mutation and the same deltas are applied per lot (with the same non-negative rule) and the lot is stamped on every movement; SKU-level balances behave as before. `LotService` creates the lots. Receiving a lot moves no stock, so compose both in one transaction:

```typescript
await stock.withTransaction(async (tx) => {
  const lots = await createLotService({ db: tx.db });
  const lot = await lots.receiveLot({ lotNumber: 'B-1042', skuId, receivedQty: 40 });
  await tx.receive(skuId, locationId, 40, { lotId: lot.id });
});
await lots.recordUsage(lot.id, { consumerType: 'ProductionOrder', consumerId });
const trace = await lots.traceForward(lot.id);        // where it went
const sources = await lots.traceBack('ProductionOrder', consumerId); // where it came from
```

A lot number is not unique by default (one supplier lot can arrive on two receipts); pass `unique: true`, or `kind: 'serial'`, to make it so, or `idempotencyKey` to make a receipt retry-safe. A repeated `idempotencyKey` returns the first lot even if other fields differ, and a repeated `recordUsage` for one consumer returns the existing usage unchanged. `StockService` ignores `lot.status`; callers decide what a quarantined lot may do. Corrections always need a reason. No authorization is checked in the package; callers authorize and pass `actorProfileId`.

Existing deployments must generate and apply their normal smrt schema migration before using lots: five new tables (`inventory_lots`, `inventory_lot_stock_levels`, `inventory_lot_usages`, `inventory_lot_corrections`, `inventory_lot_documents`) and a nullable `lot_id` on `inventory_stock_movements` (UUID on PostgreSQL/DuckDB, text on SQLite). Existing rows and `StockLevel`'s unique key are unchanged; runtime reads do not create tables.

### Types

| Export | Description |
|---|---|
| `StockState` | `'available' \| 'allocated' \| 'wip' \| 'qc_hold' \| 'damaged'` |
| `InventoryLocationKind` | Open-ended classifier string |
| `StockMovementReason` | Canonical reason vocabulary (`'receipt'`, `'reservation'`, `'release'`, `'fulfillment'`, `'transfer_out'`, `'transfer_in'`, `'adjustment'`, `'production_consume'`, `'production_produce'`) plus free-form strings |

## Dependencies

| Package | Purpose |
|---|---|
| `@happyvertical/smrt-core` | SmrtObject / SmrtCollection / DispatchBus |
| `@happyvertical/smrt-tenancy` | Optional tenant scoping |
| `@happyvertical/sql` | Database adapter |

## License

MIT

### Database initialization

`StockService.create()` and transaction-scoped service construction initialize
their three collections sequentially. Each initialization checks framework
system tables on the shared connection; parallel probes can interfere on
DuckDB. This ordering does not change the single-transaction stock/audit contract
or provision application schema at runtime.

The package test suite covers cold SQLite/DuckDB initialization and repeated
transaction rollback. Set `SMRT_TEST_POSTGRES_URL` to an isolated PostgreSQL
database to exercise the same fixture on PostgreSQL.

### Reorder policies and movement actors

`stock.setReorderPolicy(skuId, locationId, reorderPoint, reorderQuantity?)`
sets nullable decimal metadata on the **available** stock row. It creates a
zero-balance row if necessary without inventing an audit movement. Values must
be finite and non-negative; `null` disables monitoring, and omitting the reorder
quantity clears its suggestion. Stock mutations preserve these settings.
`stock.levels.findBelowReorderPoint(locationId?)` returns visible available rows
whose quantity is **strictly less** than their configured point. Equality, unset
thresholds, and other states do not count. Both methods retain normal tenant
scoping and the setter participates in `stock.withTransaction()`.

Every mutation accepts `actorProfileId` alongside source attribution. It is a
nullable qualified reference to `@happyvertical/smrt-profiles:Profile`, copied to
every ledger row including both transfer legs. Omission records `null` for
legacy callers and unattended automation. Supply the profile ID from trusted
server context; this attribution field does not authorize the caller.

Existing deployments must generate and apply their normal smrt schema migration
before using these fields: add nullable decimal `reorder_point` and
`reorder_quantity` to `inventory_stock_levels`, and nullable profile-reference
`actor_profile_id` to `inventory_stock_movements` (UUID on PostgreSQL/DuckDB,
text on SQLite). Existing rows remain unset; runtime reads do not migrate tables.

### Svelte components

The optional `@happyvertical/smrt-inventory/svelte` entry exports:

| Component | Data / callback contract |
| --- | --- |
| `StockLevels` | `levels`, optional `locationId`; shows balance, reorder settings and low-stock status |
| `MovementHistory` | `movements`; read-only history with actor, source and note |
| `AdjustStockForm` | `skuId`, `locationId`, `onsubmit({ skuId, locationId, delta, reasonCode, note })` |
| `LocationList` | `locations`, optional `onedit(location)`; includes inactive locations |
| `LocationForm` | optional `location`, `onsubmit({ id?, code, name, kind, placeId, active })` |

The entry also exports structural browser-safe data types. Hosts load authorized
records and implement callbacks; components do not import database models, fetch
endpoints, or manage authentication. Route adjustment submissions through
`StockService.adjust`, attaching the trusted actor on the server. Save location
forms through `InventoryLocationCollection`; deactivate using `active: false`
rather than deleting history. Both forms accept `disabled`, prevent duplicate
submissions while awaiting callbacks, and display callback failures. Reorder
policy editing uses the service method above; stock quantities and movements
remain read-only outside the adjustment workflow.

## Localization

The server-safe `@happyvertical/smrt-inventory/i18n/catalog` export provides
`messageCatalog` with exact English (`en`) and Spanish (`es`) defaults, including
component and package-owned discovery text. Load this inventory when building
the request snapshot, before importing lazy components. Components read the
active `smrt-ui` i18n context and react to snapshot changes after mounting.
Caller-supplied names, identifiers, custom labels and unknown domain values stay
verbatim. Explicit formatting locales take precedence over the context locale;
shared date displays use UTC for consistent SSR and hydration.

Stock generated-field labels are cataloged by stable model and field identity,
including inherited appearances. Custom host labels and stored record values
retain their original text; localized help preserves the canonical schema
description as its fallback.


### Localization regression checks

The package test command includes the mounted en/es/en regression checks. To
run them on their own, use
`pnpm --filter @happyvertical/smrt-inventory exec vitest run --config vitest.localization.config.ts`.
Quantity displays retain the complete finite JavaScript Number precision with
locale grouping. Threshold predicates use the original quantities.


## Posting dated receipts and corrections

Use `StockService.postReceipt` and `postCorrection` for replayable stock commands.
Both require an active tenant scope and use the package IDs of an existing SKU
and inventory location in that tenant. A host may keep those IDs in its own
mapping and display the product name or its established SKU code. The host
supplies trusted actor attribution and authorizes the command before posting.

```ts
const result = await stock.withTransaction(async (tx) => {
  return tx.postReceipt({
    operationId,
    skuId,
    locationId,
    qty: 10,
    effectiveAt: '2025-09-17T00:00:00.000Z',
    reasonCode: 'harvest',
    sourceType: 'HarvestLog',
    sourceId: harvestId,
    actorProfileId,
  });
}, { requireTransaction: true });
```

A correction takes a nonzero signed `delta`, a required `reasonCode`, and an
optional `state` that defaults to `available`. Insufficient stock rejects the
correction. `effectiveAt` is the instant stored in `StockMovement.occurredAt`.
The movement's `created_at` records the server time. When the effective instant
is omitted, both timestamps take the same value.

Use a stable `operationId` for all attempts at the same business command. An
identical retry returns the same movement ID and timestamps, and changing the
request under that ID raises `StockOperationConflictError`. If concurrent
transactions contend, an adapter may reject one attempt. Retry its whole
transaction with the same ID. A matching replay will read the committed result.
In a composed transaction, bind each sibling collection to `tx.db`. Give those
sibling writes their own retry protection when needed. A failed posting during
the write phase causes the enclosing transaction to roll back even if the
callback catches the error.

A product with stock counting turned off in Products
(`Product.stockCounted = false`: labour, a service, a fee) is refused by a
receipt, correction, issue or reservation with `StockNotCountedError`, and
nothing is written. A fulfillment of a reservation accepted earlier still goes
through. Turn counting on for the product to keep stock for it.

Before enabling these commands, apply the normal smrt package migration to
install `inventory_stock_operation_receipts` and verify schema parity. The
movement and receipt are written in the same transaction as the stock level.
Existing movements retain their original `occurredAt` and `created_at` values.


### Reading stock levels (read-only)

`INVENTORY_STOCK_LEVELS_READ` and `resolveStockLevelQuery(reader, input)` answer
a stock question for one product, optionally at one location, through a
host-supplied permission-checked reader. The result is the exact quantity per
location and state, a list of at most ten alternatives when a product or
location name is ambiguous, or `not_found`. The lookup requires
`stocklevels.read`, `skus.read` and `inventorylocations.read`. It is separate
from `INVENTORY_STOCK_OPERATIONS`, so it does not change an approved recipe's
authority. The package stores no unit; the host supplies the approved unit.
When the reader supplies `isStockCounted` (use `stockCountedReader`), a product
whose stock is not counted answers `not_counted` and no quantity.

## Composing the stock recipe

The `inventory.stock` recipe offers `@happyvertical/smrt-inventory:stock` v1.
It maps `receive`, `correct`, `issue`, `reserve`, and `fulfill` to the shipped
`postReceipt`, `postCorrection`, `postIssue`, `postReservation`, and
`postFulfillment` operations. `inventoryStockRecipeSurface(host)` mounts them
with individual `inventory.stock.*` permissions. It is a core
`RecipeSurfaceFactory`: `StockRecipe` names it in `static operationSurface`, so
a host finds it in the manifest and calls it with its own
`RecipeSurfaceFactoryHost`. Its definition answers the question
`INVENTORY_STOCK_LOCATION_CHECK` (`'@happyvertical/smrt-inventory:stock-location'`,
subject `{ locationId }`) for other packages: a reason when the location is not
an active one of this tenant. The host's
`resolveActorProfileId(context, database)` resolves a trusted Profile ID for
the authenticated principal and active tenant. A caller the host has no
Profile for (a `null` or blank answer) is refused and nothing is written. A
host that keeps its own record of who ran each operation sets
`allowUnattributed: true`; then such a movement is written with no
`actorProfileId`. The command schemas take canonical package IDs and accept business source
attribution, effective time, reason, and note.

`postIssue` deducts available stock immediately. `postReservation` holds
available stock for an explicit source type and ID. `postFulfillment` takes
that source, the reservation operation ID, and the full reserved quantity.
It checks tenant, SKU, location, lot, source, and quantity against the original
reservation and consumes it once. It rejects a partial fulfillment or another
operation ID attempting to fulfill the same reservation. Exact retries return
the committed movement. Use dedicated locations for legacy pooled allocations
if both workflows are installed. A mounted correction can target available,
work-in-progress, quality hold, and damaged stock.

When composing with another recipe, set `requireTransaction: true` on the host
and return the SDK transaction handle from the host's `database()`. The Inventory
operation joins that connection through a savepoint. Let a failing participant
abort the outer business transaction. Standalone mounts can use the root
database and each command starts its own transaction. The existing operation
receipt migration covers these operations.
