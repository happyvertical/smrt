/**
 * StockService — the only sanctioned way to mutate stock.
 *
 * Stock mutations include receiving, reserving, releasing, fulfilling,
 * transferring and adjusting stock. Each mutation:
 *
 * 1. Updates the materialized {@link StockLevel} row(s) for the affected
 *    `(skuId, locationId, state)` tuples via the collection's upsert path.
 * 2. Writes exactly one append-only {@link StockMovement} (or two for
 *    `transfer`, one per leg) carrying the reason, source attribution,
 *    quantity, and from/to state transition.
 *
 * **Atomicity**: each method runs every write inside a single database
 * transaction (`db.transaction(...)` on `@happyvertical/sql >= 0.74.0`).
 * Partial failure — e.g. the level write succeeds but the movement
 * write throws — rolls the entire mutation back, so the materialized
 * balance and the audit ledger never disagree. `transfer` writes both
 * legs (source out, destination in) plus both movement rows in one tx,
 * so a failure mid-`transfer` is also fully rolled back.
 *
 * If the underlying adapter does not expose `transaction()` (rare —
 * sqlite, postgres, and duckdb all do as of 0.74.0; the JSON adapter
 * does too), the service degrades to serial writes and emits a one-time
 * `console.warn`. Tests and consumers that observe that warning should
 * upgrade their adapter.
 *
 * **Lots**: pass `lotId` in the options of any mutation and the same deltas
 * are applied to {@link LotStockLevel} rows keyed by
 * `(lotId, locationId, state)`, with the same non-negative rule, and the
 * lot is stamped on every movement written. SKU-level balances behave
 * exactly as without a lot. Create lots with {@link LotService}; compose
 * both through a shared transaction (`stock.withTransaction`, then
 * `createLotService({ db: tx.db })`) to receive a lot and its stock
 * atomically.
 *
 * Callers should never reach into the level or movement collections
 * directly to mutate balances — doing so silently desyncs the audit
 * ledger and breaks cycle counts.
 *
 * Replayable `postReceipt` and `postCorrection` require a transaction and
 * record a tenant-scoped operation receipt. Concurrent writers can encounter
 * a balance revision conflict or uniqueness violation. Retry the whole
 * enclosing transaction so it reads fresh stock and receipt state.
 *
 * @packageDocumentation
 */

import { createLogger } from '@happyvertical/logger';
import {
  type DatabaseConfig,
  resolveDatabase,
  SmrtCollection,
} from '@happyvertical/smrt-core';
import { SkuCollection } from '@happyvertical/smrt-products/collections';
import {
  getCurrentTenant,
  isSystemContext,
  isTenancyEnabled,
} from '@happyvertical/smrt-tenancy';
import {
  InventoryLocationCollection,
  LotCollection,
  LotStockLevelCollection,
  StockLevelCollection,
  StockMovementCollection,
} from '../collections/index.js';
import type { Lot } from '../models/Lot.js';
import type { StockLevel } from '../models/StockLevel.js';
import type { StockMovement } from '../models/StockMovement.js';
import {
  STOCK_OPERATION_RECEIPT_WRITE,
  StockOperationReceipt,
} from '../models/StockOperationReceipt.js';
import { sha256Hex } from '../sha256.js';
import { isStockCountedProduct } from '../stock/counted.js';
import type { StockMovementReason, StockState } from '../types.js';
import { LotMismatchError, LotNotFoundError } from './lot-errors.js';

const logger = createLogger({ level: 'info' });

/**
 * Thrown by {@link StockService.reserve} (and {@link StockService.fulfill},
 * {@link StockService.transfer}) when the caller asks to move more stock
 * than the source state currently holds. Carries enough context for a
 * caller to surface a meaningful UI message and decide whether to retry,
 * backorder, or cancel.
 */
export class InsufficientStockError extends Error {
  override name = 'InsufficientStockError';

  constructor(
    public readonly skuId: string,
    public readonly locationId: string,
    public readonly state: StockState,
    public readonly requested: number,
    public readonly available: number,
    /** Set when the shortfall is in a lot's balance rather than the SKU's. */
    public readonly lotId?: string,
  ) {
    super(
      `Insufficient stock: sku=${skuId} location=${locationId} state=${state} ` +
        `${lotId ? `lot=${lotId} ` : ''}requested=${requested} available=${available}`,
    );
  }
}

/**
 * Options shared by every {@link StockService} method that wants to leave
 * an audit attribution behind. Pairs neatly with the cross-package
 * pattern in {@link StockMovement.sourceType} / {@link StockMovement.sourceId}.
 */
export interface StockMutationOptions {
  /**
   * Track this mutation against a {@link Lot}. The lot must exist and, when
   * it names a SKU, that SKU must match (else {@link LotMismatchError}).
   */
  lotId?: string | null;
  /** Cross-package tag, e.g. `'Contract'`, `'Fulfillment'`, `'CycleCount'`. */
  sourceType?: string;
  /** Cross-package id of the row that caused this mutation. */
  sourceId?: string;
  /** Trusted actor attribution; null for unattended or legacy callers. */
  actorProfileId?: string | null;
  /** Free-form note shown in audit UIs. */
  note?: string;
  /**
   * Override the reason code stamped on the {@link StockMovement}. Each
   * method picks a sensible default; explicit overrides are useful when a
   * vertical wants to flag a more specific reason (e.g. `'return'`
   * instead of `'receipt'`).
   */
  reasonCode?: StockMovementReason;
}

