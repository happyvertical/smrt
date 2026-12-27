import type { DatabaseInterface } from '@happyvertical/sql';
import corePackage from '../../package.json' with { type: 'json' };
import { withEmbeddedWriteQueue } from '../embedded-write-queue.js';
import { ObjectRegistry } from '../registry.js';
import type { DatabaseEngine } from '../schema/ddl/types.js';
import { postgresAppTableExists } from '../schema/inspection.js';
import type {
  RetireConfirmationSource,
  SchemaChange,
  SchemaDefinition,
} from '../schema/types.js';
import {
  ensureSystemTables,
  runSerializedAgainstSystemTableBootstrap,
} from '../system/bootstrap.js';
import { getDatabaseEngine, tableExists } from '../system/compatibility.js';
import {
  type BuildSchema,
  resolveBuildSchema,
  resolveRetiredTables,
} from './build-schema.js';
import {
  isDatabaseError,
  MigrationStatementFailure,
} from './migration-failure.js';
import type { PackagesSeenInput } from './migration-run-decision.js';
import { compareReleases } from './oldest-supported.js';
import { computeSchemaFingerprint } from './schema-fingerprint.js';

export interface MigrateRecordInput {
  release: string;
  packages: string[];
  fingerprint: string;
  /**
   * How this run compares with the build (absent when no build was found).
   * Never written to the record; read by the package check and its notices.
   */
  build?: {
    source: string;
    /** The build's stamp, when it has one. */
    fingerprint?: string;
    /** Another project manifest describes a different schema: which was used. */
    notice?: string;
    /** Build tables this run has not planned, grouped by package. */
    unloaded: UnloadedBuildPackage[];
  };
}

/**
 * A retirement the operator confirmed over a definition mismatch (#5005), as
 * the migrate run that dropped the table records it.
 */
export interface ConfirmedRetirement {
  table: string;
  /** The declaring package(s). */
  packageName: string;
  lastOwner: string;
  since: string;
  /** `flag`: `--confirm-retire-table`; `code`: `confirmRetireTables`. */
  by: RetireConfirmationSource;
  /** The differences confirmed, one per release tried. */
  differences: string[];
}

/** The confirmed retirements among a run's planned drops. */
export function confirmedRetirementsOf(
  changes: readonly SchemaChange[],
): ConfirmedRetirement[] {
  return changes.flatMap((change) => {
    const retirement = change.retirement;
    if (
      change.type !== 'retire_table' ||
      change.kindHint !== 'table.retire' ||
      !retirement?.confirmed
    )
      return [];
    return [
      {
        table: change.table,
        packageName: retirement.packageName,
        lastOwner: retirement.lastOwner,
        since: retirement.since,
        by: retirement.confirmed.by,
        differences: [...retirement.confirmed.differences],
      },
    ];
  });
}

export interface UnloadedBuildPackage {
  packageName: string;
  tables: string[];
}

/**
 * An ordinary column a migrate made calculated on request
 * (`--confirm-recompute`, #5018), recorded with the run that did it.
 * `rows` is how many stored values differed from the expression when the run
 * was planned (null when they could not be compared).
 */
export interface ConfirmedRecompute {
  table: string;
  column: string;
  rows: number | null;
}

/** The confirmed recomputes in a plan's changes, one per column. */
export function collectConfirmedRecomputes(
  changes: readonly Pick<SchemaChange, 'table' | 'name' | 'recompute'>[],
): ConfirmedRecompute[] {
  return changes.flatMap((change) =>
    change.recompute?.confirmed && change.name
      ? [
          {
            table: change.table,
            column: change.name,
            rows: change.recompute.count,
          },
        ]
      : [],
  );
}

export interface MigrateRecord {
  release: string;
  packages: string[];
  fingerprint: string;
  createdAt: string;
}

export type LastMigrateRecord =
  | { state: 'none' }
  | { state: 'recorded'; record: MigrateRecord };

export interface MigrateRecordOptions {
  engineHint?: DatabaseEngine;
}

