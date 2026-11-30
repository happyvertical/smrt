/**
 * Per-foreign-key orphan count report (#2753)
 *
 * Thin public shell: types stay synchronous while the introspection/probe
 * implementation loads on demand (#5216).
 */

import type { DatabaseInterface } from '@happyvertical/sql';
import type { DatabaseEngine } from './ddl/types.js';
import type { SchemaDefinition } from './types.js';

export interface ForeignKeyOrphanCount {
  childTable: string;
  childColumn: string;
  parentTable: string;
  parentColumn: string;
  /** Number of live child rows whose reference does not resolve. */
  orphanCount: number;
  /** Whether the child column allows NULL (a null-out repair is possible). */
  nullable: boolean;
}

/** A manifest foreign key the report could not probe, and why. */
export interface ForeignKeyOrphanSkipped {
  childTable: string;
  childColumn: string;
  parentTable: string;
  parentColumn: string;
  reason: string;
  /**
   * `missing_table` is benign and expected (a manifest table not yet
   * migrated, or filtered out of this database). `probe_failed` means the
   * `COUNT(*)` query itself errored — a real signal (permissions, a
   * malformed live column, a genuine SQL failure) that a caller should
   * surface distinctly rather than silently treat as "no orphans found".
   */
  kind: 'missing_table' | 'probe_failed';
}

/** Aggregate result of one orphan-count run. */
export interface ForeignKeyOrphanCountReport {
  engine: DatabaseEngine;
  /**
   * Every probed foreign key with a live orphan count, sorted by
   * `orphanCount` descending so the largest problems surface first.
   * Includes relationships with zero orphans.
   */
  counts: ForeignKeyOrphanCount[];
  /** Foreign keys skipped because a table did not exist live, or the probe failed. */
  skipped: ForeignKeyOrphanSkipped[];
}

/** Live table schema as returned by `db.getTableSchema()`. */
type LiveTableSchema = Awaited<
  ReturnType<NonNullable<DatabaseInterface['getTableSchema']>>
>;

export interface CollectForeignKeyOrphanCountsOptions {
  /** Explicit engine hint for adapters whose URL is empty or ambiguous. */
  engineHint?: string;
  /**
   * Live table schemas already read in this command over the same
   * connection (e.g. `SchemaComparer.getLiveSchemaSnapshot()` after
   * `compare()`), used instead of re-introspecting those tables. Tables
   * absent from the map are introspected as before.
   */
  liveSchemas?: ReadonlyMap<string, LiveTableSchema | undefined>;
  /**
   * Maximum concurrent live-table introspections. Default:
   * {@link POSTGRES_INTROSPECTION_CONCURRENCY} on PostgreSQL, 1 elsewhere.
   */
  introspectionConcurrency?: number;
  /**
   * Maximum concurrent orphan `COUNT(*)` probes. These scan table data, so
   * the default is lower: {@link POSTGRES_PROBE_CONCURRENCY} on PostgreSQL,
   * 1 elsewhere.
   */
  probeConcurrency?: number;
}

/**
 * Probe every manifest-declared foreign key for live orphan rows and report
 * a count per relationship. Read-only: never repairs, never fails the whole
 * report for one bad relationship.
 *
 * @param db Live database connection.
 * @param schemas Manifest schemas, keyed by table name — typically
 *   `ObjectRegistry.getAllSchemasAsDefinitions()`.
 */
export async function collectForeignKeyOrphanCounts(
  db: DatabaseInterface,
  schemas: Record<string, SchemaDefinition>,
  options: CollectForeignKeyOrphanCountsOptions = {},
): Promise<ForeignKeyOrphanCountReport> {
  const { collectForeignKeyOrphanCounts: run } = await import(
    './foreign-key-orphan-report-impl.js'
  );
  return run(db, schemas, options);
}