interface StockPostingInput extends StockMutationOptions {
  operationId: string;
  skuId: string;
  locationId: string;
  /** Business-effective instant. Omit to use the server recording instant. */
  effectiveAt?: Date | string;
}

export interface StockReceiptInput extends StockPostingInput {
  qty: number;
}

export interface StockCorrectionInput extends StockPostingInput {
  delta: number;
  state?: StockState;
  reasonCode: StockMovementReason;
}

export interface StockIssueInput extends StockPostingInput {
  qty: number;
}

export interface StockReservationInput extends StockIssueInput {
  sourceType: string;
  sourceId: string;
}

export interface StockFulfillmentInput extends StockReservationInput {
  reservationOperationId: string;
}

type PostingKind = 'receipt' | 'correction' | 'issue' | 'reserve' | 'fulfill';

export interface StockPostingResult {
  movementId: string;
  effectiveAt: string;
  recordedAt: string;
}

export class StockOperationConflictError extends Error {
  override name = 'StockOperationConflictError';

  constructor() {
    super('Stock operation ID was already used for a different request');
  }
}

export class StockReservationConflictError extends Error {
  override name = 'StockReservationConflictError';

  constructor() {
    super(
      'Stock reservation is unavailable, does not match, or has already been fulfilled',
    );
  }
}

export class StockPostingValidationError extends Error {
  override name = 'StockPostingValidationError';
}

export class StockPostingTargetError extends Error {
  override name = 'StockPostingTargetError';
}

/** The SKU's product says its stock is not counted, so nothing is posted for it. */
export class StockNotCountedError extends StockPostingValidationError {
  override name = 'StockNotCountedError';
  constructor() {
    super(
      'Stock is not counted for this product, so it cannot be received, counted or issued. To keep stock for it, turn on stock counting on the product.',
    );
  }
}

export class StockTransactionRequiredError extends Error {
  override name = 'StockTransactionRequiredError';
}

class StockOperationReceiptCollection extends SmrtCollection<StockOperationReceipt> {
  static readonly _itemClass = StockOperationReceipt;

  async append(options: {
    id: string;
    tenantId: string;
    operationId: string;
    fingerprint: string;
    movementId: string;
  }) {
    const receipt = await this.createUnsaved(options);
    await receipt.append(STOCK_OPERATION_RECEIPT_WRITE);
  }
}

/**
 * Options accepted by the {@link StockService} factory.
 */
export interface StockServiceOptions {
  /**
   * Database to read/write through. Accepts the same shapes that
   * `SmrtCollection.create({ db })` accepts — a `DatabaseInterface`, a
   * connection-string URL, or a `{ type, url }` config object. Reused by
   * the internal collections so the service, level reads, and movement
   * writes always hit the same connection / pool.
   */
  db: DatabaseConfig;
}

interface TxCollections {
  levels: StockLevelCollection;
  movements: StockMovementCollection;
  lotLevels: LotStockLevelCollection;
  lots: LotCollection;
}

interface AdjustLevelOptions {
  skuId: string;
  locationId: string;
  state: StockState;
  delta: number;
  enforceNonNegative?: boolean;
}

interface WriteMovementOptions {
  skuId: string;
  lotId?: string | null;
  locationId: string;
  fromState: StockState | null;
  toState: StockState | null;
  qty: number;
  reasonCode: StockMovementReason;
  sourceType?: string;
  sourceId?: string;
  actorProfileId?: string | null;
  note?: string;
  occurredAt?: Date;
  recordedAt?: Date;
}

/**
 * Sanctioned stock-mutation surface.
 *
 * Construct via {@link createStockService} — the static factory wires up
 * the underlying collections and shares one database connection across
 * level reads and movement writes.
 *
 * @example
 * ```typescript
 * const service = await createStockService({ db });
 * await service.receive(sku.id, warehouse.id, 100, {
 *   sourceType: 'PurchaseOrder',
 *   sourceId: po.id,
 * });
 * await service.reserve(sku.id, warehouse.id, 10, {
 *   sourceType: 'Contract',
 *   sourceId: order.id,
 * });
 * await service.fulfill(sku.id, warehouse.id, 10, {
 *   sourceType: 'Fulfillment',
 *   sourceId: fulfillment.id,
 * });
 * ```
 */
export class StockService {
  private failedPosting?: { error: unknown };

  private constructor(
    /**
     * The database config this service was bound to (URL string, config
     * object, or already-resolved `DatabaseInterface`). Exposed so
     * downstream services that compose StockService (e.g. BomService,
     * ProductionService in `@happyvertical/smrt-manufacturing`) can pass
     * the same value to their own collection factories without reaching
     * into private fields on the collections.
     */
    public readonly db: DatabaseConfig,
    public readonly levels: StockLevelCollection,
    public readonly movements: StockMovementCollection,
    public readonly locations: InventoryLocationCollection,
    /** Per-lot balances, mutated only by this service. */
    public readonly lotLevels: LotStockLevelCollection,
    /** Lookup of lots for validation; created through {@link LotService}. */
    public readonly lots: LotCollection,
    /**
     * Marks a service instance handed to a {@link withTransaction}
     * callback. Public mutation methods on a tx-bound instance skip
     * opening a nested transaction and just execute against the already-
     * bound collections; outer (non-tx) instances open a fresh
     * transaction per mutation. Internal flag — consumers never set it.
     */
    private readonly inTransaction: boolean = false,
  ) {}

