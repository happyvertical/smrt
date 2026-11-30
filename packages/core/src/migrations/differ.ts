/**
 * Schema Differ
 *
 * Synchronous predicate/default/SQL helpers and the `SchemaComparer` shell
 * stay lightweight at import; heavy catalog introspection, table rebuilds, and
 * data probes load on demand when `compare()` or `compareTable()` runs (#5216).
 */

import {
  isJsonAdapterHandle,
  isKnownNativeDuckDbHandle,
} from '../native-duckdb.js';
import { getDDLStrategy } from '../schema/ddl/index.js';
import type { DatabaseEngine } from '../schema/ddl/types.js';
import type {
  ColumnDefinition,
  SchemaChange,
  SchemaDefinition,
  SchemaDiff,
  SQLDataType,
} from '../schema/types.js';
import { getDatabaseEngine } from '../system/compatibility.js';
import { decideSchemaChange, hasExecutableSchemaSql } from './change-kinds.js';
import type { SchemaComparerImpl } from './differ-impl.js';
import type { RetireTableConfirmations } from './retire-plan.js';
import type { DatabaseInterface, SqlTableSchemaInfo } from './types.js';

/**
 * `mismatch.actual` of the manual change reported when a required column
 * could not be added to a populated table (#3008): the column is absent.
 */
export const REQUIRED_COLUMN_NOT_ADDED = '(column not added)';

/**
 * Valid SQLDataType values for validation
 */
const VALID_SQL_DATA_TYPES: Set<SQLDataType> = new Set([
  'TEXT',
  'INTEGER',
  'REAL',
  'BLOB',
  'BOOLEAN',
  'JSON',
  'TIMESTAMP',
  'UUID',
]);

interface GeneratedTypeUpgradeSQL {
  sql: string;
  statements?: string[];
}

/**
 * Check if a string is a valid SQLDataType
 */
function isValidSQLDataType(type: string): type is SQLDataType {
  return VALID_SQL_DATA_TYPES.has(type as SQLDataType);
}

/**
 * Options for schema comparison
 */
export interface DiffOptions {
  /** Previously recorded deployment shapes; suppress SQLite's missing-column
   * fallback when the prior table is known to be ordinary. PostgreSQL/DuckDB
   * discover removed generated declarations in one current-schema catalog read.
   */
  previousSchemas?: Record<string, SchemaDefinition>;

