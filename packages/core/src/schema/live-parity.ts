/**
 * Live-schema parity check (#2368)
 *
 * Public types, error class, and pure SQL string helpers stay synchronous;
 * live database introspection loads on demand (#5216).
 */

import type { DatabaseInterface } from '@happyvertical/sql';
import type { DatabaseEngine } from './ddl/types.js';
import type { SchemaDefinition } from './types.js';

/** How badly a finding breaks the deployment. */
export type LiveParitySeverity = 'error' | 'warning' | 'info';

/** The class of drift a finding describes. */
export type LiveParityFindingKind =
  | 'missing_table'
  | 'extra_table'
  | 'missing_column'
  | 'extra_column'
  | 'generated_expression_drift'
  | 'column_type_drift'
  | 'column_nullability_drift'
  | 'missing_index'
  | 'extra_index'
  | 'unindexed_reference'
  | 'conflict_target_unindexed'
  | 'conflict_target_not_unique'
  | 'unique_constraint_missing'
  | 'invalid_index'
  /** Pre-#2373 PostgreSQL/DuckDB int4 column needing opt-in widening. */
  | 'legacy_integer_width'
  /**
   * A declared column exists live and holds no data while an undeclared
   * column of a compatible type does (#2752) — the shape a framework field
   * rename leaves behind when `db:migrate` adds the new column additively
   * and never moves the old data into it.
   */
  | 'rename_data_pending';

/** One difference between the live database and the expected shape. */
export interface LiveParityFinding {
  kind: LiveParityFindingKind;
  severity: LiveParitySeverity;
  /** Table the finding is about. */
  table: string;
  /** Column or index the finding is about, when it is narrower than a table. */
  target?: string;
  /** Whether the table is an application table or a `_smrt_*` system table. */
  origin: ExpectedTableOrigin;
  message: string;
  recommendation: string;
  details?: Record<string, unknown>;
}

/** Aggregate result of one parity run. */
export interface LiveSchemaParityReport {
  engine: DatabaseEngine;
  /** Expected tables that exist in the live database and were compared. */
  tablesChecked: number;
  /** Expected tables that are absent from the live database. */
  tablesMissing: number;
  /** Whether `_smrt_*` system tables participated. */
  systemTablesIncluded: boolean;
  /**
   * `full` when index metadata (uniqueness, partial predicates, PostgreSQL
   * validity) could be read for this engine; `unavailable` when it could not,
   * in which case every index-class check is skipped rather than guessed.
   */
  indexIntrospection: 'full' | 'unavailable';
  findings: LiveParityFinding[];
  counts: Record<LiveParitySeverity, number>;
  /** True when no `error`-severity finding was produced. */
  ok: boolean;
}

/** A declared upsert conflict target for one table. */
export interface ConflictTargetInput {
  columns: string[];
  /** Where the target came from, e.g. a class name — used in messages. */
  source?: string;
}

export interface LiveSchemaParityOptions {
  db: DatabaseInterface;
  /** Expected application table shapes, keyed by table name. */
  schemas?: Record<string, SchemaDefinition>;
  /** Previously recorded deployment shapes; suppress SQLite's missing-column fallback when the prior table is known to be ordinary. */
  previousSchemas?: Record<string, SchemaDefinition>;
  /** Declared upsert conflict targets, keyed by table name. */
  conflictTargets?: Record<string, ConflictTargetInput[]>;
  /** Include `_smrt_*` system tables (default true). */
  includeSystemTables?: boolean;
  /** Explicit engine hint for adapters whose URL is empty or ambiguous. */
  engineHint?: string;
  /** Report live tables no expected shape covers (default true). */
  reportExtraTables?: boolean;
}

/** Whether an expected table is an application table or a system table. */
export type ExpectedTableOrigin = 'application' | 'system';

/**
 * Thrown when the live database cannot be introspected. Callers fail closed:
 * an unreadable database is never reported as "in sync".
 */
export class LiveSchemaParityError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'LiveSchemaParityError';
  }
}

/**
 * Compare a live database against the expected shape and return every
 * difference found.
 *
 * @throws {LiveSchemaParityError} when the database cannot be reached or the
 *   adapter cannot describe a table. Connection problems must fail closed.
 */
export async function checkLiveSchemaParity(
  options: LiveSchemaParityOptions,
): Promise<LiveSchemaParityReport> {
  const { checkLiveSchemaParity: run } = await import('./live-parity-impl.js');
  return run(options);
}

/** Fold engine-specific type spellings into comparable buckets. */
export function normalizeSqlType(type: string): string {
  const upper = String(type ?? '')
    .toUpperCase()
    .trim()
    .replace(/\(\s*[^)]*\s*\)/g, '')
    .replace(/\[\]$/, '')
    .trim();

  if (
    /^(INTEGER|INT|INT2|INT4|INT8|BIGINT|SMALLINT|TINYINT|SERIAL|BIGSERIAL)$/.test(
      upper,
    )
  )
    return 'INTEGER';
  if (
    /^(TEXT|CLOB|STRING|VARCHAR|CHAR|CHARACTER|CHARACTER VARYING|NAME)$/.test(
      upper,
    )
  )
    return 'TEXT';
  if (upper === 'UUID') return 'UUID';
  if (
    /^(REAL|FLOAT|FLOAT4|FLOAT8|DOUBLE|DOUBLE PRECISION|DECIMAL|NUMERIC|NUMBER)$/.test(
      upper,
    )
  )
    return 'REAL';
  if (/^(BOOLEAN|BOOL)$/.test(upper)) return 'BOOLEAN';
  if (/^(TIMESTAMPTZ|TIMESTAMP WITH TIME ZONE)$/.test(upper))
    return 'TIMESTAMPTZ';
  if (
    /^(DATETIME|TIMESTAMP|TIMESTAMP WITHOUT TIME ZONE|DATE|TIME)$/.test(upper)
  )
    return 'TIMESTAMP';
  if (/^(BLOB|BINARY|BYTEA)$/.test(upper)) return 'BLOB';
  if (/^(JSON|JSONB)$/.test(upper)) return 'JSON';

  return upper;
}

/**
 * Extract the indexed column list from a `CREATE INDEX` definition.
 *
 * Expression components (`lower(name)`, `(meta ->> 'x')`) are kept verbatim so
 * they never collide with a plain column of the same name; ordering is
 * preserved because leading-column coverage is what the policy checks.
 */
export function parseIndexDefColumns(indexDef: string): string[] {
  const open = indexDef.indexOf('(');
  if (open === -1) return [];

  let depth = 0;
  let end = -1;
  for (let i = open; i < indexDef.length; i++) {
    if (indexDef[i] === '(') depth++;
    else if (indexDef[i] === ')') {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end === -1) return [];

  const body = indexDef.slice(open + 1, end);
  const parts: string[] = [];
  let current = '';
  depth = 0;
  for (const char of body) {
    if (char === '(') depth++;
    if (char === ')') depth--;
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  parts.push(current);

  return parts
    .map((part) =>
      part
        .trim()
        // Drop operator classes and per-column modifiers PostgreSQL renders.
        .replace(/\s+(ASC|DESC|NULLS\s+(FIRST|LAST)|[a-z_]+_ops)\b/gi, '')
        .trim()
        .replace(/^"(.*)"$/, '$1'),
    )
    .filter((part) => part.length > 0);
}
