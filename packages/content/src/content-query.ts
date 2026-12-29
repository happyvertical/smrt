/**
 * Bounded, tenant-safe content data queries (#2452) over the canonical
 * transport-neutral query protocol (#2444).
 *
 * `ContentList` (and any other consumer) sends a `DataQueryRequest`; this
 * module normalizes it against a schema derived from the registered `Content`
 * field metadata, executes it through `SmrtCollection.list/count/facets` — never
 * raw SQL, never a full collection hydration — and returns a validated
 * `DataQueryResult`.
 *
 * Three independent boundaries protect a read:
 *
 * 1. **Schema** — `buildContentQuerySchema()` declares the only field ids a
 *    caller may name. `sensitive`, `readPermission`-gated, transient,
 *    non-column-backed, tenant, and internal (`_`-prefixed) fields are never
 *    declared, so `normalizeDataQueryRequest()` rejects them outright.
 * 2. **Collection** — every projection, order term, and predicate still passes
 *    through `SmrtCollection`, which independently refuses sensitive and
 *    permission-gated fields. A schema bug alone cannot expose a field.
 * 3. **Scope** — trusted, server-derived conditions are ANDed into every branch
 *    of the caller's filter, so a request can only ever narrow the read.
 */

import {
  createDataQueryFingerprint,
  DataQueryValidationError,
  getClassName,
  normalizeDataQueryRequest,
  normalizeDataQueryResult,
  normalizeDataQuerySchema,
  ObjectRegistry,
  toSnakeCase,
} from '@happyvertical/smrt-core';
import {
  getCurrentTenant,
  isSuperAdminBypass,
  isSystemContext,
  isTenancyEnabled,
} from '@happyvertical/smrt-tenancy';
import type {
  DataQueryFacetResult,
  DataQueryFieldDescriptor,
  DataQueryFilter,
  DataQueryFilterOperator,
  DataQueryRequest,
  DataQueryResult,
  DataQueryRow,
  DataQuerySchema,
  DataQuerySort,
} from '@happyvertical/smrt-types';

/** Registered qualified name of the STI base every content query reads. */
export const CONTENT_QUERY_CLASS_NAME = '@happyvertical/smrt-content:Content';

/** Row identity for every content query. Never a page or display index. */
export const CONTENT_QUERY_IDENTITY_FIELD = 'id';

/**
 * Deterministic default ordering: most recently updated first, tie-broken by
 * id. `updated_at` is chosen over `publish_date` deliberately — it is always
 * populated, so ordering never depends on engine-specific NULL placement, and
 * it matches the ordering the rest of the `Contents` collection already uses.
 */
export const CONTENT_QUERY_DEFAULT_SORT: DataQuerySort[] = [
  { field: 'updated_at', direction: 'desc' },
  { field: CONTENT_QUERY_IDENTITY_FIELD, direction: 'asc' },
];

/** Page bounds. Content rows can carry long text, so the ceiling is modest. */
export const CONTENT_QUERY_DEFAULT_PAGE_LIMIT = 50;
export const CONTENT_QUERY_MAX_PAGE_LIMIT = 200;
export const CONTENT_QUERY_MAX_RESULT_BYTES = 1_000_000;

/**
 * Fields the content query never declares even though they are column-backed.
 *
 * `body` is a document, not list data: the canonical envelope caps a scalar at
 * {@link DATA_QUERY_MAX_STRING_LENGTH} characters, so a real body could only
 * ever be returned mangled. Read a body through the item route
 * (`GET /api/v1/contents/{id}`), which serializes it in full.
 */
export const CONTENT_QUERY_EXCLUDED_FIELD_IDS: readonly string[] = ['body'];

/**
 * The protocol's hard scalar cap (`dataQueryScalar` in
 * `@happyvertical/smrt-core`): a string value longer than this makes the whole
 * result invalid, so long values are truncated and flagged instead.
 */
export const DATA_QUERY_MAX_STRING_LENGTH = 4_096;

/**
 * The protocol's limits for a `json` field, mirrored from
 * `canonicalJson` in `@happyvertical/smrt-core`. Exceeding any of them makes
 * the whole result invalid rather than the one value, so the adapter bounds a
 * JSON document itself (see `boundJsonValue`).
 */
export const DATA_QUERY_MAX_JSON_STRING_LENGTH = 65_536;
export const DATA_QUERY_MAX_JSON_CONTAINER_ITEMS = 1_000;
export const DATA_QUERY_MAX_JSON_DEPTH = 16;

/**
 * Keys `plainObject` refuses outright (`FORBIDDEN_DATA_QUERY`), mirrored from
 * `@happyvertical/smrt-core`. This is a *validity* rule rather than a size
 * limit, and it is the reachable one: `metadata` is the documented extension
 * point, it is writable through the generated REST API and through
 * `Content.mirror()` ingestion, and `JSON.parse` of the stored column creates
 * an own `__proto__` property. One row carrying such a key would otherwise make
 * every query projecting that field return 400 for the whole page, with no way
 * to page past it.
 */
export const DATA_QUERY_FORBIDDEN_JSON_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

/**
 * Bytes held back from the row budget for the envelope itself (request id,
 * fingerprint, page, total, freshness, warnings). The normalizer re-checks the
 * complete serialized envelope against `maxResultBytes`, so the row budget must
 * leave room for it.
 */
export const RESULT_ENVELOPE_RESERVE_BYTES = 4_096;

/**
 * Smallest row allowance a page can be given and still answer with anything.
 * Comfortably holds one identity-only row plus a few projected scalars.
 */
const MIN_RESULT_ROW_BYTES = 512;

/**
 * The smallest `maxResultBytes` a schema may declare.
 *
 * The row budget is `maxResultBytes` minus the envelope reserve, so a schema
 * below the reserve leaves nothing for rows: every query would answer with an
 * empty page flagged `truncated`, forever, and a page small enough that the
 * metadata alone overruns the budget would fail `normalizeDataQueryResult`
 * outright. Both look like "no content matched" from the outside.
 *
 * `schema` is trusted adapter configuration, never caller input, so a budget
 * this small is a deployment mistake rather than a bad request — and it is
 * refused loudly at the boundary rather than degrading every read.
 */
export const CONTENT_QUERY_MIN_RESULT_BYTES =
  RESULT_ENVELOPE_RESERVE_BYTES + MIN_RESULT_ROW_BYTES;

/**
 * Refuse a result budget too small to carry an envelope and a row.
 *
 * Throws a plain `Error`, not a `DataQueryValidationError`: a validation error
 * becomes a 400 and tells the caller they asked for something wrong, when the
 * fault is in the host's own schema. This mirrors how an unusable `scope` is
 * refused.
 *
 * Applied uniformly across query modes, including `count`, which returns no
 * rows and would technically work. A schema too small to serve its own row
 * mode is misconfigured whatever this particular request asked for, and letting
 * `count` succeed would hide that until the first rows query.
 */
function assertUsableResultBudget(schema: DataQuerySchema): void {
  const budget = schema.maxResultBytes ?? CONTENT_QUERY_MAX_RESULT_BYTES;
  if (budget >= CONTENT_QUERY_MIN_RESULT_BYTES) return;
  throw new Error(
    `Content query schema maxResultBytes must be at least ${CONTENT_QUERY_MIN_RESULT_BYTES} ` +
      `(${RESULT_ENVELOPE_RESERVE_BYTES} reserved for the result envelope, ` +
      `${MIN_RESULT_ROW_BYTES} for rows); received ${budget}.`,
  );
}

/**
 * Upper bound on OR branches handed to the collection query builder.
 *
 * Exported so a client can mirror it: the null-safe `ne`/`notIn` lowering below
 * turns one predicate into two branches, and an `all` of them multiplies, so a
 * caller has to be able to stop short of the ceiling rather than be refused.
 */
export const MAX_CONTENT_QUERY_OR_BRANCHES = 128;

const encoder = new TextEncoder();

/** One AND-ed group of SMRT `where` conditions. */
type WhereCondition = Record<string, unknown>;

/** Bounded disjunctive-normal-form `where`: outer OR of inner AND groups. */
type WhereDnf = WhereCondition[][];

/**
 * The subset of `SmrtCollection` a content query needs. Structural so this
 * module never imports `Contents` (which imports this one) and so a host can
 * supply an application-owned collection that preserves the same boundary.
 */