  /**
   * Emit executable `DROP TABLE` entries (`dropped_tables`) for tables that
   * exist in the database but not in the manifest. Default: false. Orphan
   * tables are always *reported* via `SchemaDiff.orphan_tables` regardless.
   */
  includeDroppedTables?: boolean;
  /**
   * Emit executable `drop_column` changes for columns that exist in the
   * database but not in the manifest. Default: false. Orphan columns are
   * always *reported* as `orphan_column` advisories regardless — a NOT NULL
   * orphan without a default is flagged as a warning because every ORM
   * insert (which never supplies the column) will fail on it (#2369).
   */
  includeDroppedColumns?: boolean;
  /**
   * Execute constraint relaxations instead of only reporting them:
   * `DROP DEFAULT` on live columns that are stricter than the manifest,
   * `DROP NOT NULL` on orphan NOT NULL columns, and (SQLite only) the
   * table-rebuild `DROP NOT NULL`. Default: false — those are reported as
   * advisories with the suggested SQL. On PostgreSQL, `DROP NOT NULL` on a
   * column the manifest declares nullable is always executable (it loses no
   * data and rejects no row) and is listed per column by the orchestrator.
   * Strengthening repairs (`SET NOT NULL`, `SET DEFAULT`) are always emitted
   * where the engine supports `ALTER COLUMN` (#2369).
   */
  relaxColumns?: boolean;
  /**
   * Drop indexes that exist in the database but are absent from the manifest
   * AND are not functionally equivalent to anything in the manifest. Default:
   * false. The differ always skips primary-key indexes (`*_pkey`) and the
   * implicit indexes that PostgreSQL creates from inline UNIQUE constraints
   * (`*_key`) — those are owned by table-level constraints, not by the
   * index list, and dropping them here would break the constraint.
   *
   * Independent of this flag, a redundant single-column index over the
   * table's primary key that the manifest no longer declares (the legacy
   * `<table>_id_idx`, #2359) is always dropped: the primary-key constraint
   * keeps serving every lookup, so the drop can only save write cost.
   */
  includeDroppedIndexes?: boolean;
  /** Ignore type mismatches (just log warnings) */
  ignoreTypeMismatches?: boolean;
  /**
   * `table.column` of each ordinary column the caller has looked at and wants
   * made calculated even though stored values differ from what the expression
   * gives (#5018). Each confirmed conversion replaces those values, runs
   * without the re-count guard, and is reported on the change's `recompute`.
   * Without it a conversion applies only while no stored value would change.
   */
  confirmRecompute?: readonly string[];
  /**
   * Explicit engine hint forwarded to `detectEngine` when picking the DDL
   * strategy used for *existing-table* SQL (ALTER/CREATE INDEX/etc.). Use
   * this when `db.url` is empty or ambiguous (e.g. JSON adapter, in-memory
   * wrappers where the URL lives on `db.config?.url`). Without it the
   * comparer falls back to URL-only detection, which can produce SQLite-
   * flavored SQL on a connection whose caller meant Postgres or DuckDB.
   */
  engineHint?: string;
  /**
   * Explicit confirmation that every historical writer of legacy PostgreSQL
   * Date columns used UTC wall times. Without this acknowledgement,
   * TIMESTAMP/TEXT/JSON to TIMESTAMPTZ drift is reported as manual rather
   * than reinterpreted automatically.
   */
  postgresTimestampMigration?: { legacyTimezone: 'UTC' };
  /**
   * Store empty or whitespace-only text as NULL when converging a legacy
   * `text` column to a typed PostgreSQL column (#3226): `timestamptz`,
   * `jsonb`, or an integer. Applies only when the manifest column and the
   * live column are both nullable, and (for the probed `timestamptz`/`jsonb`
   * conversions) only when empty text is the sole obstacle -- any other
   * value that does not cast still blocks. Off by default: the diff then
   * names the empty-text count in the blocking advisory instead.
   */
  emptyTextAsNull?: boolean;
  /**
   * Drop the LEGACY global natural-key unique index — `(slug, context)` /
   * `(slug, context, _meta_type)` — of a table whose default key is now
   * tenant-led (an undeclared `tenantId` field makes the table tenant-owned).
   *
   * Off by default: `db:migrate` builds the tenant-led unique under its own
   * name and KEEPS the legacy one, because code still running the previous
   * release upserts `ON CONFLICT (slug, context)` and PostgreSQL rejects that
   * (42P10) unless a unique index over exactly those columns exists. Run
   * `smrt db:migrate --drop-legacy-natural-key` once every instance runs the
   * release that upserts on the tenant-led key (expand, then contract). The
   * drop is planned only when the tenant-led unique is already live or is
   * created earlier in the same batch, so the table always keeps a unique
   * index.
   */
  dropLegacyNaturalKey?: boolean;
  /**
   * How many live-table introspections `compare()` runs concurrently while
   * prefetching every existing manifest table's schema. Defaults to
   * {@link POSTGRES_INTROSPECTION_CONCURRENCY} on PostgreSQL (each
   * `getTableSchema()` is several catalog round trips, so a wide schema over a
   * high-latency link is otherwise dominated by sequential RTTs) and to 1 —
   * the original sequential behavior — on every other engine.
   */
  introspectionConcurrency?: number;
  /**
   * Plan declared table retirements (#5005): a whole-schema run sets it. The
   * comparer resolves what is retired and what still declares each table
   * itself (the build's or the registry's declarations, every registered
   * model, the compared schemas, stored run-time models and smrt's own
   * tables), so a caller cannot hand it a list or leave a declarer out.
   * Without it nothing is retired: only a declared table is ever dropped.
   */
  retireDeclaredTables?: boolean;
  /**
   * @internal The retire step's own definition comparison (#5005) sets it,
   * nothing else: types are normalized with {@link retireTypeEquivalence}
   * as well, so a live SQLite column declared `INT4` matches a retired
   * definition's INTEGER. The ordinary migrate never sets it.
   */
  retireComparison?: boolean;
  /**
   * Retire these declared tables although the live table is not the one any
   * release their declaration lists describes (#5005): exact names, and how
   * they were confirmed (`--confirm-retire-table` or `confirmRetireTables`).
   * Lifts only the `table.retire-mismatch` stop; rows, dependents,
   * declarations, owners and the JSON adapter still stop.
   */
  confirmRetireTables?: RetireTableConfirmations;
}