/** A migrate record that carries confirmed retirements (#5005). */
export interface ConfirmedRetirementRecord {
  createdAt: string;
  release: string;
  retirements: ConfirmedRetirement[];
}

function packageOf(name: string): string {
  const separator = name.lastIndexOf(':');
  return separator > 0 ? name.slice(0, separator) : '<unqualified>';
}

/**
 * What a successful migrate records, the same for every writer (the CLI and
 * `migrateSmrtSchemas`) and every install, given the same build:
 * - `fingerprint`: the planned schema restricted to the build's tables, which
 *   equals the build's stamp when the declarations agree (#4929);
 * - `packages`: the packages that contribute tables to the build (#4928).
 * With no build (see `resolveBuildSchema`), the whole planned schema and the
 * package of every registered class, as before.
 */
export function collectMigrateRecordInput(
  build: BuildSchema | undefined = resolveBuildSchema(),
): MigrateRecordInput {
  const schemas = ObjectRegistry.getAllSchemasAsDefinitions();
  if (!build) {
    // No build known (unchanged from #4926): every registered class counts.
    const packages = new Set<string>();
    for (const [key, registered] of ObjectRegistry.getAllClasses())
      packages.add(packageOf(registered.qualifiedName ?? key));
    return {
      release: corePackage.version,
      packages: [...packages].sort(),
      // The retired list the plan uses, so the stamp covers what it drops.
      fingerprint: computeSchemaFingerprint(schemas, {
        retired: resolveRetiredTables(build),
      }),
    };
  }
  const unloaded = new Map<string, string[]>();
  const planned: SchemaDefinition[] = [];
  for (const [table, owners] of Object.entries(build.tables)) {
    const schema = schemas[table];
    if (schema) {
      planned.push(schema);
      continue;
    }
    for (const owner of owners) {
      unloaded.set(owner, [...(unloaded.get(owner) ?? []), table]);
    }
  }
  return {
    release: corePackage.version,
    packages: [...build.packages],
    // The retired list the plan uses (the build's own), which the build's
    // stamp covers (#5005).
    fingerprint: computeSchemaFingerprint(planned, {
      retired: resolveRetiredTables(build),
    }),
    build: {
      source: build.source,
      ...(build.fingerprint ? { fingerprint: build.fingerprint } : {}),
      ...(build.notice ? { notice: build.notice } : {}),
      unloaded: [...unloaded]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([packageName, tables]) => ({ packageName, tables })),
    },
  };
}

/**
 * The package-check input every writer passes to `decideMigrationRun`: the
 * last record's packages against this run's (both from the build), plus how
 * this run's plan covers the build.
 */
export function packagesSeenInput(
  current: MigrateRecordInput,
  last: LastMigrateRecord,
  confirmedRemoved: readonly string[] = [],
): PackagesSeenInput {
  return {
    recorded: last.state === 'recorded' ? last.record.packages : null,
    current: current.packages,
    confirmedRemoved,
    ...(current.build
      ? {
          build: {
            ...(current.build.fingerprint
              ? { fingerprint: current.build.fingerprint }
              : {}),
            ...(current.build.notice ? { notice: current.build.notice } : {}),
            planned: current.fingerprint,
            unloaded: current.build.unloaded,
          },
        }
      : {}),
  };
}

/**
 * Why a read of the migrate-run ledger failed: it runs before any schema
 * change of the run that reads it.
 */
const LEDGER_READ_FAILED =
  'the last migrate run could not be read or decoded; no schema change was applied';

/**
 * SELECT-only: an older or empty database is explicitly a first run.
 *
 * A failed read, and a stored row that does not decode, throw a closed
 * {@link MigrationStatementFailure} (phase `ledger-read`): neither the
 * database's text nor an excerpt of the stored value reaches the caller.
 */
export async function readLastMigrateRecord(
  db: DatabaseInterface,
  options: MigrateRecordOptions = {},
): Promise<LastMigrateRecord> {
  try {
    return await readLastMigrateRow(db, options);
  } catch (error) {
    throw new MigrationStatementFailure(error, {
      phase: 'ledger-read',
      explanation: LEDGER_READ_FAILED,
    });
  }
}