export interface ContentQueryCollection {
  list(options: {
    select?: readonly string[];
    where?: WhereCondition | WhereDnf;
    offset?: number;
    limit?: number;
    orderBy?: string | string[];
  }): Promise<Record<string, unknown>[]>;
  count(options?: { where?: WhereCondition | WhereDnf }): Promise<number>;
  facets(options: {
    fields: readonly (string | { field: string; limit?: number })[];
    where?: WhereCondition | WhereDnf;
  }): Promise<{ field: string; values: { value: unknown; count: number }[] }[]>;
}

/**
 * Trusted, server-derived narrowing conditions.
 *
 * Each entry is a plain SMRT `where` condition object (`{ status: 'published' }`,
 * `{ 'publish_date <=': someInstant }`, `{ category: ['news', 'sport'] }`).
 * Every condition is ANDed into **every** OR branch of the caller's filter.
 */
export type ContentQueryScope = WhereCondition | readonly WhereCondition[];

export interface ContentQueryOptions {
  /**
   * Application-supplied narrowing conditions derived from the authenticated
   * server-side context — never from the request body.
   *
   * This is how an application expresses site, organization, workspace, or
   * ownership scoping. The framework deliberately does not model site or
   * organization: `Content` carries tenancy plus a freeform `metadata` blob and
   * nothing else, so the host that knows what "site" means for its deployment
   * passes the conditions that mean it here (a subclass column, a denormalized
   * id column, a pre-resolved id list, and so on).
   *
   * SECURITY INVARIANT: scope may only come from trusted server-side context. A
   * `DataQueryRequest` has no way to supply, replace, widen, or remove a scope
   * condition — scope conditions are ANDed into every branch of the caller's
   * filter, including inside `any`/`not` branches, so a request can only ever
   * narrow the result set. Never derive `scope` from client input.
   *
   * `undefined` and `[]` mean OPPOSITE things. Omit the option to apply no
   * application scope; pass an empty array to say the principal is permitted
   * nothing, which matches no rows. A host deriving the scope from an
   * allowed-resource list gets the safe answer by construction: an empty list
   * denies instead of unlocking the whole tenant.
   */
  scope?: ContentQueryScope;
  /**
   * Trusted adapter policy override. Defaults to the memoized `Content` schema.
   * This is adapter configuration, never caller input; it exists so a host (or
   * a test) can execute the same bounded protocol against another registered
   * class. Supplying a schema does NOT relax the collection-level field checks.
   */
  schema?: DataQuerySchema;
}

/**
 * Validate a host-supplied schema before anything depends on it.
 *
 * `executeContentQuery` performs the same checks on every request, so a
 * misconfigured schema can never actually serve a query — but a request-path
 * failure reaches the caller as an opaque 500 through the generated route, with
 * the message that names the minimum only in the server log. Call this once
 * where the schema is configured, so the failure lands next to the mistake:
 *
 * ```ts
 * const schema = buildAdminContentSchema();
 * assertContentQuerySchema(schema); // at startup, not on the first request
 * ```
 *
 * Covers core's own schema rules as well as this adapter's, so one call is
 * enough.
 */
export function assertContentQuerySchema(schema: DataQuerySchema): void {
  normalizeDataQuerySchema(schema);
  assertUsableResultBudget(schema);
}

/**
 * Resolve the fail-closed tenant read scope for a content query.
 *
 * Mirrors the generated route helpers `tenantReadScope()` /
 * `tenantReadOptionsScope()`: with tenancy enabled and no active tenant
 * context, reads are restricted to NULL-tenant (global) rows rather than
 * passing through unfiltered, because `Content` is
 * `@TenantScoped({ mode: 'optional' })` and the interceptor alone would not
 * filter an anonymous read. `withSystemContext()` and super-admin bypass remain
 * the explicit, deliberate cross-tenant paths.
 */
export function resolveContentTenantReadScope():
  | { tenantId: string | null }
  | undefined {
  if (!isTenancyEnabled()) return undefined;
  if (isSuperAdminBypass() || isSystemContext()) return undefined;
  return { tenantId: getCurrentTenant()?.tenantId ?? null };
}

function queryFail(message: string, code = 'INVALID_DATA_QUERY'): never {
  throw new DataQueryValidationError(message, code);
}