/**
 * Name of the unique index that backs a `unique: true` column. Mirrors the
 * `<table>_<column>_key` name PostgreSQL gives the implicit index of an
 * inline column UNIQUE constraint, so the same column ends up with the same
 * index name on every engine and the orphan-index sweep treats it as
 * constraint-owned.
 */
export function uniqueColumnIndexName(
  tableName: string,
  columnName: string,
): string {
  return `${tableName}_${columnName}_key`;
}

/**
 * True when a change is report-only: it carries an advisory and no
 * executable statement. Such changes never reach the migration stream.
 */
export function isAdvisoryOnlyChange(change: SchemaChange): boolean {
  if (!change.advisory) return false;
  const statements = change.sqlStatements ?? (change.sql ? [change.sql] : []);
  return statements.length === 0;
}

/**
 * True for an info-level report-only change: listed in `SchemaDiff.changes`
 * for visibility but not counted by `has_changes` (a harmless orphan column,
 * a live default the manifest no longer declares).
 */
export function isInfoOnlyChange(change: SchemaChange): boolean {
  return isAdvisoryOnlyChange(change) && change.advisory?.severity === 'info';
}

/**
 * True when a change has no executable DDL: `type_mismatch`, an advisory-only
 * change, or a change whose only SQL is an advisory comment (e.g. a SQLite
 * `ALTER COLUMN` the engine cannot perform in place).
 */
export function isManualOrAdvisoryChange(change: SchemaChange): boolean {
  // The caller does not name an engine, and the table of change kinds differs
  // by engine for a few kinds (#4937): the change is manual only when no engine
  // would apply it.
  return (
    !(['postgres', 'sqlite', 'duckdb'] as const).some(
      (engine) => decideSchemaChange(change, engine).decision === 'apply',
    ) || !hasExecutableSchemaSql(change)
  );
}

/** @internal Resolve the same engine for diffing and migration DDL. */
export function resolveMigrationEngine(
  db: DatabaseInterface,
  engineHint?: string,
): DatabaseEngine {
  if (engineHint === 'json') return 'json';
  if (engineHint) return getDatabaseEngine(db, engineHint);
  if (isKnownNativeDuckDbHandle(db)) return 'duckdb';
  // Older JSON adapter wrappers expose only exportTable; native handles do
  // too, so check for native DuckDB before using the legacy capability.
  if (
    isJsonAdapterHandle(db) ||
    typeof (db as { exportTable?: unknown }).exportTable === 'function'
  ) {
    return 'json';
  }
  return getDatabaseEngine(db);
}

/**
 * Normalize a partial-index `WHERE` predicate so semantically-identical
 * clauses from different sources compare equal (issue #1692).
 *
 * The manifest stores predicates roughly as written (`_meta_type = 'Article'`),
 * SQLite/DuckDB echo the original CREATE INDEX text verbatim, and PostgreSQL
 * re-renders them with type casts and extra parentheses
 * (`((_meta_type)::text = 'Article'::text)`). Normalization:
 *
 * - strips a leading `WHERE` keyword,
 * - removes PostgreSQL `::type` casts (single-word type names — the only kind
 *   SMRT-generated partial predicates produce, e.g. `_meta_type::text`),
 * - removes parentheses (SMRT only emits simple `col = 'literal'` predicates,
 *   so grouping carries no meaning here),
 * - lowercases everything OUTSIDE single-quoted string literals (SQL keywords
 *   and identifiers are case-insensitive; literals such as STI discriminator
 *   class names are case-sensitive, so they are preserved verbatim),
 * - collapses whitespace and tightens spacing around comparison operators.
 *
 * Returns '' for an absent/empty predicate (i.e. a non-partial index).
 */
export function normalizeIndexPredicate(where?: string | null): string {
  if (!where) return '';
  const stripped = where.trim().replace(/^WHERE\s+/i, '');
  if (!stripped) return '';

  let out = '';
  let i = 0;
  while (i < stripped.length) {
    if (stripped[i] === "'") {
      // Consume a single-quoted string literal verbatim, honoring the SQL
      // `''` escape for an embedded quote.
      let literal = "'";
      i++;
      while (i < stripped.length) {
        if (stripped[i] === "'") {
          if (stripped[i + 1] === "'") {
            literal += "''";
            i += 2;
            continue;
          }
          literal += "'";
          i++;
          break;
        }
        literal += stripped[i];
        i++;
      }
      out += literal;
    } else {
      let run = '';
      while (i < stripped.length && stripped[i] !== "'") {
        run += stripped[i];
        i++;
      }
      out += normalizeNonLiteralPredicateRun(run);
    }
  }
  return out;
}

