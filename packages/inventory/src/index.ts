/**
 * @happyvertical/smrt-inventory
 *
 * Multi-location stock tracking for the SMRT framework. Strictly
 * industry-neutral: the same primitives serve apparel, furniture,
 * automotive, CPG, electronics, and any other vertical that needs to
 * count discrete units across locations.
 *
 * **Layering**
 *
 * Catalog shapes (`Product`, `Material`, `ProductVariant`, `Sku`) live
 * in `@happyvertical/smrt-products`. This package adds the
 * stock-motion layer on top: where the unit lives, how many are there,
 * and an append-only ledger of every change.
 *
 * - {@link InventoryLocation} — physical or virtual stocking site.
 * - {@link StockLevel} — materialized `(skuId, locationId, state) → qty`
 *   view; mutated only by {@link StockService}.
 * - {@link StockMovement} — append-only audit log of every mutation.
 *
 * **The only sanctioned way to change `qty`** is the
 * {@link StockService} (`receive` / `reserve` / `release` / `fulfill` /
 * `transfer` / `adjust`). Each call writes one (or two, for transfers)
 * StockMovement rows so the audit ledger stays in lockstep with the
 * materialized levels.
 *
 * Consumers typically import from both packages:
 *
 *     // Vite apps can import from the products main entry:
 *     import { Sku, ProductVariant } from '@happyvertical/smrt-products';
 *     // Non-Vite runtimes (Node scripts, tsx, plain SSR) MUST use the
 *     // /models or /collections subpath to skip the Vite virtual modules
 *     // wired into the main entry:
 *     import { Sku } from '@happyvertical/smrt-products/models';
 *     import { SkuCollection } from '@happyvertical/smrt-products/collections';
 *
 *     import { StockService, InventoryLocation } from '@happyvertical/smrt-inventory';
 *
 * We deliberately do NOT re-export catalog shapes from this barrel
 * because the products main entry pulls in vite virtual modules — that
 * would complicate downstream test setups in packages that depend
 * transitively on inventory.
 *
 * @packageDocumentation
 */

// Self-register this package's manifest before any @smrt() decorator
// fires downstream. Must come first so the side effect runs ahead of
// the class module loads below. See __smrt-register__.ts for the
// issue #1132 context.
import './__smrt-register__.js';

// ─────────────────────────────────────────────────────────────────────────────
// Collections
// ─────────────────────────────────────────────────────────────────────────────
export {
  InventoryLocationCollection,
  LotCollection,
  LotCorrectionCollection,
  LotDocumentCollection,
  LotStockLevelCollection,
  LotUsageCollection,
  lotSearchKey,
  StockLevelCollection,
  StockMovementCollection,
} from './collections/index.js';

// ─────────────────────────────────────────────────────────────────────────────
// Models (and per-model options interfaces)
// ─────────────────────────────────────────────────────────────────────────────
export {
  InventoryLocation,
  type InventoryLocationOptions,
  Lot,
  LotCorrection,
  type LotCorrectionOptions,
  LotDocument,
  type LotDocumentOptions,
  type LotOptions,
  LotStockLevel,
  type LotStockLevelOptions,
  LotUsage,
  type LotUsageOptions,
  StockLevel,
  type StockLevelOptions,
  StockMovement,
  type StockMovementOptions,
  StockOperationReceipt,
} from './models/index.js';
export {
  inventoryStockActivationModelIds,
  inventoryStockProtectedModelIds,
  inventoryStockSetupOperation,
  StockRecipe,
} from './recipes.js';
// ─────────────────────────────────────────────────────────────────────────────
// Services and dispatch-bus hook helpers (opt-in)
// ─────────────────────────────────────────────────────────────────────────────
export {
  type AttachDocumentInput,
  type ContractCreatedLine,
  type ContractCreatedPayload,
  createLotService,
  createStockService,
  DuplicateLotError,
  type FulfillmentShippedLine,
  type FulfillmentShippedPayload,
  type InstalledInventoryDispatchHandlers,
  type InstallInventoryDispatchHandlersOptions,
  InsufficientStockError,
  installInventoryDispatchHandlers,
  type LotChangeOptions,
  LotCorrectionError,
  LotInUseError,
  LotMismatchError,
  LotNotFoundError,
  LotService,
  type LotServiceOptions,
  type ReceiveLotInput,
  type RecordUsageInput,
  type StockCorrectionInput,
  type StockFulfillmentInput,
  type StockIssueInput,
  type StockMutationOptions,
  StockNotCountedError,
  StockOperationConflictError,
  type StockPostingResult,
  StockPostingTargetError,
  StockPostingValidationError,
  type StockReceiptInput,
  StockReservationConflictError,
  type StockReservationInput,
  StockService,
  type StockServiceOptions,
  StockTransactionRequiredError,
  type TraceNode,
  type TraceOptions,
} from './services/index.js';
export { listStockBalances, type StockBalance } from './stock/balances-read.js';
export { isActiveInventoryStockLocation } from './stock/binding-target.js';
export { stockCountedReader } from './stock/counted.js';
export { inventoryStockForms } from './stock/forms.js';
export {
  INVENTORY_STOCK_LEVELS_READ,
  normalizeStockLookup,
  resolveStockLevelQuery,
  STOCK_LEVEL_READ_PERMISSIONS,
  type StockLevelEntity,
  type StockLevelRow,
  type StockLevelsReader,
  type StockLevelsResult,
  type StockLevelUnit,
} from './stock/levels-read.js';
export {
  INVENTORY_STOCK_OPERATIONS,
  type InventoryStockOperationName,
} from './stock/operations.js';
export {
  createInventoryStockSurface,
  INVENTORY_STOCK_LOCATION_CHECK,
  type InventoryStockRecipeOptions,
  type InventoryStockSurfaceOptions,
  inventoryStockRecipeSurface,
} from './stock/surface.js';
// ─────────────────────────────────────────────────────────────────────────────
// Shared types and enums
// ─────────────────────────────────────────────────────────────────────────────
export type {
  InventoryLocationKind,
  LotCorrectionKind,
  LotKind,
  LotUsageStatus,
  StockMovementReason,
  StockState,
} from './types.js';