  /** Internal factory — prefer {@link createStockService}. */
  static async create(options: StockServiceOptions): Promise<StockService> {
    // Resolve the caller's `DatabaseConfig` to a single
    // `DatabaseInterface` instance FIRST, then construct every internal
    // collection on that shared instance. Without this step, passing
    // `{ type: 'sqlite', url: ':memory:' }` would make
    // `SmrtCollection.create({ db: config })` materialize a *fresh*
    // in-memory database per collection — `levels`, `movements`, and
    // `locations` would each point at their own empty DB. The runtime
    // ledger then desyncs: `adjust()` writes a movement to
    // `movements.db` while balance reads go through `levels.db`, and
    // audit queries on `movements` miss the row that was just written.
    // Resolving once means every collection (and the public `db` field
    // exposed for downstream composition) share the same handle.
    const resolved = await resolveDatabase(options.db);
    // Schema probes share one connection; do not interleave their initialization.
    const levels = await StockLevelCollection.create({ db: resolved });
    const movements = await StockMovementCollection.create({ db: resolved });
    const locations = await InventoryLocationCollection.create({
      db: resolved,
    });
    const lotLevels = await LotStockLevelCollection.create({ db: resolved });
    const lots = await LotCollection.create({ db: resolved });
    return new StockService(
      resolved as unknown as DatabaseConfig,
      levels,
      movements,
      locations,
      lotLevels,
      lots,
    );
  }

  /**
   * Run `work` inside a single database transaction with a tx-bound
   * {@link StockService} instance. All mutation calls on `tx` commit
   * atomically when `work` resolves and roll back if it throws.
   *
   * Use this when you need atomicity ACROSS multiple stock-service
   * calls — e.g. consuming materials for every line of a production
   * order in `@happyvertical/smrt-manufacturing`'s `ProductionService`,
   * or a custom workflow that reserves + fulfills + writes a custom
   * audit comment in one indivisible step. Individual mutation methods
   * (`receive`, `reserve`, etc.) are already atomic on their own — you
   * only need `withTransaction` for cross-call composition.
   *
   * Nesting is safe: calling `tx.withTransaction(...)` inside an
   * already-tx-bound callback simply runs the inner `work` on the same
   * transaction without opening a savepoint.
   *
   * When the underlying adapter does not expose `transaction()`, falls
   * through to a serial run on the regular collections with a one-time
   * warning. Pass `requireTransaction: true` when every callback write
   * must be atomic, including writes made outside the stock service.
   */
  async withTransaction<T>(
    work: (tx: StockService) => Promise<T>,
    options: { requireTransaction?: boolean } = {},
  ): Promise<T> {
    if (this.inTransaction) return work(this);

    const underlying = (this.levels as unknown as { db?: unknown }).db as
      | { transaction?: (cb: (txDb: unknown) => Promise<T>) => Promise<T> }
      | undefined;

    if (typeof underlying?.transaction !== 'function') {
      if (options.requireTransaction)
        throw new StockTransactionRequiredError(
          'Stock operation requires a database transaction',
        );
      warnNonTransactional();
      return work(this);
    }

    return underlying.transaction(async (txDb) => {
      // The transaction handle also shares a single connection for schema probes.
      const levels = await StockLevelCollection.create({
        db: txDb as DatabaseConfig,
      });
      const movements = await StockMovementCollection.create({
        db: txDb as DatabaseConfig,
      });
      const locations = await InventoryLocationCollection.create({
        db: txDb as DatabaseConfig,
      });
      const lotLevels = await LotStockLevelCollection.create({
        db: txDb as DatabaseConfig,
      });
      const lots = await LotCollection.create({ db: txDb as DatabaseConfig });
      // Expose the tx-scoped db (not `this.db`) as the tx instance's
      // public `db` field. Callers compose this through `tx.db` when
      // spinning up adjacent services that should also write in the same
      // transaction — e.g. `BomService.create({ db: tx.db })` or
      // `MyCollection.create({ db: tx.db })`. If we leaked the outer db
      // here, those companion writes would commit independently of the
      // stock mutations, defeating the documented "everything-in-one-tx"
      // guarantee. Internal mutation methods don't read `tx.db`; they
      // use the tx-scoped collections passed alongside.
      const tx = new StockService(
        txDb as DatabaseConfig,
        levels,
        movements,
        locations,
        lotLevels,
        lots,
        /* inTransaction */ true,
      );
      const result = await work(tx);
      if (tx.failedPosting) throw tx.failedPosting.error;
      return result;
    });
  }

  /**
   * Internal: run a single-method mutation in a transaction. If we're
   * already inside one (the instance was handed to a `withTransaction`
   * callback), reuse it; otherwise open a fresh one.
   */
  private async runAtomically<T>(
    work: (tx: TxCollections) => Promise<T>,
  ): Promise<T> {
    if (this.inTransaction) return work(this.txCollections());
    return this.withTransaction(async (tx) => work(tx.txCollections()));
  }

  private txCollections(): TxCollections {
    return {
      levels: this.levels,
      movements: this.movements,
      lotLevels: this.lotLevels,
      lots: this.lots,
    };
  }

  /**
   * Add `qty` to available stock at the given location. Used for
   * purchase-order receipts, customer returns going back into available
   * inventory, and the "produce" leg of a production order.
   */
  async receive(
    skuId: string,
    locationId: string,
    qty: number,
    options: StockMutationOptions = {},
  ): Promise<void> {
    assertPositiveQty(qty, 'receive');
    await this.runAtomically((tx) =>
      writeStockDelta(tx, skuId, locationId, 'available', qty, {
        ...options,
        reasonCode: options.reasonCode ?? 'receipt',
      }),
    );
  }