/**
 * Normalize the non-literal portion of a predicate (everything outside a
 * single-quoted string literal). Type casts and parentheses are dropped,
 * keywords/identifiers are lowercased, and whitespace is canonicalized.
 */
function normalizeNonLiteralPredicateRun(run: string): string {
  return run
    .replace(/::[A-Za-z_]\w*/g, '') // drop single-word PostgreSQL type casts
    .replace(/[()]/g, '') // drop parentheses
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s*([=<>!]+)\s*/g, '$1') // tighten comparison operators
    .trim();
}

/**
 * Extract the normalized partial-index predicate from a `CREATE INDEX`
 * statement — the `WHERE` tail that follows the column-list close paren.
 * Works for both SQLite/DuckDB `sqlite_master.sql` text and PostgreSQL
 * `pg_indexes.indexdef`. Returns '' for a non-partial index.
 */
export function extractIndexPredicate(createIndexSql: string): string {
  // PostgreSQL can render NULLS [NOT] DISTINCT between the column list and WHERE.
  // Anchor on the column-list close rather than a bare WHERE, which could be
  // an indexed column's name.
  const match = createIndexSql.match(
    /\)\s*(?:NULLS\s+(?:NOT\s+)?DISTINCT\s*)?WHERE\s+([\s\S]+?)\s*;?\s*$/i,
  );
  if (!match) return '';
  return normalizeIndexPredicate(match[1]);
}

/**
 * Canonical form of a column default for drift comparison (#2369).
 *
 * The manifest side is the DDL fragment `formatDefaultValue()` would emit
 * (`'anon'`, `0`, `TRUE`, `'{}'`, `current_timestamp`); the database side is
 * whatever the catalog reports, which each engine renders differently:
 * PostgreSQL appends casts (`'anon'::text`, `'{}'::jsonb`, `'-1'::integer`)
 * and upper-cases `CURRENT_TIMESTAMP`, DuckDB wraps booleans
 * (`CAST('t' AS BOOLEAN)`), SQLite echoes the literal verbatim. Both sides
 * are reduced by the *manifest column type* to a `{kind, key}` pair:
 *
 * - `none`   — no default (`undefined`, empty, or the `NULL` keyword)
 * - `now`    — the current-timestamp family (`current_timestamp`, `now()`,
 *              `transaction_timestamp()`, `datetime('now')`)
 * - `number` — numeric columns, compared by numeric value
 * - `bool`   — boolean columns (`true`/`false`/`t`/`f`/`1`/`0`)
 * - `text`   — string literal contents (JSON columns compare the parsed
 *              value when both sides parse)
 * - `func`   — other function calls / keywords, compared lowercase and
 *              whitespace-collapsed
 * - `raw`    — could not be classified; callers must skip the comparison
 *              rather than risk a false positive
 */
