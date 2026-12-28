import {
  type HostOperationDefinition,
  OperationError,
  validateOperationInput,
} from '@happyvertical/smrt-core/operation-surface';

/**
 * Read-only stock-level lookup for an assistant or other caller (#6293).
 *
 * This is deliberately not part of `INVENTORY_STOCK_OPERATIONS`: adding an
 * operation to the shipped `stock` offer would change every approved tenant's
 * authority fingerprint. The host mounts this definition over the same
 * permission-checked projection the Stock levels view reads. The module only
 * calls reader functions: it imports no stock writer and cannot write.
 */
export const STOCK_LEVEL_READ_PERMISSIONS = [
  'stock_levels.read',
  'skus.read',
  'inventory_locations.read',
] as const;

const text = { type: 'string', minLength: 1, maxLength: 100 };
const id = { type: 'string', minLength: 1, maxLength: 256 };

export const INVENTORY_STOCK_LEVELS_READ = {
  name: 'readStockLevels',
  tool: 'inventory_stock_levels',
  description:
    'Read the current stock quantity and unit of one product, optionally at one location. Give the product name (or its id) and, if known, the location name (or id). When several products or locations match, the result lists them so the user can choose; never guess.',
  permission: 'stock_levels.read',
  effect: 'read',
  idempotent: true,
  openWorld: false,
  http: { method: 'GET', path: '/inventory/stock/levels' },
  cli: { command: ['inventory-stock', 'levels'] },
  inputSchema: {
    type: 'object',
    properties: {
      product: text,
      skuId: id,
      location: text,
      locationId: id,
      state: {
        type: 'string',
        enum: ['available', 'allocated', 'wip', 'qc_hold', 'damaged'],
      },
    },
    additionalProperties: false,
  },
} as const satisfies HostOperationDefinition<'readStockLevels'>;

export interface StockLevelEntity {
  id: string;
  label: string;
  /** Optional exact-match identifier such as a SKU code. */
  code?: string;
}

export interface StockLevelRow {
  locationId: string;
  state: string;
  qty: number;
}

export interface StockLevelUnit {
  unit: string | null;
  /** Approved stock bindings disagree about this product's unit. */
  conflict?: boolean;
}

/** What the host supplies: permission-checked, tenant-scoped reads only. */
export interface StockLevelsReader {
  pageSkus(page: number): Promise<{ rows: StockLevelEntity[]; more: boolean }>;
  skusByIds(ids: readonly string[]): Promise<StockLevelEntity[]>;
  pageLocations(
    page: number,
  ): Promise<{ rows: StockLevelEntity[]; more: boolean }>;
  locationsByIds(ids: readonly string[]): Promise<StockLevelEntity[]>;
  levelsForSku(skuId: string): Promise<StockLevelRow[]>;
  unitFor?(skuId: string): StockLevelUnit | Promise<StockLevelUnit>;
  /**
   * Whether stock is counted for this SKU's product (see
   * `stockCountedReader`). When it is not, the lookup says so instead of
   * reporting levels: there is no quantity to read, and zero would mislead.
   */
  isStockCounted?(skuId: string): boolean | Promise<boolean>;
}

export type StockLevelsField = 'product' | 'location';

export type StockLevelsResult =
  | {
      status: 'ok';
      product: { id: string; label: string };
      matched: 'exact' | 'partial';
      unit: string | null;
      unitConflict: boolean;
      levels: {
        location: { id: string; label: string };
        state: string;
        qty: number;
      }[];
      totals: Record<string, number>;
    }
  | {
      status: 'ambiguous';
      field: StockLevelsField;
      alternatives: { id: string; label: string }[];
      more: boolean;
    }
  | { status: 'not_found'; field: StockLevelsField }
  | { status: 'too_many'; field: StockLevelsField }
  /** The product is sold without counting its stock: it has no levels. */
  | { status: 'not_counted'; product: { id: string; label: string } };

const maxAlternatives = 10;
const maxPages = 20;

/** NFKC, trimmed, whitespace-collapsed, case-folded. */
export function normalizeStockLookup(value: string): string {
  return value
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, ' ')
    .toLocaleLowerCase('en-US');
}

type Pick =
  | { kind: 'one'; entity: StockLevelEntity; matched: 'exact' | 'partial' }
  | { kind: 'none' }
  | { kind: 'many'; entities: StockLevelEntity[] }
  | { kind: 'capped' };

function pick(query: string, all: StockLevelEntity[], capped: boolean): Pick {
  const wanted = normalizeStockLookup(query);
  if (!wanted) return { kind: 'none' };
  const exactly = (project: (entity: StockLevelEntity) => string | undefined) =>
    all.filter((entity) => {
      const value = project(entity);
      return value !== undefined && normalizeStockLookup(value) === wanted;
    });
  for (const found of [
    exactly((entity) => entity.code),
    exactly((entity) => entity.label),
  ]) {
    if (found.length === 1)
      return { kind: 'one', entity: found[0], matched: 'exact' };
    if (found.length > 1) return { kind: 'many', entities: found };
  }
  if (capped) return { kind: 'capped' };
  const partial = all.filter(
    (entity) =>
      normalizeStockLookup(entity.label).includes(wanted) ||
      (entity.code !== undefined &&
        normalizeStockLookup(entity.code).includes(wanted)),
  );
  if (partial.length === 1)
    return { kind: 'one', entity: partial[0], matched: 'partial' };
  return partial.length
    ? { kind: 'many', entities: partial }
    : { kind: 'none' };
}