  /** Receive stock once per operation ID in the trusted ambient tenant. */
  async postReceipt(input: StockReceiptInput): Promise<StockPostingResult> {
    assertPostingQty(input.qty);
    return this.post(
      'receipt',
      input,
      'available',
      input.qty,
      input.reasonCode ?? 'receipt',
    );
  }

  /** Apply a signed correction once per operation ID in the trusted ambient tenant. */
  async postCorrection(
    input: StockCorrectionInput,
  ): Promise<StockPostingResult> {
    if (!Number.isFinite(input.delta) || input.delta === 0) {
      throw new StockPostingValidationError(
        'Correction delta must be a non-zero finite number',
      );
    }
    return this.post(
      'correction',
      input,
      input.state ?? 'available',
      input.delta,
      input.reasonCode,
    );
  }

  /** Issue stock directly from available units without creating a reservation. */
  async postIssue(input: StockIssueInput): Promise<StockPostingResult> {
    assertPostingQty(input.qty);
    return this.post(
      'issue',
      input,
      'available',
      -input.qty,
      input.reasonCode ?? 'issue',
    );
  }

  /** Move available units into an allocation owned by the given source. */
  async postReservation(
    input: StockReservationInput,
  ): Promise<StockPostingResult> {
    assertPostingQty(input.qty);
    assertReservationSource(input);
    return this.post(
      'reserve',
      input,
      'available',
      -input.qty,
      input.reasonCode ?? 'reservation',
    );
  }

  /** Fulfill the full quantity of an exact reservation, once. */
  async postFulfillment(
    input: StockFulfillmentInput,
  ): Promise<StockPostingResult> {
    assertPostingQty(input.qty);
    assertReservationSource(input);
    if (
      typeof input.reservationOperationId !== 'string' ||
      !input.reservationOperationId.trim()
    ) {
      throw new StockPostingValidationError(
        'A reservation operation ID is required',
      );
    }
    return this.post(
      'fulfill',
      input,
      'allocated',
      -input.qty,
      input.reasonCode ?? 'fulfillment',
      input.reservationOperationId,
    );
  }

  private async post(
    kind: PostingKind,
    input: StockPostingInput,
    state: StockState,
    delta: number,
    reasonCode: StockMovementReason,
    reservationOperationId?: string,
  ): Promise<StockPostingResult> {
    const tenant = getCurrentTenant()?.tenantId;
    if (!tenant || !isTenancyEnabled() || isSystemContext()) {
      throw new StockPostingValidationError(
        'Stock posting requires an active tenant scope',
      );
    }
    for (const value of [
      input.operationId,
      input.skuId,
      input.locationId,
      reasonCode,
    ]) {
      if (typeof value !== 'string' || !value.trim()) {
        throw new StockPostingValidationError(
          'Stock posting requires an operation ID, SKU, location, and reason',
        );
      }
    }
    if (
      !['available', 'allocated', 'wip', 'qc_hold', 'damaged'].includes(state)
    ) {
      throw new StockPostingValidationError('Invalid stock state');
    }
    if (
      input.effectiveAt !== undefined &&
      typeof input.effectiveAt !== 'string' &&
      !(input.effectiveAt instanceof Date)
    ) {
      throw new StockPostingValidationError('Invalid stock effective date');
    }
    const effectiveAt =
      input.effectiveAt === undefined ? null : new Date(input.effectiveAt);
    if (effectiveAt && !Number.isFinite(effectiveAt.getTime())) {
      throw new StockPostingValidationError('Invalid stock effective date');
    }
    const { operationId, skuId, locationId } = input;
    const attribution = {
      reasonCode,
      sourceType: input.sourceType ?? '',
      sourceId: input.sourceId ?? '',
      actorProfileId: input.actorProfileId ?? null,
      note: input.note ?? '',
      lotId: input.lotId || null,
    };
    for (const value of Object.values(attribution)) {
      if (value !== null && typeof value !== 'string') {
        throw new StockPostingValidationError(
          'Invalid stock posting attribution',
        );
      }
    }
    const [fingerprint, receiptId] = await Promise.all([
      stockDigest([
        kind,
        skuId,
        locationId,
        state,
        delta,
        reasonCode,
        attribution.sourceType,
        attribution.sourceId,
        attribution.actorProfileId,
        attribution.note,
        attribution.lotId,
        effectiveAt?.toISOString() ?? null,
        ...(reservationOperationId === undefined
          ? []
          : [reservationOperationId]),
      ]),
      stockReceiptId(tenant, operationId),
    ]);
    return this.withTransaction(
      async (tx) => {
        if (tx.failedPosting) throw tx.failedPosting.error;
        const receipts = await StockOperationReceiptCollection.create({
          db: tx.db,
        });
        const prior = await receipts.get(receiptId);
        if (prior) {
          if (
            prior.tenantId !== tenant ||
            prior.operationId !== operationId ||
            prior.fingerprint !== fingerprint
          ) {
            throw new StockOperationConflictError();
          }
          const movement = await tx.movements.get(prior.movementId);
          if (!movement || movement.tenantId !== tenant) {
            throw new Error('Stock operation receipt has no matching movement');
          }
          return postingResult(movement);
        }

        const skus = await SkuCollection.create({ db: tx.db });
        const [sku] = await skus.list({
          where: { id: skuId, tenantId: tenant },
          limit: 1,
        });
        const [location] = await tx.locations.list({
          where: { id: locationId, tenantId: tenant },
          limit: 1,
        });
        if (!sku || !location)
          throw new StockPostingTargetError(
            'Stock posting SKU or location is unavailable in this tenant',
          );
        // A replay above still answers. A fulfillment finishes a reservation
        // accepted while the product was counted (checked below), so stock an
        // order already holds is not stranded. Nothing else is posted for a
        // product whose stock is not counted.
        if (
          reservationOperationId === undefined &&
          !(await isStockCountedProduct(tx.db, tenant, sku.productId))
        )
          throw new StockNotCountedError();

        let fulfillmentKey: string | undefined;
        if (reservationOperationId !== undefined) {
          const reservation = await receipts.get(
            await stockReceiptId(tenant, reservationOperationId),
          );
          const movement =
            reservation &&
            reservation.tenantId === tenant &&
            reservation.operationId === reservationOperationId
              ? await tx.movements.get(reservation.movementId)
              : null;
          if (
            !movement ||
            movement.tenantId !== tenant ||
            movement.fromState !== 'available' ||
            movement.toState !== 'allocated' ||
            movement.skuId !== skuId ||
            movement.locationId !== locationId ||
            movement.lotId !== attribution.lotId ||
            Number(movement.qty) !== -delta ||
            movement.sourceType !== attribution.sourceType ||
            movement.sourceId !== attribution.sourceId
          )
            throw new StockReservationConflictError();
          fulfillmentKey = await stockReceiptId(
            tenant,
            reservationOperationId,
            'fulfillment',
          );
          if (await receipts.get(fulfillmentKey))
            throw new StockReservationConflictError();
        }

        try {
          const recordedAt = new Date();
          const dates = { occurredAt: effectiveAt ?? recordedAt, recordedAt };
          const movements = tx.txCollections();
          const movement =
            kind === 'reserve'
              ? await transitionState(movements, {
                  ...attribution,
                  ...dates,
                  skuId,
                  locationId,
                  fromState: 'available',
                  toState: 'allocated',
                  qty: -delta,
                })
              : await writeStockDelta(
                  movements,
                  skuId,
                  locationId,
                  state,
                  delta,
                  attribution,
                  dates,
                );
          const result = postingResult(movement);
          const receipt = {
            tenantId: tenant,
            operationId,
            fingerprint,
            movementId: result.movementId,
          };
          await receipts.append({ ...receipt, id: receiptId });
          if (fulfillmentKey) {
            // A separate unique key claims the reservation even if concurrent
            // fulfillers present different operation IDs.
            await receipts.append({ ...receipt, id: fulfillmentKey });
          }
          return result;
        } catch (error) {
          // On adapters such as SQLite a caught statement failure can leave the
          // transaction committable. Prevent committing any partial posting.
          tx.failedPosting = { error };
          throw error;
        }
      },
      { requireTransaction: true },
    );
  }