export function canonicalizeDefault(
  fragment: string | undefined,
  columnType: SQLDataType,
): {
  kind: 'none' | 'now' | 'number' | 'bool' | 'text' | 'func' | 'raw';
  key: string;
} {
  if (fragment === undefined) return { kind: 'none', key: '' };
  let s = fragment.trim();
  if (s === '') return { kind: 'none', key: '' };

  // Unwrap DuckDB `CAST(<inner> AS <type>)` and PostgreSQL trailing casts /
  // outer parentheses. Loop because forms can nest (`('x'::text)::text`).
  for (let guard = 0; guard < 8; guard++) {
    const before = s;
    const castMatch = s.match(/^CAST\s*\((.*)\s+AS\s+[A-Za-z_][\w\s()]*\)$/is);
    if (castMatch) s = castMatch[1].trim();
    if (s.startsWith('(') && s.endsWith(')')) s = s.slice(1, -1).trim();
    // Trailing PostgreSQL cast: `::type`, `::character varying`, `::type[]`,
    // `::timestamp with time zone`, `::numeric(10,2)`.
    s = s
      .replace(/::[A-Za-z_][\w ]*(\(\s*\d+(\s*,\s*\d+)?\s*\))?(\[\])?\s*$/i, '')
      .trim();
    if (s === before) break;
  }

  if (/^null$/i.test(s)) return { kind: 'none', key: '' };

  const lower = s.toLowerCase().replace(/\s+/g, ' ');
  if (
    lower === 'current_timestamp' ||
    lower === 'current_timestamp()' ||
    lower === 'now()' ||
    lower === 'transaction_timestamp()' ||
    lower === "datetime('now')" ||
    lower === 'localtimestamp'
  ) {
    return { kind: 'now', key: 'now' };
  }

  const upperType = String(columnType).toUpperCase();
  const isNumericType =
    upperType === 'INTEGER' || upperType === 'REAL' || upperType === 'DECIMAL';
  const isBooleanType = upperType === 'BOOLEAN';
  const isJsonType = upperType === 'JSON';

  // String literal (single-quoted, '' escape).
  const literalMatch = s.match(/^'((?:[^']|'')*)'$/s);
  const literal =
    literalMatch !== null ? literalMatch[1].replace(/''/g, "'") : null;

  if (isBooleanType) {
    const token = (literal ?? s).trim().toLowerCase();
    if (['true', 't', '1', 'yes', 'on'].includes(token))
      return { kind: 'bool', key: 'true' };
    if (['false', 'f', '0', 'no', 'off'].includes(token))
      return { kind: 'bool', key: 'false' };
    return { kind: 'raw', key: lower };
  }

  if (isNumericType) {
    const token = (literal ?? s).trim();
    if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(token)) {
      return { kind: 'number', key: String(Number(token)) };
    }
    if (literal !== null) {
      return { kind: 'text', key: literal };
    }
    // Not a numeric literal — fall through to function/keyword detection
    // (e.g. `nextval('seq'::regclass)`).
  }

  if (literal !== null) {
    if (isJsonType) {
      try {
        return { kind: 'text', key: JSON.stringify(JSON.parse(literal)) };
      } catch {
        // Not JSON — compare as plain text below.
      }
    }
    return { kind: 'text', key: literal };
  }

  // Bare numeric literal on a non-numeric column (e.g. SQLite `DEFAULT 0` on
  // a TEXT column) — compare textually.
  if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) {
    return { kind: 'text', key: String(Number(s)) };
  }

  // Function call / keyword.
  if (/^[A-Za-z_][\w.]*\s*\(.*\)$/s.test(s) || /^[A-Za-z_]\w*$/.test(s)) {
    return { kind: 'func', key: lower };
  }

  return { kind: 'raw', key: lower };
}

/**
 * SchemaComparer class for comparing manifest schemas to database
 */
export class SchemaComparer {
  private db: DatabaseInterface;
  private options: DiffOptions;
  private engine: DatabaseEngine;
  private ddlStrategy: ReturnType<typeof getDDLStrategy>;
  private delegate?: SchemaComparerImpl;
  private delegatePromise?: Promise<SchemaComparerImpl>;

  constructor(db: DatabaseInterface, options: DiffOptions = {}) {
    this.db = db;
    this.options = {
      includeDroppedTables: false,
      includeDroppedColumns: false,
      includeDroppedIndexes: false,
      ignoreTypeMismatches: false,
      ...options,
    };
    this.engine = resolveMigrationEngine(this.db, this.options.engineHint);
    this.ddlStrategy = getDDLStrategy(this.engine);
  }

  private async ensureDelegate(): Promise<SchemaComparerImpl> {
    if (this.delegate) return this.delegate;
    if (!this.delegatePromise) {
      this.delegatePromise = import('./differ-impl.js').then(
        ({ SchemaComparerImpl: Impl }) => {
          this.delegate = new Impl(this, this.db, this.options);
          return this.delegate;
        },
      );
    }
    return this.delegatePromise;
  }

  /**
   * Compare manifest schemas to database and return differences
   */
  async compare(
    manifestSchemas: Record<string, SchemaDefinition>,
  ): Promise<SchemaDiff> {
    const delegate = await this.ensureDelegate();
    return delegate.compare(manifestSchemas);
  }

  /** Compare a single table's schema to manifest. */
  async compareTable(
    tableName: string,
    manifest: SchemaDefinition,
    manifestSchemas: Record<string, SchemaDefinition> = {},
  ): Promise<SchemaChange[]> {
    const delegate = await this.ensureDelegate();
    return delegate.compareTable(tableName, manifest, manifestSchemas);
  }