async function readLastMigrateRow(
  db: DatabaseInterface,
  options: MigrateRecordOptions,
): Promise<LastMigrateRecord> {
  // A catalog failure in an aborted PostgreSQL transaction must reach the
  // redacted ledger-read error, where its original SQLSTATE is preserved.
  const ledger = '_smrt_migrate_runs';
  const exists =
    getDatabaseEngine(db, options.engineHint) === 'postgres'
      ? await postgresAppTableExists(db, ledger)
      : await tableExists(db, ledger, options.engineHint);
  if (!exists) {
    return { state: 'none' };
  }
  const result = await db.query(
    'SELECT release, packages, fingerprint, created_at FROM _smrt_migrate_runs ORDER BY created_at DESC, id DESC LIMIT 1',
  );
  const rows = Array.isArray(result) ? result : result.rows;
  const row = rows[0];
  if (!row) return { state: 'none' };
  return {
    state: 'recorded',
    record: {
      release: String(row.release),
      packages: JSON.parse(String(row.packages)) as string[],
      fingerprint: String(row.fingerprint),
      createdAt:
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : String(row.created_at),
    },
  };
}

/** A stamp in `_smrt_migrations.version`: `major.minor.patch`, optionally `+deferred-compat`. */
const SYSTEM_SCHEMA_STAMP = /^(\d+\.\d+\.\d+)(?:\+deferred-compat)?$/;

/**
 * The highest system-table schema version stamped in `_smrt_migrations`, or
 * `null` when the database has no such table or no readable stamp.
 * SELECT-only.
 *
 * Every smrt release stamps its `SMRT_SCHEMA_VERSION` here when it prepares a
 * database, so this dates a database that predates migrate records. It can
 * only say "at least this new": a stamp is evidence that some release at that
 * system schema ran against the database, never that an older one did not.
 * Read it before anything in the run prepares system tables, or the run's own
 * stamp is what it finds.
 */
export async function readRecordedSystemSchema(
  db: DatabaseInterface,
  options: MigrateRecordOptions = {},
): Promise<string | null> {
  if (!(await tableExists(db, '_smrt_migrations', options.engineHint)))
    return null;
  let rows: Record<string, unknown>[];
  try {
    const result = await db.query('SELECT version FROM _smrt_migrations');
    rows = Array.isArray(result) ? result : result.rows;
  } catch {
    // Unreadable is unknown, and unknown never refuses a run.
    return null;
  }
  let highest: string | null = null;
  for (const row of rows) {
    // The whole stored value must be a stamp this framework writes: a
    // version, or one with the deferred-compatibility suffix
    // (`1.15.0+deferred-compat`). A value with any other tail
    // (`9.0.0garbage`) is not a stamp, and must not outrank a real one.
    const version = SYSTEM_SCHEMA_STAMP.exec(String(row.version ?? ''))?.[1];
    if (version && (highest === null || compareReleases(version, highest) > 0))
      highest = version;
  }
  return highest;
}
/** Why a failed ledger write matters, and what the operator must do. */
const LEDGER_WRITE_FAILED =
  'schema changes this run applied are committed, but its run record was not written; confirmations from this run (retirements, recomputes) are not recorded and must be recorded or audited by the operator';

/**
 * Append only when the successful migrate's declarations changed. Uses the
 * supplied handle (and any caller-held migration lock); no tracker required.
 * Bootstrap serialization also makes the read/insert atomic on PostgreSQL.
 */