  /**
   * Move `qty` from `available` to `allocated` at the given location.
   * Throws {@link InsufficientStockError} if available stock would go
   * negative.
   */
  async reserve(
    skuId: string,
    locationId: string,
    qty: number,
    options: StockMutationOptions = {},
  ): Promise<void> {
    assertPositiveQty(qty, 'reserve');
    await this.runAtomically(async (tx) => {
      await transitionState(tx, {
        skuId,
        lotId: options.lotId,
        locationId,
        fromState: 'available',
        toState: 'allocated',
        qty,
        reasonCode: options.reasonCode ?? 'reservation',
        sourceType: options.sourceType,
        sourceId: options.sourceId,
        actorProfileId: options.actorProfileId,
        note: options.note,
      });
    });
  }

  /**
   * Move `qty` from `allocated` back to `available`. Used when a
   * reservation is cancelled and the previously-reserved stock should
   * go back into the available pool.
   */
  async release(
    skuId: string,
    locationId: string,
    qty: number,
    options: StockMutationOptions = {},
  ): Promise<void> {
    assertPositiveQty(qty, 'release');
    await this.runAtomically(async (tx) => {
      await transitionState(tx, {
        skuId,
        lotId: options.lotId,
        locationId,
        fromState: 'allocated',
        toState: 'available',
        qty,
        reasonCode: options.reasonCode ?? 'release',
        sourceType: options.sourceType,
        sourceId: options.sourceId,
        actorProfileId: options.actorProfileId,
        note: options.note,
      });
    });
  }

  /**
   * Remove `qty` from `allocated` at the given location. Stock leaves
   * the building entirely (shipped, picked up, consumed). Throws
   * {@link InsufficientStockError} if allocated stock would go negative.
   */
  async fulfill(
    skuId: string,
    locationId: string,
    qty: number,
    options: StockMutationOptions = {},
  ): Promise<void> {
    assertPositiveQty(qty, 'fulfill');
    await this.runAtomically(async (tx) => {
      const lotId = await requireLot(tx, skuId, options.lotId);
      await assertAvailable(tx.levels, skuId, locationId, 'allocated', qty);
      await assertLotAvailable(tx, lotId, skuId, locationId, 'allocated', qty);
      await adjustLevel(tx.levels, {
        skuId,
        locationId,
        state: 'allocated',
        delta: -qty,
        // Already enforced via assertAvailable; skipping the second check
        // avoids a needless extra DB round-trip in the hot path.
        enforceNonNegative: false,
      });
      await adjustLotLevel(tx, lotId, skuId, locationId, 'allocated', -qty);
      await writeMovement(tx.movements, {
        skuId,
        lotId,
        locationId,
        fromState: 'allocated',
        toState: null,
        qty,
        reasonCode: options.reasonCode ?? 'fulfillment',
        sourceType: options.sourceType,
        sourceId: options.sourceId,
        actorProfileId: options.actorProfileId,
        note: options.note,
      });
    });
  }