  private async compareTableChecks(
    tableName: string,
    manifest: SchemaDefinition,
    dbSchema?: SqlTableSchemaInfo,
    columnChanges: readonly SchemaChange[] = [],
  ): Promise<SchemaChange[]> {
    const delegate = await this.ensureDelegate();
    return delegate.compareTableChecks(
      tableName,
      manifest,
      dbSchema,
      columnChanges,
    );
  }

  getLiveSchemaSnapshot(): ReadonlyMap<
    string,
    SqlTableSchemaInfo | null | undefined
  > {
    return this.delegate ? this.delegate.getLiveSchemaSnapshot() : new Map();
  }

  private quoteIdentifier(name: string): string {
    return `"${name.replace(/"/g, '""')}"`;
  }

  private quoteLiteral(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
  }

  private supportsAlterColumn(): boolean {
    return this.engine !== 'sqlite';
  }

  private normalizeType(type: string): string {
    const upper = type
      .toUpperCase()
      .trim()
      .replace(/\(\s*\d+\s*\)/g, '');

    if (
      this.options.retireComparison &&
      this.engine === 'sqlite' &&
      /^(MEDIUMINT|INT2|INT4|INT8)$/.test(upper)
    ) {
      return 'INTEGER';
    }
    if (/^(INTEGER|INT|BIGINT|SMALLINT|TINYINT)$/i.test(upper)) {
      return 'INTEGER';
    }
    if (/^(TEXT|CLOB|STRING|VARCHAR|CHAR)/i.test(upper)) {
      return 'TEXT';
    }
    if (/^UUID$/i.test(upper)) {
      return 'UUID';
    }
    if (/^(REAL|FLOAT|DOUBLE|DECIMAL|NUMERIC|NUMBER)/i.test(upper)) {
      return 'REAL';
    }
    if (/^(BOOLEAN|BOOL)/i.test(upper)) {
      return 'BOOLEAN';
    }
    if (/^(TIMESTAMPTZ|TIMESTAMP\s+WITH\s+TIME\s+ZONE)$/i.test(upper)) {
      return 'TIMESTAMPTZ';
    }
    if (
      /^(DATETIME|TIMESTAMP(?:\s+WITHOUT\s+TIME\s+ZONE)?|DATE|TIME)$/i.test(
        upper,
      )
    ) {
      return 'TIMESTAMP';
    }
    if (/^(BLOB|BINARY|BYTEA)/i.test(upper)) {
      return 'BLOB';
    }
    if (/^(JSON|JSONB)/i.test(upper)) {
      return 'JSON';
    }
    return upper;
  }