export async function recordSuccessfulMigrate(
  db: DatabaseInterface,
  options: MigrateRecordOptions & {
    input?: MigrateRecordInput;
    /** Ordinary columns this run made calculated on request; always written. */
    recomputes?: readonly ConfirmedRecompute[];
    /**
     * Retirements this run dropped over a confirmed definition mismatch
     * (#5005). A run with any writes a record even when its declarations are
     * unchanged, so every confirmation is on the ledger.
     */
    confirmedRetirements?: readonly ConfirmedRetirement[];
  } = {},
): Promise<{ written: boolean; record: MigrateRecord }> {
  const input = options.input ?? collectMigrateRecordInput();
  const packages = [...new Set(input.packages)].sort();
  const recomputes = options.recomputes ?? [];
  const confirmed = options.confirmedRetirements ?? [];
  try {
    return await recordMigrateRun(
      db,
      options,
      input,
      packages,
      recomputes,
      confirmed,
    );
  } catch (error) {
    // Closed: the ledger's database text never reaches the caller. Schema
    // changes the run applied are already committed, but a rerun cannot
    // reconstruct this run's confirmations (the next diff no longer holds
    // them), so the operator is told they are unrecorded. A failure that did
    // not come from the database gets the closed reason without that advice.
    throw new MigrationStatementFailure(error, {
      phase: 'ledger-record',
      explanation:
        error instanceof MigrationStatementFailure || isDatabaseError(error)
          ? LEDGER_WRITE_FAILED
          : null,
    });
  }
}

function recordMigrateRun(
  db: DatabaseInterface,
  options: MigrateRecordOptions,
  input: MigrateRecordInput,
  packages: string[],
  recomputes: readonly ConfirmedRecompute[],
  confirmed: readonly ConfirmedRetirement[],
): Promise<{ written: boolean; record: MigrateRecord }> {
  return withEmbeddedWriteQueue(
    db,
    getDatabaseEngine(db, options.engineHint) !== 'postgres',
    async () => {
      await ensureSystemTables(db, options.engineHint);
      return runSerializedAgainstSystemTableBootstrap(
        db,
        options.engineHint,
        async (scopedDb) => {
          const previous = await readLastMigrateRecord(scopedDb, options);
          if (
            !recomputes.length &&
            confirmed.length === 0 &&
            previous.state === 'recorded' &&
            previous.record.release === input.release &&
            previous.record.fingerprint === input.fingerprint &&
            JSON.stringify(previous.record.packages) ===
              JSON.stringify(packages)
          ) {
            return { written: false, record: previous.record };
          }
          // Strictly increasing timestamps preserve latest-row order even for rapid
          // calls in one transaction (CURRENT_TIMESTAMP is transaction-stable on PG).
          const previousTime =
            previous.state === 'recorded'
              ? Date.parse(previous.record.createdAt)
              : 0;
          const createdAt = new Date(
            Math.max(Date.now(), previousTime + 1),
          ).toISOString();
          const record = {
            release: input.release,
            fingerprint: input.fingerprint,
            packages,
            createdAt,
          };
          const id = crypto.randomUUID();
          const serializedPackages = JSON.stringify(packages);
          const serializedRecomputes = recomputes.length
            ? JSON.stringify(recomputes)
            : null;
          const confirmedRetirements = confirmed.length
            ? JSON.stringify(confirmed)
            : null;
          await scopedDb.execute`
      INSERT INTO _smrt_migrate_runs (id, release, packages, fingerprint, recomputes, created_at, confirmed_retirements)
      VALUES (${id}, ${input.release}, ${serializedPackages}, ${input.fingerprint}, ${serializedRecomputes}, ${createdAt}, ${confirmedRetirements})
    `;
          return { written: true, record };
        },
      );
    },
  );
}

/**
 * The migrate records that carry confirmed retirements, oldest first
 * (#5005). SELECT-only; empty when there is no ledger.
 */
export async function readConfirmedRetirements(
  db: DatabaseInterface,
  options: MigrateRecordOptions = {},
): Promise<ConfirmedRetirementRecord[]> {
  if (!(await tableExists(db, '_smrt_migrate_runs', options.engineHint)))
    return [];
  const result = await db.query(
    'SELECT release, created_at, confirmed_retirements FROM _smrt_migrate_runs WHERE confirmed_retirements IS NOT NULL ORDER BY created_at, id',
  );
  const rows = Array.isArray(result) ? result : result.rows;
  return rows.map((row) => {
    return {
      release: String(row.release),
      createdAt:
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : String(row.created_at),
      retirements: JSON.parse(
        String(row.confirmed_retirements),
      ) as ConfirmedRetirement[],
    };
  });
}