  /**
   * Move `qty` of `available` stock from `fromLocationId` to
   * `toLocationId`. Writes two movement rows — one for the `transfer_out`
   * leg, one for the `transfer_in` leg — so the audit log preserves the
   * lineage in both directions. Throws {@link InsufficientStockError} if
   * source available stock would go negative.
   *
   * Both legs (level writes + movement rows) run inside one transaction
   * — a failure mid-`transfer` rolls back the source debit so there's no
   * "ghost stock disappearance" (source decremented, destination never
   * credited).
   */
  async transfer(
    skuId: string,
    fromLocationId: string,
    toLocationId: string,
    qty: number,
    options: StockMutationOptions = {},
  ): Promise<void> {
    assertPositiveQty(qty, 'transfer');
    if (fromLocationId === toLocationId) {
      throw new Error(
        `transfer: fromLocationId and toLocationId must differ (got ${fromLocationId})`,
      );
    }
    await this.runAtomically(async (tx) => {
      const lotId = await requireLot(tx, skuId, options.lotId);
      await assertAvailable(tx.levels, skuId, fromLocationId, 'available', qty);
      await assertLotAvailable(
        tx,
        lotId,
        skuId,
        fromLocationId,
        'available',
        qty,
      );

      // Source leg: decrement available at origin.
      await adjustLevel(tx.levels, {
        skuId,
        locationId: fromLocationId,
        state: 'available',
        delta: -qty,
        enforceNonNegative: false,
      });
      await adjustLotLevel(tx, lotId, skuId, fromLocationId, 'available', -qty);
      await writeMovement(tx.movements, {
        skuId,
        lotId,
        locationId: fromLocationId,
        fromState: 'available',
        toState: null,
        qty,
        reasonCode: options.reasonCode ?? 'transfer_out',
        sourceType: options.sourceType,
        sourceId: options.sourceId,
        actorProfileId: options.actorProfileId,
        note: options.note,
      });

      // Destination leg: increment available at destination.
      await adjustLevel(tx.levels, {
        skuId,
        locationId: toLocationId,
        state: 'available',
        delta: qty,
      });
      await adjustLotLevel(tx, lotId, skuId, toLocationId, 'available', qty);
      await writeMovement(tx.movements, {
        skuId,
        lotId,
        locationId: toLocationId,
        fromState: null,
        toState: 'available',
        qty,
        reasonCode: options.reasonCode ?? 'transfer_in',
        sourceType: options.sourceType,
        sourceId: options.sourceId,
        actorProfileId: options.actorProfileId,
        note: options.note,
      });
    });
  }

  /**
   * Configure replenishment for the available row at a SKU/location.
   * Null disables the threshold. Metadata changes never fabricate movements.
   * The optional quantity is replaced (omitting it clears the suggestion).
   */
  async setReorderPolicy(
    skuId: string,
    locationId: string,
    reorderPoint: number | null,
    reorderQuantity: number | null = null,
  ): Promise<StockLevel> {
    for (const [name, value] of Object.entries({
      reorderPoint,
      reorderQuantity,
    })) {
      if (value !== null && (!Number.isFinite(value) || value < 0)) {
        throw new Error(`${name} must be null or a non-negative finite number`);
      }
    }
    return this.withTransaction(async (tx) => {
      const level = await tx.levels.getLevel(skuId, locationId);
      if (!level) {
        return tx.levels.create({
          skuId,
          locationId,
          state: 'available',
          qty: 0,
          reorderPoint,
          reorderQuantity,
        });
      }
      level.reorderPoint = reorderPoint;
      level.reorderQuantity = reorderQuantity;
      await level.save();
      return level;
    });
  }