  private generateTypeUpgradeSQL(
    tableName: string,
    colName: string,
    colDef: ColumnDefinition,
    dbType: string,
    options: { emptyTextAsNull?: boolean } = {},
  ): GeneratedTypeUpgradeSQL {
    const quotedTable = this.quoteIdentifier(tableName);
    const quotedCol = this.quoteIdentifier(colName);
    const manifestType = colDef.type;
    const validatedType: SQLDataType = isValidSQLDataType(manifestType)
      ? manifestType
      : 'TEXT';
    const targetType = this.ddlStrategy.mapType(validatedType);

    switch (this.engine) {
      case 'sqlite':
        if (
          this.normalizeType(manifestType) === 'JSON' &&
          this.normalizeType(dbType) === 'TEXT'
        ) {
          return {
            sql: `-- SQLite: ${quotedCol} already stores JSON as TEXT (no change needed)`,
          };
        }
        return {
          sql: `-- SQLite: Type upgrade for ${quotedCol} requires table recreation`,
        };

      case 'postgres': {
        const manifestNormalized = this.normalizeType(manifestType);
        const dbNormalized = this.normalizeType(dbType);
        const emptyPred = `(${quotedCol}::text ~ '^\\s*$')`;
        const emptyAsNull = `CASE WHEN ${emptyPred} THEN NULL ELSE ${quotedCol}::text END`;
        const preflightSQL =
          manifestNormalized === 'INTEGER' &&
          (dbNormalized === 'TEXT' || dbNormalized === 'REAL')
            ? `DO $$ BEGIN IF EXISTS (SELECT 1 FROM ${quotedTable} WHERE ${
                dbNormalized === 'REAL'
                  ? `${quotedCol} IS NOT NULL AND ${quotedCol} <> trunc(${quotedCol})`
                  : options.emptyTextAsNull && dbNormalized === 'TEXT'
                    ? `${quotedCol} IS NOT NULL AND NOT ${emptyPred} AND trim(${quotedCol}::text) !~ '^[+-]?[0-9]+$'`
                    : `${quotedCol} IS NOT NULL AND trim(${quotedCol}::text) !~ '^[+-]?[0-9]+$'`
              }) THEN RAISE EXCEPTION ${this.quoteLiteral(`Cannot convert ${tableName}.${colName} to INTEGER: found non-integer values`)} USING ERRCODE = 'P0' || 'S01'; END IF; END $$`
            : manifestNormalized === 'TIMESTAMP' &&
                ['TIMESTAMP', 'TEXT', 'JSON'].includes(dbNormalized) &&
                this.normalizeType(targetType) === 'TIMESTAMPTZ'
              ? `DO $$ BEGIN IF upper(current_setting('TimeZone')) NOT IN ('UTC', 'ETC/UTC', 'GMT') THEN RAISE EXCEPTION ${this.quoteLiteral(`Cannot convert ${tableName}.${colName} to TIMESTAMPTZ outside a UTC PostgreSQL session; confirm historical writers used UTC and SET TIME ZONE UTC`)} USING ERRCODE = 'P0' || 'S01'; END IF; END $$`
              : null;
        const clauses: string[] = [];

        if (colDef.defaultValue !== undefined) {
          clauses.push(`ALTER COLUMN ${quotedCol} DROP DEFAULT`);
        }

        let typeClause = `ALTER COLUMN ${quotedCol} TYPE ${targetType}`;
        if (manifestNormalized === 'JSON' && dbNormalized === 'TEXT') {
          typeClause += ` USING to_jsonb(${quotedCol})`;
        } else if (manifestNormalized === 'TEXT' && dbNormalized === 'JSON') {
          typeClause += ` USING ${quotedCol}::text`;
        } else if (manifestNormalized === 'TEXT' && dbNormalized === 'UUID') {
          typeClause += ` USING ${quotedCol}::text`;
        } else if (
          manifestNormalized === 'INTEGER' &&
          dbNormalized === 'TEXT'
        ) {
          typeClause += options.emptyTextAsNull
            ? ` USING trim((${emptyAsNull}))::bigint`
            : ` USING trim(${quotedCol}::text)::bigint`;
        } else if (
          manifestNormalized === 'INTEGER' &&
          dbNormalized === 'REAL'
        ) {
          typeClause += ` USING ${quotedCol}::bigint`;
        } else if (
          manifestNormalized === 'TIMESTAMP' &&
          (dbNormalized === 'TEXT' || dbNormalized === 'JSON')
        ) {
          typeClause += ` USING NULLIF(NULLIF(trim(both '"' from ${quotedCol}::text), ''), 'null')::timestamptz`;
        } else if (
          manifestNormalized === 'TIMESTAMP' &&
          dbNormalized === 'TIMESTAMP' &&
          this.normalizeType(targetType) === 'TIMESTAMPTZ'
        ) {
          typeClause += ` USING ${quotedCol} AT TIME ZONE 'UTC'`;
        }

        clauses.push(typeClause);

        if (colDef.defaultValue !== undefined) {
          const formattedDefault = this.ddlStrategy.formatDefaultValue(
            colDef.defaultValue,
            validatedType,
          );
          const defaultSql =
            manifestNormalized === 'JSON'
              ? `${formattedDefault}::${targetType.toLowerCase()}`
              : formattedDefault;
          clauses.push(`ALTER COLUMN ${quotedCol} SET DEFAULT ${defaultSql}`);
        }

        const alterSql = `ALTER TABLE ${quotedTable} ${clauses.join(', ')}`;

        return preflightSQL
          ? { sql: alterSql, statements: [preflightSQL, alterSql] }
          : { sql: alterSql };
      }

      case 'duckdb':
        return {
          sql: `ALTER TABLE ${quotedTable} ALTER COLUMN ${quotedCol} TYPE ${targetType}`,
        };

      default: {
        const safeDbType = dbType.replace(/[^\w]/g, '_');
        const safeManifestType = manifestType.replace(/[^\w]/g, '_');
        return {
          sql: `-- Type upgrade for ${quotedCol}: ${safeDbType} → ${safeManifestType}`,
        };
      }
    }
  }

