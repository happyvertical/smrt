// `smrt-app-shell migrate-schema` (#5767): migrate the hosted shell's COMPLETE
// system schema from a pre-release job, as the admin/owner login.
//
// A service that embeds the shell is built with `tsc` and has no project
// manifest, and the CLI's discovery sees only direct dependencies, so
// `smrt db:migrate` cannot plan the shell's transitive packages. The shell's own
// server bundle already holds both things the migration needs: every model the
// shell uses at runtime (registered by the generated `smrt-register`, which
// `smrt.ts` imports first) and this build's schema stamp (`build-schema.js`,
// the value the startup check compares). So the command runs INSIDE that bundle
// (`build/migrate.js`, `tools/migrate-entry.js`) and calls the one migration
// engine, `migrateSmrtSchemas`, that `smrt db:migrate` and the local profile
// use. No second planner, no schema creation at runtime, no registry bypass.
//
// It never starts the runtime: the startup gate (`runtime.ready()`) refuses an
// unmigrated database, which is the state this command exists to fix. Nothing
// here writes a file, and nothing here prints the connection string or any
// driver text: failures print a fixed sentence and the error's name and code.
import {
  ensureDeferredSystemTableCompatibility,
  ensureSystemTables,
} from '@happyvertical/smrt-core';
import {
  acquireMigrationLock,
  assertMigrationAccepted,
  describeAppMigrationRefusal,
  MigrationRefusedError,
  migrateSmrtSchemas,
  readLastMigrateRecord,
  resolveBuildSchema,
} from '@happyvertical/smrt-core/migrations';
import { backfillProfileEmailKeys } from '@happyvertical/smrt-profiles';
import {
  backfillUserEmailKeys,
  expireUnhashedSessions,
} from '@happyvertical/smrt-users';
import type { DatabaseInterface } from '@happyvertical/sql';
import { getDatabase } from '@happyvertical/sql';
import { shellProfile } from './host.ts';

export const MIGRATE_SCHEMA_COMMAND = 'migrate-schema';

/**
 * `Symbol.for` flag `build/migrate.js` sets on `globalThis` before it imports
 * the handler. It is a process-private symbol, not an environment variable, so a
 * deployment cannot switch the startup gate off by configuration: only the
 * package's own entry sets it, and that entry never listens.
 */
export const MIGRATE_ONLY = Symbol.for(
  '@happyvertical/smrt-app-shell/migrate-only',
);

export function migrateOnlyRequested(): boolean {
  return (globalThis as Record<symbol, unknown>)[MIGRATE_ONLY] === true;
}

const PACKAGE = '@happyvertical/smrt-app-shell';

const USAGE = `usage: smrt-app-shell ${MIGRATE_SCHEMA_COMMAND} [--json]

Migrates the hosted shell's complete schema (the shell's own tables and every
package it uses: users, tenancy, profiles, features, subscriptions, secrets,
preferences, prompts, inference, jobs and the framework's system tables) and records
this build's schema stamp, the one the server's startup check compares.
Hosted (cloud) profile only. Reads DATABASE_URL, which must be the admin/owner
login on a DIRECT connection (not a transaction pooler: the migration holds a
session advisory lock). Safe to rerun: a current database changes nothing.
Exit 0 migrated or already current, 1 refused or failed, 2 usage.`;

/** A failure this module words itself: its message is fixed text, safe to print. */
class MigrateSchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrateSchemaError';
  }
}

export interface MigrateSchemaResult {
  /** True when this run changed the schema (false: already current). */
  applied: boolean;
  /** Tables the build declares. */
  tables: number;
  /** Packages that contribute tables to the build, sorted. */
  packages: string[];
}

export interface MigrateSchemaOptions {
  /** Millisecond bound on waiting for another migrate run's lock. */
  lockTimeoutMs?: number;
  /**
   * Take the migration lock. Default: core's session advisory lock, which needs
   * an adapter that pins a connection (a direct PostgreSQL connection). Only a
   * single-connection stand-in (PGlite in tests) passes another.
   */
  acquireLock?: typeof acquireMigrationLock;
}

/**
 * Migrate `db` to this build's complete schema and prove the record the server
 * will check matches this build. Throws `MigrationRefusedError` when smrt held
 * the run back (nothing applied), and any other failure as it happened.
 */