  /**
   * Apply a positive or negative `delta` to a level row. Used for cycle
   * counts and one-off corrections; `delta=+5` adds five units,
   * `delta=-2` removes two. By default the adjustment targets
   * `available` stock; pass an explicit `state` to adjust a different
   * bucket (e.g. `'damaged'` after a quality-control reclassification).
   *
   * Adjusting by `0` is rejected as a probable programming error — the
   * caller almost always meant a non-zero delta and a no-op write would
   * still cost an audit row.
   */
  async adjust(
    skuId: string,
    locationId: string,
    delta: number,
    options: StockMutationOptions & { state?: StockState } = {},
  ): Promise<void> {
    assertNonZeroDelta(delta, 'adjust');
    await this.runAtomically((tx) =>
      writeStockDelta(
        tx,
        skuId,
        locationId,
        options.state ?? 'available',
        delta,
        {
          ...options,
          reasonCode: options.reasonCode ?? 'adjustment',
        },
      ),
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Tx-scoped helpers
//
// These are module-level functions rather than instance methods so each
// call site can pass tx-scoped collections through cleanly. The previous
// versions read `this.levels` / `this.movements` directly which bypassed
// the transaction. Public methods now wrap everything in
// `runAtomically` and call these helpers with the tx-scoped pair.
// ─────────────────────────────────────────────────────────────────────────

async function writeStockDelta(
  tx: TxCollections,
  skuId: string,
  locationId: string,
  state: StockState,
  delta: number,
  options: StockMutationOptions & { reasonCode: StockMovementReason },
  dates?: { occurredAt: Date; recordedAt: Date },
): Promise<StockMovement> {
  const lotId = await requireLot(tx, skuId, options.lotId);
  if (delta < 0) {
    await assertAvailable(tx.levels, skuId, locationId, state, -delta);
    await assertLotAvailable(tx, lotId, skuId, locationId, state, -delta);
  }
  await adjustLevel(tx.levels, { skuId, locationId, state, delta });
  await adjustLotLevel(tx, lotId, skuId, locationId, state, delta);
  return writeMovement(tx.movements, {
    ...options,
    occurredAt: dates?.occurredAt,
    recordedAt: dates?.recordedAt,
    skuId,
    lotId,
    locationId,
    fromState: delta < 0 ? state : null,
    toState: delta > 0 ? state : null,
    qty: Math.abs(delta),
  });
}

function stockDigest(values: readonly unknown[]): Promise<string> {
  return sha256Hex(JSON.stringify(values));
}

async function stockReceiptId(
  tenant: string,
  operationId: string,
  purpose?: 'fulfillment',
): Promise<string> {
  const hash = await stockDigest([
    'inventory-stock-operation',
    tenant,
    operationId,
    ...(purpose ? [purpose] : []),
  ]);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function postingResult(movement: StockMovement): StockPostingResult {
  if (!movement.id || !movement.created_at)
    throw new Error('Stock movement is missing recording metadata');
  return {
    movementId: movement.id,
    effectiveAt: new Date(movement.occurredAt).toISOString(),
    recordedAt: new Date(movement.created_at).toISOString(),
  };
}

/**
 * Read the current level row, sanity-check the result, and throw
 * {@link InsufficientStockError} when the requested quantity is not
 * available.
 */
async function assertAvailable(
  levels: StockLevelCollection,
  skuId: string,
  locationId: string,
  state: StockState,
  requested: number,
): Promise<void> {
  const level = await levels.getLevel(skuId, locationId, state);
  const available = level ? Number(level.qty ?? 0) : 0;
  if (available < requested) {
    throw new InsufficientStockError(
      skuId,
      locationId,
      state,
      requested,
      available,
    );
  }
}

/**
 * Resolve the `lotId` option: null when absent, otherwise the id of a lot
 * that exists and, if it names a SKU, belongs to `skuId`.
 */
async function requireLot(
  tx: TxCollections,
  skuId: string,
  lotId: string | null | undefined,
): Promise<string | null> {
  if (!lotId) return null;
  const lot: Lot | null = await tx.lots.get(lotId);
  if (!lot) throw new LotNotFoundError(lotId);
  if (lot.skuId && lot.skuId !== skuId) {
    throw new LotMismatchError(lotId, lot.skuId, skuId);
  }
  return lotId;
}

/** Lot-level counterpart of {@link assertAvailable}. */
async function assertLotAvailable(
  tx: TxCollections,
  lotId: string | null,
  skuId: string,
  locationId: string,
  state: StockState,
  requested: number,
): Promise<void> {
  if (!lotId) return;
  const level = await tx.lotLevels.getLevel(lotId, locationId, state);
  const available = level ? Number(level.qty ?? 0) : 0;
  if (available < requested) {
    throw new InsufficientStockError(
      skuId,
      locationId,
      state,
      requested,
      available,
      lotId,
    );
  }
}

/**
 * Lot-level counterpart of {@link adjustLevel}: read-modify-write of the
 * `(lotId, locationId, state)` row, refusing a negative result. A no-op
 * when the mutation is not tracked by lot.
 */
async function adjustLotLevel(
  tx: TxCollections,
  lotId: string | null,
  skuId: string,
  locationId: string,
  state: StockState,
  delta: number,
): Promise<void> {
  if (!lotId) return;
  const existing = await tx.lotLevels.getLevel(lotId, locationId, state);
  const previous = existing ? Number(existing.qty ?? 0) : 0;
  const next = previous + delta;
  if (next < 0) {
    throw new InsufficientStockError(
      skuId,
      locationId,
      state,
      Math.abs(delta),
      previous,
      lotId,
    );
  }
  if (existing) {
    existing.qty = next;
    await existing.save();
    return;
  }
  // Insert-only for the same reason as the SKU-level row (#3204).
  await tx.lotLevels.create({
    lotId,
    skuId,
    locationId,
    state,
    qty: next,
    _insertOnly: true,
  });
}

/**
 * Atomically transition `qty` from one state to another at a single
 * location. Used by `reserve` and `release`.
 */
async function transitionState(
  tx: TxCollections,
  args: {
    skuId: string;
    lotId?: string | null;
    locationId: string;
    fromState: StockState;
    toState: StockState;
    qty: number;
    reasonCode: StockMovementReason;
    sourceType?: string;
    sourceId?: string;
    actorProfileId?: string | null;
    note?: string;
    occurredAt?: Date;
    recordedAt?: Date;
  },
): Promise<StockMovement> {
  const lotId = await requireLot(tx, args.skuId, args.lotId);
  await assertAvailable(
    tx.levels,
    args.skuId,
    args.locationId,
    args.fromState,
    args.qty,
  );
  await assertLotAvailable(
    tx,
    lotId,
    args.skuId,
    args.locationId,
    args.fromState,
    args.qty,
  );
  await adjustLevel(tx.levels, {
    skuId: args.skuId,
    locationId: args.locationId,
    state: args.fromState,
    delta: -args.qty,
  });
  await adjustLevel(tx.levels, {
    skuId: args.skuId,
    locationId: args.locationId,
    state: args.toState,
    delta: args.qty,
  });
  await adjustLotLevel(
    tx,
    lotId,
    args.skuId,
    args.locationId,
    args.fromState,
    -args.qty,
  );
  await adjustLotLevel(
    tx,
    lotId,
    args.skuId,
    args.locationId,
    args.toState,
    args.qty,
  );
  return writeMovement(tx.movements, {
    skuId: args.skuId,
    lotId,
    locationId: args.locationId,
    fromState: args.fromState,
    toState: args.toState,
    qty: args.qty,
    reasonCode: args.reasonCode,
    sourceType: args.sourceType,
    sourceId: args.sourceId,
    actorProfileId: args.actorProfileId,
    note: args.note,
    occurredAt: args.occurredAt,
    recordedAt: args.recordedAt,
  });
}

/**
 * Read-modify-write a level row by `delta`. Creates the row when it
 * doesn't exist yet. When `enforceNonNegative` is set, refuses to
 * write a negative `qty` and throws {@link InsufficientStockError}
 * with the original (non-decremented) balance.
 */
async function adjustLevel(
  levels: StockLevelCollection,
  options: AdjustLevelOptions,
): Promise<StockLevel> {
  const enforce = options.enforceNonNegative ?? options.delta < 0;
  const existing = await levels.getLevel(
    options.skuId,
    options.locationId,
    options.state,
  );
  const previous = existing ? Number(existing.qty ?? 0) : 0;
  const next = previous + options.delta;

  if (enforce && next < 0) {
    throw new InsufficientStockError(
      options.skuId,
      options.locationId,
      options.state,
      Math.abs(options.delta),
      previous,
    );
  }

  if (existing) {
    existing.qty = next;
    await existing.save();
    return existing;
  }

  // SmrtCollection.create() saves the row before returning, so no further
  // save() is needed here. The first row is insert-only: as an upsert, a
  // concurrent first write that also read "no row" overwrote this qty with
  // its own delta on PostgreSQL. Now the loser hits the unique key and its
  // transaction rolls back, like a revision conflict on the update path
  // (#3204).
  const level = await levels.create({
    skuId: options.skuId,
    locationId: options.locationId,
    state: options.state,
    qty: next,
    _insertOnly: true,
  });
  return level;
}

/**
 * Append a movement to the audit log. Never updates an existing row —
 * the natural key is the surrogate id, so each call writes a fresh
 * append-only entry.
 */
async function writeMovement(
  movements: StockMovementCollection,
  options: WriteMovementOptions,
): Promise<StockMovement> {
  // SmrtCollection.create() persists the row before returning. A
  // follow-up save() would emit a redundant upsert round-trip on every
  // single stock mutation (one or two per service call) — and the
  // movement table is append-only, so there's nothing to re-save.
  return movements.create({
    skuId: options.skuId,
    lotId: options.lotId ?? null,
    locationId: options.locationId,
    fromState: options.fromState,
    toState: options.toState,
    qty: options.qty,
    reasonCode: options.reasonCode,
    sourceType: options.sourceType ?? '',
    sourceId: options.sourceId ?? '',
    actorProfileId: options.actorProfileId ?? null,
    note: options.note ?? '',
    occurredAt: options.occurredAt ?? new Date(),
    created_at: options.recordedAt,
    _insertOnly: true,
  });
}

/**
 * Reject zero / negative / non-finite quantities up front. Most stock
 * mutation methods accept positive quantities only; {@link StockService.adjust}
 * is the exception (it accepts signed deltas) and validates separately.
 */
function assertPositiveQty(qty: number, op: string): void {
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error(`${op}: qty must be a positive finite number (got ${qty})`);
  }
}

function assertPostingQty(qty: number): void {
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new StockPostingValidationError(
      'Stock quantity must be a positive finite number',
    );
  }
}

function assertReservationSource(input: StockReservationInput): void {
  if (
    [input.sourceType, input.sourceId].some(
      (value) => typeof value !== 'string' || !value.trim(),
    )
  ) {
    throw new StockPostingValidationError(
      'Reservation source type and ID are required',
    );
  }
}

function assertNonZeroDelta(delta: number, op: string): void {
  if (!Number.isFinite(delta) || delta === 0) {
    throw new Error(
      `${op}: delta must be a non-zero finite number (got ${delta})`,
    );
  }
}

let warnedNonTransactional = false;

/**
 * Emit a one-time `console.warn` when the underlying SQL adapter does
 * not expose `transaction()`. All four `@happyvertical/sql >= 0.74.0`
 * adapters implement it — only test stubs or third-party adapters would
 * trip this branch.
 */
function warnNonTransactional(): void {
  if (warnedNonTransactional) return;
  warnedNonTransactional = true;
  logger.warn(
    '[@happyvertical/smrt-inventory] StockService: underlying SQL adapter ' +
      'does not expose `transaction()`. Stock mutations are degrading to ' +
      'non-atomic serial writes — partial failures may leave the materialized ' +
      'level and the audit ledger out of sync. Upgrade @happyvertical/sql to ' +
      '>= 0.74.0 or use one of its built-in adapters.',
  );
}

/**
 * Convenience factory. Returns a fully-initialized {@link StockService}
 * sharing the given database with its internal collections.
 */
export async function createStockService(
  options: StockServiceOptions,
): Promise<StockService> {
  return StockService.create(options);
}