  /**
   * #3008: the manual change reported instead of an `add_column` when a
   * required column without a default or backfill cannot be added to a
   * populated table (or when a SQLite backfill rebuild is refused). The
   * column is NOT added; `compareTable` also withholds the indexes and
   * foreign keys that would target it.
   */
  requiredColumnNotAddedChange(
    tableName: string,
    colName: string,
    colDef: ColumnDefinition,
    reason?: string,
    kindHint?: SchemaChange['kindHint'],
  ): SchemaChange {
    const quotedTable = this.quoteIdentifier(tableName);
    const quotedCol = this.quoteIdentifier(colName);
    const why =
      reason ??
      `it is required, has no default, and ${tableName} already holds rows`;
    const fix = reason
      ? 'Fix that, then rerun db:migrate.'
      : 'Declare a per-row backfill on the field, e.g. @field({ required: true, backfill: "\'row:\' || id" }), or a default, then rerun db:migrate.';
    return {
      type: 'alter_column',
      ...(kindHint ? { kindHint } : {}),
      table: tableName,
      name: colName,
      column: colDef,
      alteration: 'set_not_null',
      mismatch: { expected: 'NOT NULL', actual: REQUIRED_COLUMN_NOT_ADDED },
      sql: `-- ${tableName}.${colName} was not added: ${why}. ${fix}`,
      advisory: {
        severity: 'warning',
        message: `${tableName}.${colName} was not added: ${why}. ${fix}`,
        suggestedSql: [
          `ALTER TABLE ${quotedTable} ADD COLUMN ${quotedCol} ${this.ddlStrategy.mapType(isValidSQLDataType(colDef.type) ? colDef.type : 'TEXT')}`,
          `UPDATE ${quotedTable} SET ${quotedCol} = <per-row value> WHERE ${quotedCol} IS NULL`,
          this.supportsAlterColumn()
            ? `ALTER TABLE ${quotedTable} ALTER COLUMN ${quotedCol} SET NOT NULL`
            : '-- SQLite: enforcing NOT NULL afterwards requires a table rebuild (#2370)',
        ],
      },
    };
  }
}

/**
 * Generate a SchemaDiff from manifest and database
 */
export async function generateSchemaDiff(
  db: DatabaseInterface,
  manifestSchemas: Record<string, SchemaDefinition>,
  options: DiffOptions = {},
): Promise<SchemaDiff> {
  const comparer = new SchemaComparer(db, options);
  return comparer.compare(manifestSchemas);
}

/**
 * Check if a diff has any actionable changes — a table to create or drop, or
 * a change with executable DDL. Incompatible type mismatches, report-only
 * advisories (orphan columns/indexes, relaxations the caller has not opted
 * into) and comment-only changes (SQLite in-place limitations, live data
 * blocking a repair) are not actionable; they surface through
 * `unactionableChanges` / the CLI's manual bucket instead.
 */
export function hasActionableChanges(diff: SchemaDiff): boolean {
  if (diff.added_tables.length > 0) return true;
  if (diff.dropped_tables.length > 0) return true;
  return diff.changes.some((c) => !isManualOrAdvisoryChange(c));
}

/**
 * Get SQL statements from a diff for execution. Advisory-only changes carry
 * no statements and are skipped; comment-only statements (SQLite in-place
 * limitations) pass through unchanged so callers can filter them the way
 * they already do for `type_upgrade`.
 */
export function getSQLFromDiff(diff: SchemaDiff): string[] {
  // Add table creation (requires full DDL generation - not included here)
  // This is typically handled by ensureSchema()
  return getSQLFromChanges(diff.changes);
}

/**
 * Executable SQL for an explicit subset of changes, in the order given.
 * Callers that have to interleave diff changes with statements produced
 * elsewhere — the orchestrator, which emits `CREATE TABLE` and deferred
 * foreign keys of its own — partition `diff.changes` by
 * {@link SchemaChange.phase} and render each part through this helper.
 */
export function getSQLFromChanges(changes: readonly SchemaChange[]): string[] {
  const statements: string[] = [];
  for (const change of changes) {
    if (change.type !== 'type_mismatch' && !isAdvisoryOnlyChange(change)) {
      statements.push(
        ...(change.sqlStatements ?? (change.sql ? [change.sql] : [])),
      );
    }
  }
  return statements;
}