export async function migrateShellSchema(
  db: DatabaseInterface,
  options: MigrateSchemaOptions = {},
): Promise<MigrateSchemaResult> {
  const build = resolveBuildSchema();
  if (!build?.fingerprint)
    throw new MigrateSchemaError(
      'this build carries no schema stamp, so a migration could not be proven to match it',
    );
  const lock = await (options.acquireLock ?? acquireMigrationLock)(db, {
    engineHint: 'postgres',
    ...(options.lockTimeoutMs !== undefined
      ? { timeoutMs: options.lockTimeoutMs }
      : {}),
  });
  try {
    await lock.assertHeld();
    const result = await migrateSmrtSchemas({
      db,
      engineHint: 'postgres',
      packageName: PACKAGE,
      // `smrt db:migrate`'s default: one atomic batch, no concurrent index
      // builds (those refuse a NULL-equal conflict index and trade atomicity
      // for availability a pre-release job does not need).
      postgresSafe: false,
      useConcurrentIndexes: false,
    });
    assertMigrationAccepted(result);
    // A diff smrt could not turn into SQL is drift this command cannot fix; the
    // record is not written for it, so the server would refuse to start.
    if (result.hasManualDrift)
      throw new MigrateSchemaError(
        'the database holds schema drift that needs a manual migration (run smrt db:migrate with the build manifest)',
      );
    await lock.assertHeld();
    // What `smrt db:migrate` settles after a run: the framework's `_smrt_*`
    // tables, so a freshly migrated database is complete before first start.
    await ensureSystemTables(db, 'postgres');
    await ensureDeferredSystemTableCompatibility(db, 'postgres');
    // The deploy-time email-key backfills OIDC provisioning refuses to run
    // without (`email_key_backfill_required`, #6117): without their markers the
    // first account can never sign in. Idempotent, one transaction each.
    await backfillProfileEmailKeys(db);
    await backfillUserEmailKeys(db);
    // Sessions from before bearer tokens were hashed end here, once.
    await expireUnhashedSessions(db);
    // The record the startup check reads. In a development environment that
    // check only warns, so compare here, always.
    const last = await readLastMigrateRecord(db, { engineHint: 'postgres' });
    if (
      last.state !== 'recorded' ||
      last.record.fingerprint !== build.fingerprint
    )
      throw new MigrateSchemaError(
        'the migrate record does not match this build after the run, so the server would refuse to start',
      );
    return {
      applied: result.applied,
      tables: Object.keys(build.tables).length,
      packages: build.packages,
    };
  } finally {
    await lock.release();
  }
}

export interface MigrateSchemaIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface MigrateSchemaDeps {
  /** Open the admin connection. Default: PostgreSQL at `DATABASE_URL`. */
  open?: () => Promise<DatabaseInterface>;
  /** Close the connection `open` returned. Default: `db.close()`. A suite sharing one handle passes a no-op. */
  release?: (db: DatabaseInterface) => Promise<void>;
  /** The profile the shell resolved. Default: the shell's own. */
  profile?: () => Promise<string>;
  options?: MigrateSchemaOptions;
}

function describeFailure(error: unknown): string {
  if (error instanceof MigrationRefusedError) {
    const text = describeAppMigrationRefusal(error.result);
    return [
      text.headline,
      ...text.developerLines,
      text.heldBackHeading,
      ...text.heldBackLines,
    ].join('\n');
  }
  // Never the error's message: a driver error may carry the connection string.
  const name = error instanceof Error ? error.name : 'Error';
  const code = (error as { code?: unknown } | null)?.code;
  const own = error instanceof MigrateSchemaError ? error.message : '';
  return `${own || 'the migration failed'} (${name}${typeof code === 'string' ? `, ${code}` : ''})`;
}

/**
 * Run the command line (`migrate-schema [--json]`) and return the exit code:
 * 0 migrated or already current, 1 refused or failed, 2 usage. Never throws.
 */
export async function runMigrateSchemaCommand(
  argv: readonly string[],
  io: MigrateSchemaIo,
  deps: MigrateSchemaDeps = {},
): Promise<number> {
  const [command, ...rest] = argv;
  if (command !== MIGRATE_SCHEMA_COMMAND || rest.some((a) => a !== '--json')) {
    io.err(USAGE);
    return 2;
  }
  const json = rest.includes('--json');
  const fail = (message: string): number => {
    io.err(
      json
        ? JSON.stringify({ ok: false, error: message })
        : `not done: ${message}`,
    );
    return 1;
  };
  let db: DatabaseInterface | undefined;
  try {
    if ((await (deps.profile ?? shellProfile)()) !== 'cloud')
      return fail(
        `${MIGRATE_SCHEMA_COMMAND} is a hosted-profile operation (SMRT_RUNTIME_PROFILE=cloud)`,
      );
    db = await (deps.open ?? openAdminDatabase)();
    const result = await migrateShellSchema(db, deps.options);
    io.out(
      json
        ? JSON.stringify({ ok: true, ...result })
        : `${result.applied ? 'migrated' : 'already current'}: ${result.tables} tables from ${result.packages.length} packages`,
    );
    return 0;
  } catch (error) {
    return fail(describeFailure(error));
  } finally {
    try {
      if (db) await (deps.release ?? ((d) => d.close?.()))(db);
    } catch {
      // The outcome is already decided; a close error carries nothing to report.
    }
  }
}

async function openAdminDatabase(): Promise<DatabaseInterface> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new MigrateSchemaError('DATABASE_URL is not set');
  return getDatabase({ type: 'postgres', url });
}