function isPlainRecord(value: unknown): value is WhereCondition {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function queryFieldType(
  type: unknown,
): DataQueryFieldDescriptor['type'] | undefined {
  switch (type) {
    case 'text':
    case 'foreignKey':
    case 'crossPackageRef':
      return 'string';
    case 'integer':
    case 'decimal':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'datetime':
      return 'datetime';
    case 'json':
      return 'json';
    // `meta`, `oneToMany`, `manyToMany`, and anything a future scanner adds are
    // not column-backed scalars. Fail closed by leaving them undeclared.
    default:
      return undefined;
  }
}

function filterOperatorsFor(
  type: DataQueryFieldDescriptor['type'],
): DataQueryFilterOperator[] | undefined {
  switch (type) {
    case 'string':
      return [
        'eq',
        'ne',
        'gt',
        'gte',
        'lt',
        'lte',
        'in',
        'notIn',
        'like',
        'startsWith',
        'endsWith',
      ];
    case 'number':
    case 'datetime':
      return ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn'];
    case 'boolean':
      return ['eq', 'ne', 'in', 'notIn'];
    // JSON columns store serialized documents; there is no portable predicate
    // for them at the collection boundary, so they stay unfilterable.
    case 'json':
      return undefined;
  }
}

/*
 * Id-column and NULL-ordering rules. These mirror `ID_FIELD_FILTER_OPERATORS`,
 * `uuidColumnFieldIds` and `dataQueryOrderByTerms` in `@happyvertical/smrt-agents`'
 * generic collection adapter exactly; they are copied rather than imported
 * because this module ships on the main content entry, which must not pull in
 * the agents runtime. Folding this adapter into that one (#2912) removes the
 * copy. The id-VALUE check lives at the agent/HTTP boundary
 * (`createContentListDataSurfaceDefinition`), which can import agents.
 */

/** Operators an id (native `UUID` column) field accepts. */
const ID_FIELD_FILTER_OPERATORS: DataQueryFilterOperator[] = [
  'eq',
  'in',
  'ne',
  'notIn',
];

/** Null tests (#4448), declared only on a field whose column can hold null. */
const NULL_TEST_FILTER_OPERATORS: DataQueryFilterOperator[] = [
  'isNotNull',
  'isNull',
];

/**
 * Declared field ids whose column can hold null (manifest schema): present,
 * not `notNull`, and not the primary key. Mirrors `nullableColumnFieldIds`.
 */
function nullableColumnFieldIds(
  qualifiedName: string,
  fieldIds: Iterable<string>,
): Set<string> {
  const schema =
    ObjectRegistry.getSchema(qualifiedName) ??
    ObjectRegistry.getSchema(getClassName(qualifiedName));
  const columns = schema?.columns ?? {};
  const ids = new Set<string>();
  for (const id of fieldIds) {
    const column = columns[toSnakeCase(id)] ?? columns[id];
    if (column && column.notNull !== true && column.primaryKey !== true) {
      ids.add(id);
    }
  }
  return ids;
}

/** Declared field ids that live in a native `UUID` column (manifest schema). */
function uuidColumnFieldIds(
  qualifiedName: string,
  fieldIds: Iterable<string>,
): Set<string> {
  const schema =
    ObjectRegistry.getSchema(qualifiedName) ??
    ObjectRegistry.getSchema(getClassName(qualifiedName));
  const columns = schema?.columns ?? {};
  const ids = new Set<string>();
  for (const id of fieldIds) {
    const column = columns[toSnakeCase(id)] ?? columns[id];
    if (String(column?.type ?? '').toUpperCase() === 'UUID') ids.add(id);
  }
  return ids;
}

interface RegistryFieldLike {
  type?: unknown;
  sensitive?: unknown;
  readPermission?: unknown;
  transient?: unknown;
  _meta?: Record<string, unknown>;
  __tenancy?: Record<string, unknown>;
  [key: string]: unknown;
}

function meta(field: RegistryFieldLike): Record<string, unknown> {
  return isPlainRecord(field._meta) ? field._meta : {};
}

/** `sensitive`/`readPermission` may be declared top-level or under `_meta`. */
function isRestrictedField(field: RegistryFieldLike): boolean {
  const fieldMeta = meta(field);
  return (
    field.sensitive === true ||
    fieldMeta.sensitive === true ||
    typeof field.readPermission === 'string' ||
    typeof fieldMeta.readPermission === 'string'
  );
}

function isTransientField(field: RegistryFieldLike): boolean {
  return field.transient === true || meta(field).transient === true;
}

function isTenantField(name: string, field: RegistryFieldLike): boolean {
  const fieldMeta = meta(field);
  const tenancy = isPlainRecord(field.__tenancy)
    ? field.__tenancy
    : isPlainRecord(fieldMeta.__tenancy)
      ? fieldMeta.__tenancy
      : undefined;
  return (
    tenancy?.isTenantIdField === true ||
    name === 'tenantId' ||
    name === 'tenant_id'
  );
}

/**
 * Build a `DataQuerySchema` from registered field metadata.
 *
 * Excluded, and therefore un-nameable by any caller:
 * - `sensitive` and `readPermission`-gated fields (exposure boundary);
 * - transient and non-column-backed fields (`meta`, `oneToMany`, `manyToMany`);
 * - the tenant field — tenancy is enforced by the executor, and a caller must
 *   never be able to filter, sort, project, or facet on it;
 * - internal `_`-prefixed fields such as the STI discriminator.
 */
async function buildQuerySchemaForClass(
  qualifiedName: string,
  excluded: ReadonlySet<string>,
): Promise<DataQuerySchema> {
  const registered = (await ObjectRegistry.getAllFields(qualifiedName)) as Map<
    string,
    RegistryFieldLike
  >;
  const idFields = uuidColumnFieldIds(qualifiedName, registered.keys());
  const nullableFields = nullableColumnFieldIds(
    qualifiedName,
    registered.keys(),
  );
  const fields: DataQueryFieldDescriptor[] = [];
  for (const [name, field] of registered) {
    if (name.startsWith('_')) continue;
    if (excluded.has(name)) continue;
    if (isRestrictedField(field)) continue;
    if (isTransientField(field)) continue;
    if (isTenantField(name, field)) continue;
    const type = queryFieldType(field.type);
    if (!type) continue;
    const valueOperators = idFields.has(name)
      ? [...ID_FIELD_FILTER_OPERATORS]
      : filterOperatorsFor(type);
    // JSON stays unfilterable: no value operator, so no null test either.
    const filterOperators =
      valueOperators && nullableFields.has(name)
        ? [...valueOperators, ...NULL_TEST_FILTER_OPERATORS]
        : valueOperators;
    fields.push({
      id: name,
      type,
      projectable: true,
      // JSON documents have no portable ordering at the SQL layer.
      sortable: type !== 'json',
      // Facets group by the stored column: only bounded scalar domains are
      // useful, and the identity field is unique by definition.
      facetable:
        name !== CONTENT_QUERY_IDENTITY_FIELD &&
        (type === 'string' || type === 'boolean' || type === 'number'),
      ...(filterOperators ? { filterOperators } : {}),
    });
  }

  const identity = fields.find(
    (field) => field.id === CONTENT_QUERY_IDENTITY_FIELD,
  );
  if (!identity) {
    throw new Error(
      `${qualifiedName} does not declare a queryable '${CONTENT_QUERY_IDENTITY_FIELD}' field`,
    );
  }

  const declared = new Set(fields.map((field) => field.id));
  const defaultSort = CONTENT_QUERY_DEFAULT_SORT.filter((term) =>
    declared.has(term.field),
  );

  return {
    version: 1,
    identityField: CONTENT_QUERY_IDENTITY_FIELD,
    fields,
    defaultPageLimit: CONTENT_QUERY_DEFAULT_PAGE_LIMIT,
    maxPageLimit: CONTENT_QUERY_MAX_PAGE_LIMIT,
    maxResultBytes: CONTENT_QUERY_MAX_RESULT_BYTES,
    ...(defaultSort.length > 0 ? { defaultSort } : {}),
    supports: {
      // Offset paging only: cursor paging would need an opaque, query-bound
      // cursor the collection read path does not issue today.
      cursorPagination: false,
      // Live table reads; no snapshot or as-of capability.
      consistency: false,
      facets: true,
    },
  };
}

const schemaCache = new Map<string, Promise<DataQuerySchema>>();

/**
 * Memoized query schema for one registered class (keyed by qualified name).
 * The schema is derived from immutable registration metadata, so it is built
 * once per process rather than per request.
 */
export function buildDataQuerySchemaForClass(
  qualifiedName: string,
  options: { exclude?: readonly string[] } = {},
): Promise<DataQuerySchema> {
  const excluded = [...new Set(options.exclude ?? [])].sort();
  const key = `${qualifiedName}::${excluded.join(',')}`;
  const cached = schemaCache.get(key);
  if (cached) return cached;
  const pending = buildQuerySchemaForClass(
    qualifiedName,
    new Set(excluded),
  ).catch((cause) => {
    schemaCache.delete(key);
    throw cause;
  });
  schemaCache.set(key, pending);
  return pending;
}

/** Memoized bounded query schema for `Content`. */
export function buildContentQuerySchema(): Promise<DataQuerySchema> {
  return buildDataQuerySchemaForClass(CONTENT_QUERY_CLASS_NAME, {
    exclude: CONTENT_QUERY_EXCLUDED_FIELD_IDS,
  });
}

/** Testing seam: drop memoized schemas so a rebuild re-reads the registry. */
export function clearContentQuerySchemaCache(): void {
  schemaCache.clear();
}

function inverseOperator(
  operator: DataQueryFilterOperator,
): DataQueryFilterOperator {
  switch (operator) {
    case 'eq':
      return 'ne';
    case 'ne':
      return 'eq';
    case 'gt':
      return 'lte';
    case 'gte':
      return 'lt';
    case 'lt':
      return 'gte';
    case 'lte':
      return 'gt';
    case 'in':
      return 'notIn';
    case 'notIn':
      return 'in';
    case 'isNull':
      return 'isNotNull';
    case 'isNotNull':
      return 'isNull';
    case 'like':
    case 'startsWith':
    case 'endsWith':
      return queryFail(
        'Content queries cannot negate a like predicate',
        'DATA_QUERY_UNSUPPORTED',
      );
  }
}

/**
 * Lower one condition to bounded DNF.
 *
 * `negated` says the condition was reached through an odd number of `not`s and
 * its operator has already been inverted by {@link inverseOperator}. It matters
 * only for the ordered comparisons: `lte` asked for directly must exclude a
 * NULL row, exactly as SQL and the local evaluator both do, while the `lte`
 * that `not(gt)` produces must INCLUDE it or the predicate and its negation are
 * not complements and a row with no value falls through both.
 */
function conditionToDnf(
  field: string,
  operator: DataQueryFilterOperator,
  value: unknown,
  negated = false,
): WhereDnf {
  const key = (suffix: string) => (suffix ? `${field} ${suffix}` : field);
  const single = (whereKey: string, whereValue: unknown): WhereDnf => [
    [{ [whereKey]: whereValue }],
  ];

  // Null tests (#4448): `{ field: null }` is IS NULL and `{ 'field !=': null }`
  // IS NOT NULL, so each is the exact complement of the other under negation.
  if (operator === 'isNull') return single(field, null);
  if (operator === 'isNotNull') return single(key('!='), null);

  if (operator === 'in') {
    const values = (value as unknown[]) ?? [];
    const nonNull = values.filter((entry) => entry !== null);
    if (nonNull.length === 0) return single(field, null);
    if (nonNull.length === values.length) return single(key('in'), nonNull);
    // SQL `IN` never matches NULL; model the caller-visible union explicitly.
    return [[{ [field]: null }], [{ [key('in')]: nonNull }]];
  }

  if (operator === 'notIn') {
    const values = (value as unknown[]) ?? [];
    if (values.length === 0) {
      // The normalizer refuses an empty list, so this is unreachable; failing
      // is still the only safe answer, because "excludes nothing" would have to
      // be an unbounded OR branch.
      return queryFail(
        'Content query notIn requires at least one value',
        'DATA_QUERY_UNSUPPORTED',
      );
    }
    // `buildWhere()` has no NOT IN primitive. A bounded AND of inequalities has
    // the same null-safe semantics and stays fully validated by the collection.
    const inequalities = values
      .filter((entry) => entry !== null)
      .map((entry) => ({ [key('!=')]: entry }));
    if (values.some((entry) => entry === null)) {
      // A listed `null` says "rows with no value are excluded too", so the
      // null-safe union below must NOT be added — it would return exactly the
      // rows the caller asked to exclude, and would make `in [x, null]` and its
      // negation overlap. `{ field '!=': null }` is `IS NOT NULL`.
      return [[...inequalities, { [key('!=')]: null }]];
    }
    // No `null` was listed. SQL's `<>` is UNKNOWN for NULL, so a bare AND of
    // inequalities silently excludes rows with no value at all — while the
    // caller-visible meaning of "not one of these" includes them, and the local
    // evaluator agrees. Model that union explicitly, exactly as `in` does
    // above, so the same shared link returns the same rows whether the list is
    // server-backed or not.
    return [[{ [field]: null }], inequalities];
  }

  if (operator === 'ne' && value !== null) {
    // Same reasoning as `notIn`. A `ne null` is left alone: it is the
    // `isNotNull` predicate, and unioning IS NULL into it would match every row.
    return [[{ [field]: null }], [{ [key('!=')]: value }]];
  }

  const suffixes: Record<
    Exclude<DataQueryFilterOperator, 'in' | 'notIn' | 'isNull' | 'isNotNull'>,
    string
  > = {
    eq: '',
    ne: '!=',
    gt: '>',
    gte: '>=',
    lt: '<',
    lte: '<=',
    like: 'like',
    startsWith: 'like',
    endsWith: 'like',
  };

  if (
    negated &&
    (operator === 'gt' ||
      operator === 'gte' ||
      operator === 'lt' ||
      operator === 'lte')
  ) {
    // The complement of an ordered comparison. SQL's `>`/`<` are UNKNOWN for
    // NULL, so `not(gt v)` lowered as a bare `<= v` leaves a row with no value
    // matching NEITHER side — the same gap `ne`/`notIn` close above. `eq`
    // reached by negating `ne` gets no union: the complement of
    // "IS NULL OR <> v" is "= v", which excludes NULL by construction.
    return [[{ [field]: null }], [{ [key(suffixes[operator])]: value }]];
  }

  // The value is text, never a pattern: escape it and let the operator decide
  // the anchoring, so a caller can neither widen the match with `%`/`_` nor
  // drive a costly wildcard pattern.
  if (
    operator === 'like' ||
    operator === 'startsWith' ||
    operator === 'endsWith'
  ) {
    const text = String(value).replace(/[\\%_]/g, '\\$&');
    return single(
      key(suffixes[operator]),
      `${operator === 'startsWith' ? '' : '%'}${text}${operator === 'endsWith' ? '' : '%'}`,
    );
  }

  return single(key(suffixes[operator]), value);
}

function crossProduct(left: WhereDnf, right: WhereDnf): WhereDnf {
  if (left.length * right.length > MAX_CONTENT_QUERY_OR_BRANCHES) {
    return queryFail(
      `Content query filter expands beyond ${MAX_CONTENT_QUERY_OR_BRANCHES} OR branches`,
      'DATA_QUERY_UNSUPPORTED',
    );
  }
  return left.flatMap((leftGroup) =>
    right.map((rightGroup) => [...leftGroup, ...rightGroup]),
  );
}

function filterToDnf(
  filter: DataQueryFilter,
  declared: ReadonlySet<string>,
  negate = false,
): WhereDnf {
  if (filter.kind === 'condition') {
    // The normalizer already rejected undeclared fields; re-check so a schema
    // and an executor can never disagree about what is queryable.
    if (!declared.has(filter.field)) {
      return queryFail(
        `Content query filter field is not declared: ${filter.field}`,
        'DATA_QUERY_FILTER_NOT_ALLOWED',
      );
    }
    return conditionToDnf(
      filter.field,
      negate ? inverseOperator(filter.operator) : filter.operator,
      filter.value,
      negate,
    );
  }

  if (filter.kind === 'not') {
    return filterToDnf(filter.filter, declared, !negate);
  }

  // De Morgan: a negated `any` behaves as an `all` of negated children.
  const combineWithAnd =
    (filter.kind === 'all' && !negate) || (filter.kind === 'any' && negate);
  if (combineWithAnd) {
    return filter.filters.reduce<WhereDnf>(
      (combined, child) =>
        crossProduct(combined, filterToDnf(child, declared, negate)),
      [[]],
    );
  }

  const branches = filter.filters.flatMap((child) =>
    filterToDnf(child, declared, negate),
  );
  if (branches.length > MAX_CONTENT_QUERY_OR_BRANCHES) {
    return queryFail(
      `Content query filter expands beyond ${MAX_CONTENT_QUERY_OR_BRANCHES} OR branches`,
      'DATA_QUERY_UNSUPPORTED',
    );
  }
  return branches;
}

function normalizeScopeConditions(
  scope: ContentQueryScope | undefined,
): WhereCondition[] {
  if (scope === undefined) return [];
  const candidates = Array.isArray(scope)
    ? (scope as readonly unknown[])
    : [scope];
  return candidates.map((candidate) => {
    if (!isPlainRecord(candidate) || Object.keys(candidate).length === 0) {
      throw new Error(
        'Content query scope conditions must be non-empty plain objects',
      );
    }
    return { ...candidate };
  });
}

/**
 * A scope condition no row can satisfy.
 *
 * `id` is the primary key, so it is never NULL and `id IS NULL` is false for
 * every row on every dialect — the portable way to say "permit nothing" through
 * a `where` clause rather than by special-casing the read path.
 */
const DENY_ALL_SCOPE_CONDITION: WhereCondition = Object.freeze({
  [CONTENT_QUERY_IDENTITY_FIELD]: null,
});

/**
 * Normalize the APPLICATION scope, where an explicitly empty set denies.
 *
 * The two absences are not the same thing, and conflating them is an
 * authorization fail-open:
 *
 * - `undefined` means "this deployment applies no application scope" — read
 *   the tenant, subject to tenancy alone.
 * - `[]` means "the set of conditions this principal is permitted is EMPTY".
 *   A host builds a scope from an allowed-resource list — the sites,
 *   workspaces, or organizations this principal may see — and that list is
 *   empty exactly when the principal may see nothing. Treating it as "no
 *   scope" turns *access to zero sites* into *access to every row in the
 *   tenant*, which is the failure the two-layer scope design exists to
 *   prevent.
 *
 * An empty set is a legitimate authorization state, not a programming error, so
 * it lowers to a predicate that matches nothing rather than throwing — a throw
 * would answer a correct "you may see nothing" with a 500.
 */
function normalizeApplicationScope(
  scope: ContentQueryScope | undefined,
): WhereCondition[] {
  if (scope === undefined) return [];
  const conditions = normalizeScopeConditions(scope);
  return conditions.length > 0 ? conditions : [{ ...DENY_ALL_SCOPE_CONDITION }];
}

/**
 * AND every trusted scope condition into every OR branch of the caller's
 * filter.
 *
 * This is the whole widening story: a branch can only ever gain conditions, and
 * conjunction is monotonically narrowing, so no filter shape — including
 * `any` (OR) and `not` (negation) — can produce a branch that escapes the base
 * scope. A caller predicate on a scoped field can contradict the scope (and
 * return nothing); it can never replace it.
 *
 * Returns `undefined` only when there is neither a scope nor a filter, so the
 * collection sees a plain unfiltered read rather than an empty DNF branch.
 *
 * An explicitly EMPTY scope denies rather than passing through; see
 * {@link normalizeApplicationScope}. Pass `undefined`, not `[]`, to mean "no
 * application scope".
 */
export function mergeContentQueryScope(
  scope: ContentQueryScope | undefined,
  callerWhere: WhereDnf | undefined,
): WhereDnf | undefined {
  const scopeConditions = normalizeApplicationScope(scope);
  const branches: WhereDnf =
    callerWhere && callerWhere.length > 0 ? callerWhere : [[]];
  const merged = branches.map((branch) => [...scopeConditions, ...branch]);
  if (merged.length === 1 && merged[0].length === 0) return undefined;
  if (merged.some((branch) => branch.length === 0)) {
    // An empty OR branch matches every row, which would widen the read.
    return queryFail(
      'Content query filter produced an unbounded OR branch',
      'DATA_QUERY_UNSUPPORTED',
    );
  }
  return merged;
}

/**
 * The result normalizer's warning rule: at most 100 entries, each a non-empty
 * string of at most 512 characters. A warning that names a field list derived
 * from a host-supplied schema could otherwise exceed it and fail the result
 * this warning exists to explain.
 */
export const DATA_QUERY_MAX_WARNINGS = 100;
export const DATA_QUERY_MAX_WARNING_LENGTH = 512;

/** Appends a warning bounded to what `normalizeDataQueryResult` accepts. */
function pushWarning(warnings: string[], message: string): void {
  if (warnings.length >= DATA_QUERY_MAX_WARNINGS) return;
  const text =
    message.length > DATA_QUERY_MAX_WARNING_LENGTH
      ? `${message.slice(0, DATA_QUERY_MAX_WARNING_LENGTH - 1)}\u2026`
      : message;
  if (text.length > 0) warnings.push(text);
}

/** Records values the adapter had to shorten so the caller is told. */
export interface TruncationLog {
  fields: Set<string>;
}

/**
 * Cut an over-long string to the protocol's scalar cap without leaving a lone
 * surrogate behind.
 */
function capString(
  value: string,
  limit = DATA_QUERY_MAX_STRING_LENGTH,
): string {
  if (value.length <= limit) return value;
  const cut = value.slice(0, limit);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/**
 * Bound one JSON document the same way {@link capString} bounds a scalar.
 *
 * `normalizeDataQueryResult` validates a `json` field with `canonicalJson`,
 * which *rejects the whole result* — not just the offending value — when a
 * nested string exceeds {@link DATA_QUERY_MAX_JSON_STRING_LENGTH}, a container
 * exceeds {@link DATA_QUERY_MAX_JSON_CONTAINER_ITEMS}, nesting passes
 * {@link DATA_QUERY_MAX_JSON_DEPTH}, a number is non-finite, a value is not a
 * plain JSON type, or the document contains a cycle. One row with a large
 * `metadata` blob would therefore fail an otherwise valid page.
 *
 * Every one of those is bounded here instead, and the field is flagged so the
 * caller sees `truncated` plus a warning naming it.
 */
function boundJsonValue(
  value: unknown,
  descriptor: DataQueryFieldDescriptor,
  truncation: TruncationLog | undefined,
  depth = 0,
  ancestors = new Set<object>(),
): unknown {
  const flag = (): void => {
    truncation?.fields.add(descriptor.id);
  };
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (value.length > DATA_QUERY_MAX_JSON_STRING_LENGTH) {
      flag();
      return capString(value, DATA_QUERY_MAX_JSON_STRING_LENGTH);
    }
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      flag();
      return null;
    }
    return value;
  }
  if (typeof value === 'bigint') {
    const safe =
      value <= BigInt(Number.MAX_SAFE_INTEGER) &&
      value >= BigInt(Number.MIN_SAFE_INTEGER);
    if (!safe) {
      flag();
      return null;
    }
    return Number(value);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  // Deeper than the validator accepts: keep the row, drop the sub-document.
  if (depth >= DATA_QUERY_MAX_JSON_DEPTH) {
    flag();
    return null;
  }
  if (Array.isArray(value)) {
    if (ancestors.has(value)) {
      flag();
      return null;
    }
    ancestors.add(value);
    try {
      let entries = value;
      if (entries.length > DATA_QUERY_MAX_JSON_CONTAINER_ITEMS) {
        flag();
        entries = entries.slice(0, DATA_QUERY_MAX_JSON_CONTAINER_ITEMS);
      }
      return entries.map((entry) =>
        boundJsonValue(entry, descriptor, truncation, depth + 1, ancestors),
      );
    } finally {
      ancestors.delete(value);
    }
  }
  if (!isPlainRecord(value)) {
    // A class instance, function, or symbol would fail `plainObject` outright.
    flag();
    return null;
  }
  if (ancestors.has(value)) {
    flag();
    return null;
  }
  ancestors.add(value);
  try {
    let keys = Object.keys(value);
    if (keys.length > DATA_QUERY_MAX_JSON_CONTAINER_ITEMS) {
      flag();
      keys = keys.slice(0, DATA_QUERY_MAX_JSON_CONTAINER_ITEMS);
    }
    // A null prototype, so writing a key named `__proto__` stores an own
    // property instead of invoking the inherited setter — which would silently
    // drop the key AND change this object's prototype, failing `plainObject`'s
    // prototype check on the way out. `Object.prototype` and `null` are the two
    // prototypes the validator accepts.
    const bounded = Object.create(null) as Record<string, unknown>;
    for (const key of keys) {
      if (key.length > DATA_QUERY_MAX_JSON_STRING_LENGTH) {
        flag();
        continue;
      }
      // `plainObject` REJECTS the whole result for one of these keys, and
      // `JSON.parse` of a stored `metadata` column creates an own `__proto__`
      // property, so a single row could otherwise brick every query that
      // projects the field. Dropping the key keeps the row readable.
      if (DATA_QUERY_FORBIDDEN_JSON_KEYS.has(key)) {
        flag();
        continue;
      }
      Object.defineProperty(bounded, key, {
        value: boundJsonValue(
          value[key],
          descriptor,
          truncation,
          depth + 1,
          ancestors,
        ),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return bounded;
  } finally {
    ancestors.delete(value);
  }
}

const DATE_ONLY_VALUE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `YYYY-MM-DD[T ]HH:MM[:SS[.fff]]` with no zone designator — the shape SQLite's
 * `CURRENT_TIMESTAMP` / `datetime('now')` persist. SQLite writes those in UTC,
 * but `new Date('2026-09-17 12:00:00')` reads the space-separated form as
 * *local* time, so the zone is appended explicitly instead of inferred.
 */
const NAIVE_TIMESTAMP_VALUE =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?$/;

/** ISO-8601/RFC 3339 instant in UTC, or `null` for an unrepresentable date. */
function instantOrNull(value: Date): string | null {
  return Number.isNaN(value.getTime()) ? null : value.toISOString();
}

function epochToInstant(value: number): string | null {
  if (!Number.isFinite(value)) return null;
  return instantOrNull(new Date(value));
}

/**
 * Serialize one temporal row value to an RFC 3339 instant in UTC (#2934).
 *
 * `SmrtCollection.list()` hydrates a `datetime` field into a `Date`, and a raw
 * driver row can hand back the stored string or an epoch number instead. The
 * shared result validator only accepts JSON scalars, and normalizes a
 * `datetime` descriptor's value through `normalizedInstant`, so every one of
 * those forms has to reach it as an instant string.
 *
 * An unparseable string is returned unchanged on purpose: the shared validator
 * owns that error, and its message names the field and the RFC 3339 contract.
 */
function temporalToInstant(value: unknown): unknown {
  if (value instanceof Date) return instantOrNull(value);
  if (typeof value === 'number') return epochToInstant(value);
  if (typeof value === 'bigint') {
    // An epoch outside the safe-integer range would round on the way through
    // `Number`, producing a WRONG instant. For a temporal value a missing one
    // is safer than a silently shifted one.
    const numeric = Number(value);
    return Number.isSafeInteger(numeric) ? epochToInstant(numeric) : null;
  }
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (text.length === 0) return null;
  if (DATE_ONLY_VALUE.test(text)) return `${text}T00:00:00.000Z`;
  if (NAIVE_TIMESTAMP_VALUE.test(text)) {
    return epochToInstant(Date.parse(`${text.replace(' ', 'T')}Z`)) ?? value;
  }
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) return value;
  return epochToInstant(parsed) ?? value;
}

function toDeclaredValue(
  value: unknown,
  descriptor: DataQueryFieldDescriptor,
  truncation?: TruncationLog,
): unknown {
  // Identity is authoritative: reject unsupported values instead of rewriting it.
  if (descriptor.id === CONTENT_QUERY_IDENTITY_FIELD) return value;
  if (value === undefined || value === null) return null;
  if (descriptor.type === 'datetime') return temporalToInstant(value);
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  // A json field is validated as a document, not a scalar: it has its own,
  // larger limits, and the scalar cap would corrupt a serialized payload.
  if (descriptor.type === 'json') {
    return boundJsonValue(value, descriptor, truncation);
  }
  if (typeof value === 'object') {
    try {
      value =
        JSON.stringify(value, (_key, entry) => {
          if (typeof entry !== 'bigint') return entry;
          const numeric = Number(entry);
          if (!Number.isSafeInteger(numeric)) {
            return queryFail(
              `Content query value for ${descriptor.id} exceeds the safe integer range`,
              'DATA_QUERY_RESULT_INVALID',
            );
          }
          return numeric;
        }) ?? null;
    } catch (error) {
      if (error instanceof DataQueryValidationError) throw error;
      return null;
    }
  }
  if (
    typeof value === 'string' &&
    value.length > DATA_QUERY_MAX_STRING_LENGTH
  ) {
    // The envelope rejects any scalar longer than the cap, which would turn one
    // long row into a failed query. Shorten it and say so instead.
    truncation?.fields.add(descriptor.id);
    return capString(value);
  }
  if (typeof value === 'bigint') {
    if (
      value > BigInt(Number.MAX_SAFE_INTEGER) ||
      value < BigInt(Number.MIN_SAFE_INTEGER)
    ) {
      return queryFail(
        `Content query value for ${descriptor.id} exceeds the safe integer range`,
        'DATA_QUERY_RESULT_INVALID',
      );
    }
    return Number(value);
  }
  if (descriptor.type === 'boolean' && typeof value === 'number') {
    // SQLite/DuckDB surface booleans as 0/1.
    return value !== 0;
  }
  return value;
}

function jsonByteLength(value: unknown): number {
  return encoder.encode(JSON.stringify(value) ?? 'null').byteLength;
}

export interface BoundedRows {
  rows: DataQueryRow[];
  truncated: boolean;
}

/** Cut a string to a BYTE budget without splitting a code point. */
function capStringBytes(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  const totalBytes = encoder.encode(value).byteLength;
  if (totalBytes <= maxBytes) return value;
  // Fast path: an all-ASCII value has one byte per code unit, so the cut is a
  // slice. Encoding character by character allocates a typed array PER
  // CHARACTER, which dominates the whole bounding pass on a large page.
  if (totalBytes === value.length) return value.slice(0, maxBytes);
  let used = 0;
  let end = 0;
  for (const character of value) {
    const point = character.codePointAt(0) ?? 0;
    const cost = point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    if (used + cost > maxBytes) break;
    used += cost;
    end += character.length;
  }
  return value.slice(0, end);
}

/**
 * How a field's value may give way when a row has to get smaller.
 *
 * The distinction that matters is FORMAT. A `string` is free text, so a prefix
 * of it is still a valid string. A `datetime` is an RFC 3339 instant and NO
 * prefix of one is valid — truncating it makes the adapter emit a value that
 * violates the field type it declared, and the result normalizer then rejects
 * the whole page with `must be an RFC 3339 instant`, blaming the caller for a
 * shape the adapter produced. `json` is a document with no incremental
 * shortening. Both of those are all-or-nothing.
 *
 * Numbers and booleans are already minimal, and the identity field is the row's
 * address, so neither is reducible at all.
 */
type FieldReduction = 'truncate' | 'null' | 'none';

function reductionFor(
  field: string,
  value: unknown,
  identityField: string,
  descriptors: Map<string, DataQueryFieldDescriptor>,
): FieldReduction {
  if (field === identityField || value === null) return 'none';
  const type = descriptors.get(field)?.type;
  if (type === 'json') return 'null';
  // Format-constrained: reduce to null or not at all, never to a prefix.
  if (type === 'datetime') return 'null';
  if (typeof value === 'string' && value.length > 0) return 'truncate';
  return 'none';
}

/** The JSON byte cost of a value once it has given way completely. */
const REDUCED_VALUE_BYTES: Record<FieldReduction, number> = {
  truncate: 2, // `""`
  null: 4, // `null`
  none: 0, // replaced by the value's own size
};

interface MeasuredField {
  field: string;
  /** `"key":` — fixed for the life of the row. */
  keyBytes: number;
  /** Current JSON byte cost of the value. */
  valueBytes: number;
  reduction: FieldReduction;
  /** Value bytes once fully reduced. */
  floorBytes: number;
}

interface MeasuredRow {
  fields: MeasuredField[];
  /** Braces, commas, and the array separator — independent of the values. */
  structural: number;
  /** Current serialized cost, equal to `jsonByteLength(row) + 1`. */
  cost: number;
  /** The smallest this row can ever be: every reducible value given way. */
  floor: number;
}

/**
 * Measure a row ONCE, so every later decision is arithmetic.
 *
 * The previous shrink re-serialized the whole row on every iteration AND every
 * field on every iteration, turning an ordinary page — 200 rows of a wide
 * projection at the default 1 MB budget — into seconds of blocked event loop.
 * The serialized size of an object is exactly its structural bytes plus, per
 * field, the key, a colon, and the value; so it can be recomputed from a single
 * measurement as values change, with no further stringification.
 */
function measureRow(
  row: DataQueryRow,
  descriptors: Map<string, DataQueryFieldDescriptor>,
  identityField: string,
): MeasuredRow {
  const entries = Object.entries(row);
  const fields = entries.map(([field, value]) => {
    const declared = reductionFor(field, value, identityField, descriptors);
    const valueBytes = jsonByteLength(value);
    // A reduction that would not SHRINK the field is not a reduction. `{}` and
    // `[]` serialize to two bytes, so nulling them costs four and makes the row
    // bigger; taking the reduced size as the floor unconditionally also
    // overstates the floor, which refuses pages that would have fitted.
    const reduction: FieldReduction =
      declared === 'none' || REDUCED_VALUE_BYTES[declared] < valueBytes
        ? declared
        : 'none';
    return {
      field,
      keyBytes: jsonByteLength(field),
      valueBytes,
      reduction,
      floorBytes:
        reduction === 'none' ? valueBytes : REDUCED_VALUE_BYTES[reduction],
    };
  });
  // `{`, `}`, one comma between fields, and the separator this row costs inside
  // the rows array.
  const structural = entries.length === 0 ? 3 : entries.length + 2;
  const overhead = fields.reduce(
    (sum, entry) => sum + entry.keyBytes + 1,
    structural,
  );
  return {
    fields,
    structural,
    cost: fields.reduce((sum, entry) => sum + entry.valueBytes, overhead),
    floor: fields.reduce((sum, entry) => sum + entry.floorBytes, overhead),
  };
}

/**
 * The largest per-value byte cap that keeps a set of truncatable sizes within
 * `available`, or `undefined` when even the floor does not fit.
 *
 * Classic max-min water-filling: sizes at or below the cap keep their real
 * cost, and everything above it is levelled to the cap. Solved by walking the
 * sorted sizes once rather than by repeated halving and re-measurement.
 */
function waterFillCap(
  sizes: readonly number[],
  available: number,
  floorBytes: number,
): number | undefined {
  if (sizes.length === 0)
    return available >= 0 ? Number.MAX_SAFE_INTEGER : undefined;
  if (available < sizes.length * floorBytes) return undefined;
  const sorted = [...sizes].sort((left, right) => left - right);
  let prefix = 0;
  for (let index = 0; index < sorted.length; index += 1) {
    const remaining = sorted.length - index;
    // Everything from `index` on levelled to `sorted[index]`.
    if (prefix + remaining * sorted[index] > available) {
      return Math.max(floorBytes, Math.floor((available - prefix) / remaining));
    }
    prefix += sorted[index];
  }
  return Number.MAX_SAFE_INTEGER;
}

/**
 * Shrink ONE row so its serialized form fits `allowance` bytes.
 *
 * HOW a field gives way depends on its declared type (see {@link reductionFor}):
 * a string is levelled to a shared cap, while a `json` document or a `datetime`
 * is all-or-nothing, dropped to `null`, because no prefix of either is valid.
 *
 * **Strings give way FIRST.** An all-or-nothing field loses its whole value to
 * save its bytes, so it is dropped only when the row cannot fit with it kept —
 * that is, only while it is larger than the cap the strings could otherwise
 * level down to. At a 50 KB allowance a 30 KB `metadata` blob beside a 100 KB
 * `title` therefore SURVIVES: levelling the title alone is enough. The same
 * blob beside a 20-character title does not, because no amount of levelling
 * gets there. Reaching for the largest field first would instead empty the blob
 * whenever it happened to be the biggest, discarding a whole document to save
 * bytes the strings had to spare.
 *
 * Returns `undefined` only when the row's floor exceeds the allowance. Callers
 * allocate at least each row's floor, so in practice this never fires.
 */
function shrinkRowToBytes(
  row: DataQueryRow,
  allowance: number,
  measured: MeasuredRow,
  truncation: TruncationLog,
): DataQueryRow | undefined {
  if (measured.floor > allowance) return undefined;
  const nulled = new Set<string>();
  let cap: number | undefined;

  // Give way on the all-or-nothing fields only while one of them is a bigger
  // contributor than any string would be after levelling.
  for (;;) {
    const kept = measured.fields.filter(
      (entry) => entry.reduction !== 'truncate' && !nulled.has(entry.field),
    );
    const truncatable = measured.fields.filter(
      (entry) => entry.reduction === 'truncate',
    );
    const fixed = kept.reduce((sum, entry) => sum + entry.valueBytes, 0);
    const nulledBytes = REDUCED_VALUE_BYTES.null * nulled.size;
    const overhead = measured.fields.reduce(
      (sum, entry) => sum + entry.keyBytes + 1,
      measured.structural,
    );
    const available = allowance - overhead - fixed - nulledBytes;
    cap = waterFillCap(
      truncatable.map((entry) => entry.valueBytes),
      available,
      REDUCED_VALUE_BYTES.truncate,
    );
    // An all-or-nothing field gives way only when the row cannot fit with it
    // KEPT. Dropping one loses a whole value to save a few bytes, so it is a
    // last resort rather than a race with the strings: a 200 KB `metadata`
    // blob makes the row infeasible and goes immediately, while a 26-byte
    // `updated_at` survives whenever the strings can absorb the difference.
    if (cap !== undefined) break;
    const biggestNullable = measured.fields
      .filter((entry) => entry.reduction === 'null' && !nulled.has(entry.field))
      .sort((left, right) => right.valueBytes - left.valueBytes)[0];
    if (biggestNullable === undefined) return undefined;
    nulled.add(biggestNullable.field);
  }
  if (cap === undefined) return undefined;

  const shrunk: DataQueryRow = { ...row };
  for (const entry of measured.fields) {
    if (nulled.has(entry.field)) {
      shrunk[entry.field] = null;
      truncation.fields.add(entry.field);
      continue;
    }
    if (entry.reduction !== 'truncate' || entry.valueBytes <= cap) continue;
    const original = shrunk[entry.field] as string;
    // The cap is a budget for the SERIALIZED value, so the content budget is
    // two bytes smaller; JSON escaping can inflate the rest, so the value is
    // measured once and trimmed again on the rare occasion it overshoots.
    let content = capStringBytes(original, cap - 2);
    let guard = 0;
    while (jsonByteLength(content) > cap && content.length > 0 && guard < 8) {
      guard += 1;
      const overshoot = jsonByteLength(content) - cap;
      content = capStringBytes(
        content,
        Math.max(0, encoder.encode(content).byteLength - overshoot),
      );
    }
    shrunk[entry.field] = content;
    truncation.fields.add(entry.field);
  }
  return shrunk;
}

/**
 * Share a byte budget across rows: every row keeps its irreducible floor, and
 * the surplus is divided max-min fair over what each row could still use.
 *
 * Allocating max-min fair over the rows' CURRENT costs — without seating the
 * floors first — can declare a feasible page impossible. A small row is handed
 * its whole cost while a large, mostly-irreducible row is left below its own
 * floor, so the request fails even though the floors fit the budget with room
 * to spare. Seating the floors first makes the guarantee unconditional: if
 * `sum(floors) <= budget` then every row is allocated at least its floor,
 * whatever the shape of the page.
 *
 * Exported because that guarantee is a property of the ARITHMETIC, not of any
 * page the content schema can actually produce — a row's floor is dominated by
 * the projection's key bytes, which are identical across rows, so the disparity
 * that breaks cost-first ordering is not reachable through `executeContentQuery`.
 * The property is real and worth holding; this is the level it can be held at.
 *
 * PRECONDITION: `floors[i] <= costs[i]` for every row — a floor is a size the
 * row can actually be reduced TO, so it can never exceed the size it already
 * is. {@link measureRow} guarantees this by declining any reduction that would
 * not shrink the field. The appetite below is clamped at zero so that a
 * violation still yields at least the floor rather than silently starving a row.
 *
 * @param floors - Per-row irreducible byte cost; at most the row's cost.
 * @param costs - Per-row current byte cost; always at least the floor.
 * @param budget - Bytes available for the rows themselves.
 * @returns Per-row byte allowance, each at least the row's floor.
 */
export function allocateRowBytes(
  floors: readonly number[],
  costs: readonly number[],
  budget: number,
): number[] {
  const allowances = [...floors];
  const seated = floors.reduce((sum, floor) => sum + floor, 0);
  if (seated > budget) return allowances;
  // What each row could still use ON TOP of its floor. Ordering by appetite
  // rather than by cost is what keeps a row that needs nothing from consuming
  // another row's floor.
  const appetites = costs.map((cost, index) =>
    Math.max(0, cost - floors[index]),
  );
  const order = floors
    .map((_, index) => index)
    .sort((left, right) => appetites[left] - appetites[right]);
  let surplus = budget - seated;
  let left = floors.length;
  for (const index of order) {
    const granted = Math.min(appetites[index], Math.floor(surplus / left));
    allowances[index] += granted;
    surplus -= granted;
    left -= 1;
  }
  return allowances;
}

/**
 * Keep the returned rows inside the schema byte budget WITHOUT dropping any.
 *
 * The normalizer rejects an oversized result rather than trimming it, and one
 * content row can carry megabytes of `metadata`, so the adapter has to bound
 * the payload itself. It used to do that by dropping trailing rows — which is
 * silent, permanent data loss: offset paging advances by the requested LIMIT,
 * not by the number of rows actually returned, so the next page starts past the
 * dropped rows and they are skipped on every page, forever. `DataQueryResult`'s
 * offset page is `{ kind, offset, limit, hasMore }` with no next-offset slot,
 * and the normalizer refuses a `nextCursor` on an offset page, so a
 * continuation offset cannot be expressed to say "resume at 170" either.
 *
 * So a row is never dropped for size — only shortened, which is a state the
 * result already reports through `truncated` and its warning, and which leaves
 * offset paging exact.
 *
 * Allocation is floor-first, then max-min fair. Every row is given its
 * irreducible floor before any surplus is shared, so a page whose floors fit is
 * always produced — ordering rows by their CURRENT cost could otherwise hand a
 * small row more than it needed and starve a large one below its floor,
 * declaring a feasible page impossible.
 *
 * Throws only when the floors themselves exceed the budget, which is the one
 * case no amount of shortening can reach. Failing loudly beats answering with a
 * page that silently omits rows.
 */
export function boundRowBytes(
  rows: DataQueryRow[],
  maxResultBytes: number,
  descriptors: Map<string, DataQueryFieldDescriptor>,
  identityField: string,
  truncation: TruncationLog,
): BoundedRows {
  const budget = Math.max(
    0,
    (maxResultBytes || CONTENT_QUERY_MAX_RESULT_BYTES) -
      RESULT_ENVELOPE_RESERVE_BYTES,
  );
  // `[` and `]`. Each row's `structural` charges the separator that FOLLOWS it,
  // but N rows need N-1, so a non-empty page has one separator too many; refund
  // it here rather than special-casing the last row. Without the refund a page
  // whose true size exactly equals the budget is needlessly shortened — or, if
  // it is irreducible, refused.
  const framing = rows.length > 0 ? 1 : 2;
  const measured = rows.map((row) =>
    measureRow(row, descriptors, identityField),
  );
  const total = measured.reduce((sum, row) => sum + row.cost, framing);
  if (total <= budget) return { rows, truncated: false };

  const floors = measured.reduce((sum, row) => sum + row.floor, framing);
  if (floors > budget) {
    return queryFail(
      'Content query cannot fit its rows inside the maximum result bytes; request fewer fields or a smaller page.',
      'DATA_QUERY_RESULT_TOO_LARGE',
    );
  }

  const allowances = allocateRowBytes(
    measured.map((row) => row.floor),
    measured.map((row) => row.cost),
    budget - framing,
  );

  const bounded = rows.map((row, index) => {
    if (measured[index].cost <= allowances[index]) return row;
    const shrunk = shrinkRowToBytes(
      row,
      allowances[index],
      measured[index],
      truncation,
    );
    if (shrunk === undefined) {
      return queryFail(
        'Content query cannot fit a row inside its maximum result bytes; request fewer fields or a smaller page.',
        'DATA_QUERY_RESULT_TOO_LARGE',
      );
    }
    return shrunk;
  });
  return { rows: bounded, truncated: true };
}

/**
 * `list()` order terms. The data-query contract sorts an empty (NULL) value
 * before every other value ascending and after it descending — the order the
 * query tools verify a page against — while PostgreSQL defaults to the
 * opposite when descending. The placement is therefore explicit.
 */
function orderByTerms(sort: DataQuerySort[] | undefined): string[] | undefined {
  if (!sort || sort.length === 0) return undefined;
  return sort.map((term) =>
    term.direction === 'desc'
      ? `${term.field} DESC NULLS LAST`
      : `${term.field} ASC NULLS FIRST`,
  );
}

/**
 * Execute one bounded content query.
 *
 * Every read goes through `SmrtCollection.list({ select, where, orderBy,
 * offset, limit })`, `count()`, and `facets()` — the collection remains the
 * authorization, tenancy-interception, and SQL boundary. The full collection is
 * never hydrated to filter or page in memory.
 *
 * Tenancy is applied by this function itself (see
 * {@link resolveContentTenantReadScope}) in addition to any application
 * `scope`; a caller cannot opt out of it.
 *
 * @param collection Content collection to read through.
 * @param rawRequest Untrusted `DataQueryRequest` (typically an HTTP body).
 * @param options Trusted adapter configuration — never derived from the caller.
 */
export async function executeContentQuery(
  collection: ContentQueryCollection,
  rawRequest: unknown,
  options: ContentQueryOptions = {},
): Promise<DataQueryResult> {
  const schema = options.schema ?? (await buildContentQuerySchema());
  // Configuration first: a budget too small to hold an envelope plus a row
  // would otherwise answer every query with an empty page rather than fail.
  assertUsableResultBudget(schema);
  const request: DataQueryRequest = normalizeDataQueryRequest(
    rawRequest,
    schema,
  );
  const queryFingerprint = createDataQueryFingerprint(request, schema);
  const descriptors = new Map(schema.fields.map((field) => [field.id, field]));
  const declared = new Set(descriptors.keys());

  const callerWhere = request.filter
    ? filterToDnf(request.filter, declared)
    : undefined;
  // Tenancy first, then the application scope: both are trusted, both narrow.
  // An empty application scope contributes its deny-all condition here, so it
  // survives the merge alongside tenancy rather than being mistaken for
  // "unscoped" — an empty app scope plus a tenant scope must still deny.
  const scopeConditions = [
    ...normalizeScopeConditions(resolveContentTenantReadScope()),
    ...normalizeApplicationScope(options.scope),
  ];
  // `undefined`, never `[]`: the aggregate is empty only when there genuinely
  // is no scope, and `[]` now means the opposite.
  const where = mergeContentQueryScope(
    scopeConditions.length > 0 ? scopeConditions : undefined,
    callerWhere,
  );
  const countOptions = where === undefined ? undefined : { where };

  const warnings: string[] = [];
  let truncated = false;
  let facets: DataQueryFacetResult[] | undefined;

  if (request.mode === 'rows') {
    const projection = request.projection ?? [schema.identityField];
    const offset = request.page?.kind === 'offset' ? request.page.offset : 0;
    const limit =
      request.page?.limit ??
      schema.defaultPageLimit ??
      CONTENT_QUERY_DEFAULT_PAGE_LIMIT;
    const orderBy = orderByTerms(request.sort);
    const listed = await collection.list({
      select: projection,
      offset,
      limit,
      ...(orderBy
        ? { orderBy: orderBy.length === 1 ? orderBy[0] : orderBy }
        : {}),
      ...(where === undefined ? {} : { where }),
    });
    const truncation: TruncationLog = { fields: new Set() };
    const mapped = listed.map((row) => {
      const out: DataQueryRow = {};
      for (const field of projection) {
        const descriptor = descriptors.get(field);
        if (!descriptor) {
          return queryFail(
            `Content query returned an undeclared field: ${field}`,
            'DATA_QUERY_RESULT_NOT_ALLOWED',
          );
        }
        out[field] = toDeclaredValue(row[field], descriptor, truncation);
      }
      return out;
    });
    const bounded = boundRowBytes(
      mapped,
      schema.maxResultBytes ?? CONTENT_QUERY_MAX_RESULT_BYTES,
      descriptors,
      schema.identityField,
      truncation,
    );
    const rows: DataQueryRow[] = bounded.rows;
    truncated = bounded.truncated || truncation.fields.size > 0;
    if (bounded.truncated) {
      pushWarning(
        warnings,
        'Content query shortened values to fit its maximum result bytes; request fewer fields or a smaller page.',
      );
    }
    if (truncation.fields.size > 0) {
      pushWarning(
        warnings,
        `Content query shortened over-long values in: ${[...truncation.fields].sort().join(', ')}.`,
      );
    }
    const total = await collection.count(countOptions);
    const page: DataQueryResult['page'] = {
      kind: 'offset',
      offset,
      limit,
      // No row is ever dropped for size any more, so the page is exactly the
      // rows the offset asked for and `hasMore` is a plain positional fact.
      hasMore: offset + rows.length < total,
    };
    return normalizeDataQueryResult(
      {
        version: 1 as const,
        requestId: request.requestId,
        queryFingerprint,
        identityField: schema.identityField,
        rows,
        page,
        total: { kind: 'exact' as const, value: total },
        freshness: { state: 'fresh' as const, asOf: new Date().toISOString() },
        warnings,
        truncated,
      },
      request,
      schema,
    );
  }

  const total = await collection.count(countOptions);

  if (request.mode === 'facets') {
    const requested = request.facets ?? [];
    const sourceFacets = await collection.facets({
      fields: requested.map((facet) => ({
        field: facet.field,
        limit: facet.limit,
      })),
      ...(where === undefined ? {} : { where }),
    });
    const byField = new Map(sourceFacets.map((facet) => [facet.field, facet]));
    const facetTruncation: TruncationLog = { fields: new Set() };
    // Facet values go through the SAME shared byte budget the rows do: two text
    // facets of 200 distinct 4096-character values are inside every per-value
    // cap and still over the 1 MB result limit, which would make the normalizer
    // reject an otherwise valid response.
    let facetBudget = Math.max(
      0,
      (schema.maxResultBytes ?? CONTENT_QUERY_MAX_RESULT_BYTES) -
        RESULT_ENVELOPE_RESERVE_BYTES,
    );
    let facetBudgetExhausted = false;
    facets = requested.map((facet) => {
      const descriptor = descriptors.get(facet.field);
      if (!descriptor) {
        return queryFail(
          `Content query returned an undeclared facet: ${facet.field}`,
          'DATA_QUERY_RESULT_NOT_ALLOWED',
        );
      }
      const values = byField.get(facet.field)?.values ?? [];
      // The envelope around one facet: field name, brackets, and flags.
      facetBudget -= jsonByteLength(facet.field) + 48;
      const kept: Array<{
        value: string | number | boolean | null;
        count: number;
      }> = [];
      let boundedOut = false;
      for (const entry of values.slice(0, facet.limit)) {
        const value = toDeclaredValue(
          entry.value,
          descriptor,
          facetTruncation,
        ) as string | number | boolean | null;
        const cost = jsonByteLength({ value, count: entry.count }) + 1;
        if (cost > facetBudget) {
          boundedOut = true;
          facetBudgetExhausted = true;
          break;
        }
        facetBudget -= cost;
        kept.push({ value, count: entry.count });
      }
      return {
        field: facet.field,
        values: kept,
        // The collection bounds this grouping query in the database; an exactly
        // full page may have more values, so report conservatively.
        truncated: boundedOut || values.length >= facet.limit,
      };
    });
    if (facetTruncation.fields.size > 0) {
      pushWarning(
        warnings,
        `Content query shortened over-long values in: ${[...facetTruncation.fields].sort().join(', ')}.`,
      );
    }
    if (facetBudgetExhausted) {
      pushWarning(
        warnings,
        'Content query facets were truncated to fit their maximum result bytes; request fewer facets or a smaller facet limit.',
      );
    }
    truncated =
      facets.some((facet) => facet.truncated) ||
      facetTruncation.fields.size > 0;
  }

  return normalizeDataQueryResult(
    {
      version: 1 as const,
      requestId: request.requestId,
      queryFingerprint,
      identityField: schema.identityField,
      rows: [],
      total: { kind: 'exact' as const, value: total },
      ...(facets === undefined ? {} : { facets }),
      freshness: { state: 'fresh' as const, asOf: new Date().toISOString() },
      warnings,
      truncated,
    },
    request,
    schema,
  );
}
