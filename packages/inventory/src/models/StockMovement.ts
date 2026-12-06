/**
 * StockMovement — append-only audit row written for every stock mutation.
 *
 * Every call into {@link StockService} produces exactly one StockMovement
 * row (or two for `transfer`, one per leg). These rows are the ledger of
 * record: balances on {@link StockLevel} are derived state that could
 * always, in principle, be reconstructed by replaying movements in
 * order.
 *
 * **Movements are append-only.** The package treats updates as a bug and
 * relies on this for cycle-count reconciliation, audit, and source-system
 * attribution. Never call `save()` on a previously-persisted StockMovement
 * with mutated fields, and never let CRUD UIs expose update/delete on the
 * table.
 *
 * Cross-package attribution lives in `sourceType` + `sourceId` so a
 * downstream package can write `'Contract'` + the contract id when it
 * reserves stock, then later query "which movements were caused by
 * contract X?" without joining across the framework.
 *
 * @packageDocumentation
 */

import {
  crossPackageRef,
  field,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import type { StockMovementReason, StockState } from '../types.js';

/**
 * Options accepted by the {@link StockMovement} constructor.
 */
export interface StockMovementOptions extends SmrtObjectOptions {
  tenantId?: string | null;
  skuId?: string;
  locationId?: string;
  lotId?: string | null;
  fromState?: StockState | null;
  toState?: StockState | null;
  qty?: number;
  reasonCode?: StockMovementReason;
  sourceType?: string;
  sourceId?: string;
  actorProfileId?: string | null;
  note?: string;
  occurredAt?: Date | string;
}

@TenantScoped({ mode: 'optional' })
@smrt({
  display: {
    references: { skuId: '@happyvertical/smrt-products:Sku' },
    label: {
      via: 'skuId',
      field: 'name',
      fallback: 'Unknown item',
      fallbackKey: 'inventory.display.unknown_item',
    },
    list: ['displayLabel', 'reasonCode', 'qty', 'occurredAt'],
  },
  tableName: 'inventory_stock_movements',
  // Append-only: the natural key is the surrogate id, so updates can
  // never collide on conflictColumns. Setting `id` explicitly here
  // documents the intent and prevents future contributors from
  // accidentally adding a "domain natural key" that would let upserts
  // overwrite history.
  conflictColumns: ['id'],
  // Movements are an audit log — never mutate or delete via generated
  // CRUD. Reads are fine for reporting and admin tooling. CLI follows
  // the same posture as api/mcp; `cli: true` would generate
  // create/update/delete subcommands that could rewrite or remove
  // audit rows from the shell, defeating the append-only invariant
  // documented in CLAUDE.md.
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'] },
  indexes: [{ name: 'inventory_stock_movements_lot_idx', columns: ['lotId'] }],
})
export class StockMovement extends SmrtObject {
  /** Tenant scope. `null` means the movement is global. */
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  /** Plain string reference to the {@link Sku} being moved. */
  @field({
    required: true,
    requiredFor: 'identity',
    description: 'The item that moved.',
    descriptionKey: 'inventory.fields.stockmovement.skuid.description',
  })
  skuId: string = '';

  /** Plain string reference to the {@link InventoryLocation} being mutated. */
  @field({
    required: true,
    requiredFor: 'identity',
    description: 'The place it moved at.',
    descriptionKey: 'inventory.fields.stockmovement.locationid.description',
  })
  locationId: string = '';

  /**
   * Plain string reference to the {@link Lot} that moved; null when the
   * movement is not tracked by lot. Nullable and additive: existing rows
   * and SKU-level callers are unaffected.
   */
  @field({
    nullable: true,
    description: 'The lot that moved, when tracked by lot.',
    descriptionKey: 'inventory.fields.stockmovement.lotid.description',
  })
  lotId: string | null = null;

  /**
   * Origin state for transitions (e.g. `available` → `allocated` for a
   * reservation). `null` indicates "no origin" — used when stock enters
   * the system fresh via {@link StockService.receive} or production.
   */
  @field({
    description: 'What it was before, for example available or damaged.',
    descriptionKey: 'inventory.fields.stockmovement.fromstate.description',
  })
  fromState: StockState | null = null;

  /**
   * Destination state. `null` indicates "no destination" — used for
   * fulfilment, where stock leaves the building entirely.
   */
  @field({
    description: 'What it became.',
    descriptionKey: 'inventory.fields.stockmovement.tostate.description',
  })
  toState: StockState | null = null;

  /** Quantity moved. Always positive; the direction is encoded by from/to. */
  @field({
    type: 'decimal',
    description: 'How many moved.',
    descriptionKey: 'inventory.fields.stockmovement.qty.description',
  })
  qty: number = 0.0;

  /**
   * Why the movement happened (see {@link StockMovementReason}). Drawn
   * from the canonical list when emitted by {@link StockService}; free-form
   * strings are allowed for vertical-specific reasons.
   */
  @field({
    required: true,
    description: 'Why it moved, for example adjustment, sale or return.',
    descriptionKey: 'inventory.fields.stockmovement.reasoncode.description',
  })
  reasonCode: StockMovementReason = 'adjustment';

  /**
   * Cross-package attribution tag — e.g. `'Contract'`, `'Fulfillment'`,
   * `'ProductionOrder'`, `'CycleCount'`. The package writing the
   * movement decides what tag makes sense; readers can group by
   * `(sourceType, sourceId)` to reconstruct "what caused this".
   */
  sourceType: string = '';

  /**
   * Cross-package id of the row that caused this movement. Plain string;
   * the framework never dereferences it.
   */
  sourceId: string = '';

  /** Profile responsible for this movement; null for unattributed automation. */
  @crossPackageRef('@happyvertical/smrt-profiles:Profile')
  actorProfileId: string | null = null;

  /** Optional free-form note shown in audit UIs. */
  @field({
    description: 'Anything worth remembering about this movement.',
    descriptionKey: 'inventory.fields.stockmovement.note.description',
  })
  note: string = '';

  /**
   * When the movement happened. Set to `now` at write time; explicit
   * values are allowed when back-dating an import.
   */
  @field({
    description: 'When it happened.',
    descriptionKey: 'inventory.fields.stockmovement.occurredat.description',
  })
  occurredAt: Date = new Date();

  constructor(options: StockMovementOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.skuId !== undefined) this.skuId = options.skuId;
    if (options.locationId !== undefined) this.locationId = options.locationId;
    if (options.lotId !== undefined) this.lotId = options.lotId;
    if (options.fromState !== undefined) this.fromState = options.fromState;
    if (options.toState !== undefined) this.toState = options.toState;
    if (options.qty !== undefined) this.qty = options.qty;
    if (options.reasonCode !== undefined) this.reasonCode = options.reasonCode;
    if (options.sourceType !== undefined) this.sourceType = options.sourceType;
    if (options.sourceId !== undefined) this.sourceId = options.sourceId;
    if (options.actorProfileId !== undefined)
      this.actorProfileId = options.actorProfileId;
    if (options.note !== undefined) this.note = options.note;
    if (options.occurredAt !== undefined) {
      this.occurredAt =
        options.occurredAt instanceof Date
          ? options.occurredAt
          : new Date(options.occurredAt);
    }
  }
}