async function collect(
  page: (n: number) => Promise<{ rows: StockLevelEntity[]; more: boolean }>,
) {
  const all: StockLevelEntity[] = [];
  for (let n = 1; n <= maxPages; n++) {
    const { rows, more } = await page(n);
    all.push(...rows);
    if (!more) return { all, capped: false };
  }
  return { all, capped: true };
}

function sum(values: readonly number[]): number {
  const places = Math.max(
    0,
    ...values.map((value) => (String(value).split('.')[1] ?? '').length),
  );
  const scale = 10 ** Math.min(places, 12);
  return (
    values.reduce((total, value) => total + Math.round(value * scale), 0) /
    scale
  );
}

type Resolved =
  | { ok: true; entity: StockLevelEntity; matched: 'exact' | 'partial' }
  | {
      ok: false;
      result: Exclude<StockLevelsResult, { status: 'ok' | 'not_counted' }>;
    };

async function resolveEntity(
  field: StockLevelsField,
  by: { id?: string; name?: string },
  byIds: (ids: readonly string[]) => Promise<StockLevelEntity[]>,
  page: (n: number) => Promise<{ rows: StockLevelEntity[]; more: boolean }>,
): Promise<Resolved> {
  if (by.id !== undefined) {
    const [entity] = await byIds([by.id]);
    return entity
      ? { ok: true, entity, matched: 'exact' }
      : { ok: false, result: { status: 'not_found', field } };
  }
  const { all, capped } = await collect(page);
  const found = pick(by.name ?? '', all, capped);
  if (found.kind === 'one')
    return { ok: true, entity: found.entity, matched: found.matched };
  if (found.kind === 'many')
    return {
      ok: false,
      result: {
        status: 'ambiguous',
        field,
        alternatives: found.entities
          .slice(0, maxAlternatives)
          .map(({ id, label }) => ({ id, label })),
        more: found.entities.length > maxAlternatives,
      },
    };
  return {
    ok: false,
    result:
      found.kind === 'capped'
        ? { status: 'too_many', field }
        : { status: 'not_found', field },
  };
}

/**
 * Resolve one product (and optionally one location) to its stock levels.
 * Exact id, code or name wins; several candidates are returned for the caller
 * to choose, never guessed.
 */
export async function resolveStockLevelQuery(
  reader: StockLevelsReader,
  input: unknown,
): Promise<StockLevelsResult> {
  const invalid = validateOperationInput(
    INVENTORY_STOCK_LEVELS_READ.inputSchema,
    input,
  );
  if (invalid) throw new OperationError('invalid', invalid);
  const query = input as {
    product?: string;
    skuId?: string;
    location?: string;
    locationId?: string;
    state?: string;
  };
  if ((query.product === undefined) === (query.skuId === undefined))
    throw new OperationError('invalid', 'Give either product or skuId.');
  if (query.location !== undefined && query.locationId !== undefined)
    throw new OperationError('invalid', 'Give either location or locationId.');
  if (query.product !== undefined && !normalizeStockLookup(query.product))
    throw new OperationError('invalid', 'product must not be blank.');
  if (query.skuId !== undefined && !query.skuId.trim())
    throw new OperationError('invalid', 'skuId must not be blank.');
  if (query.location !== undefined && !normalizeStockLookup(query.location))
    throw new OperationError('invalid', 'location must not be blank.');
  if (query.locationId !== undefined && !query.locationId.trim())
    throw new OperationError('invalid', 'locationId must not be blank.');

  const sku = await resolveEntity(
    'product',
    { id: query.skuId, name: query.product },
    (ids) => reader.skusByIds(ids),
    (n) => reader.pageSkus(n),
  );
  if (!sku.ok) return sku.result;
  const wantsLocation =
    query.location !== undefined || query.locationId !== undefined;
  const where = wantsLocation
    ? await resolveEntity(
        'location',
        { id: query.locationId, name: query.location },
        (ids) => reader.locationsByIds(ids),
        (n) => reader.pageLocations(n),
      )
    : undefined;
  if (where && !where.ok) return where.result;
  if ((await reader.isStockCounted?.(sku.entity.id)) === false)
    return {
      status: 'not_counted',
      product: { id: sku.entity.id, label: sku.entity.label },
    };

  const rows = (await reader.levelsForSku(sku.entity.id)).filter(
    (row) =>
      (!where || row.locationId === where.entity.id) &&
      (!query.state || row.state === query.state),
  );
  const labels = new Map(
    (
      await reader.locationsByIds([...new Set(rows.map((r) => r.locationId))])
    ).map((entity) => [entity.id, entity.label] as const),
  );
  const levels = rows.flatMap((row) => {
    const label = labels.get(row.locationId);
    // A location the caller may not read is omitted, not shown as a raw id.
    return label === undefined
      ? []
      : [
          {
            location: { id: row.locationId, label },
            state: row.state,
            qty: row.qty,
          },
        ];
  });
  levels.sort(
    (a, b) =>
      a.location.label.localeCompare(b.location.label) ||
      a.state.localeCompare(b.state),
  );
  const byState = new Map<string, number[]>();
  for (const { state, qty } of levels)
    byState.set(state, [...(byState.get(state) ?? []), qty]);
  const unit = (await reader.unitFor?.(sku.entity.id)) ?? { unit: null };
  return {
    status: 'ok',
    product: { id: sku.entity.id, label: sku.entity.label },
    matched: sku.matched,
    unit: unit.conflict ? null : unit.unit,
    unitConflict: unit.conflict === true,
    levels,
    totals: Object.fromEntries(
      [...byState].map(([state, qtys]) => [state, sum(qtys)]),
    ),
  };
}
