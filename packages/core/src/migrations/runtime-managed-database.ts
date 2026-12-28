import { createLogger } from '@happyvertical/logger';
import type { DatabaseInterface } from '@happyvertical/sql';
import { getVerificationKey } from '../table-cache.js';
import { HandleRegistry } from './handle-registry.js';

const logger = createLogger({ level: 'info' });

/**
 * Who builds a runtime-managed database's schema, and why core's migrate does
 * not. Both are required and are kept with the handle so a refusal or an audit
 * can name them.
 */
export interface RuntimeManagedDatabaseDeclaration {
  /** The package that opens the database and builds its schema, e.g. `@happyvertical/smrt-app-shell`. */
  owner: string;
  /** Why core's migrate never runs against it, in one sentence. */
  reason: string;
}

/** A declaration, or an activation acceptance that holds for one build only. */
interface DeclarationRecord extends RuntimeManagedDatabaseDeclaration {
  /** Set by lazy activation: the build stamp the acceptance was granted for. */
  builtFor?: string;
}

// Withdrawn activation acceptances. Transaction handles hold the same record
// as their parent, so withdrawing the record reaches every copy at once.
const revokedRecords = new WeakSet<DeclarationRecord>();

// Keyed by handle and driver client (`handle-registry.ts`), and by object
// identity only: no file path, and it is not
// shared across threads (a worker thread has its own module instance and
// registry). The app-shell engine therefore declares in `AppRuntime.boot`, once
// per handle it opens: each engine worker is its own thread with its own
// handle, and a new worker is spawned on every definition change; a draft copy
// or publish rehearsal is a different file with its own handle. Each of those
// boots declares its own handle; none inherits another's.
const declarations = new HandleRegistry<DeclarationRecord>(
  (record) => !revokedRecords.has(record),
);

/**
 * What identifies the database in the log: the key the startup check already
 * uses (id, file path, or connection URL). A URL loses its credentials and
 * query string.
 */
function describeDatabase(db: DatabaseInterface): string {
  const key = getVerificationKey(db);
  if (!key.includes('://')) return key;
  try {
    const url = new URL(key);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return '(unparseable connection URL)';
  }
}

/**
 * Declare that the code which just opened `db` builds and versions its schema
 * itself, so core's migrate never runs against it and the startup check
 * (`assertDatabaseMigratedForBuild`) must not compare its migrate record with
 * the build's stamp. Everything else still applies to the handle: collections
 * still verify that each table exists.
 *
 * Call it once, where the handle is opened. Inside this repository, callers
 * are limited to an allow-list (`scripts/check-runtime-managed-databases.mjs`);
 * that check cannot see other repositories, so outside it the declaration is
 * the app author's own choice. For that reason the first declaration of each
 * handle is logged at `info` (owner, reason, database), and the function is
 * exported from `@happyvertical/smrt-core/migrations` only.
 */
export function declareRuntimeManagedDatabase(
  db: DatabaseInterface,
  declaration: RuntimeManagedDatabaseDeclaration,
): void {
  const owner = declaration?.owner?.trim();
  const reason = declaration?.reason?.trim();
  if (!db || typeof db !== 'object')
    throw new TypeError(
      'declareRuntimeManagedDatabase needs a database handle',
    );
  if (!owner || !reason)
    throw new TypeError(
      'declareRuntimeManagedDatabase needs an owner and a reason',
    );
  if (!declarations.hasHandle(db))
    logger.info(
      `Runtime-managed database declared: owner ${owner}; reason: ${reason}; database ${describeDatabase(db)}. ` +
        "Core's migrate-record and build-stamp check is skipped for this handle.",
    );
  declarations.mark(db, Object.freeze({ owner, reason }));
}

/**
 * @internal Lazy activation's acceptance, granted by the activation
 * coordinator (`provisionsDatabase`) after `boot()` succeeded: every enabled
 * table was just migrated, but no whole-schema migrate record exists. It holds
 * for this handle, its transactions, and the build stamp given here. Not
 * exported from the package.
 */
export function acceptActivatedDatabase(
  db: DatabaseInterface,
  owner: string,
  builtFor: string,
): void {
  // An explicit runtime-managed declaration already covers more.
  const current = declarations.get(db);
  if (
    current &&
    (current.builtFor === undefined || current.builtFor === builtFor)
  )
    return;
  logger.info(
    `Lazily activated database accepted: package ${owner}; database ${describeDatabase(db)}. ` +
      'The startup check passes for this handle and build without a migrate record.',
  );
  declarations.mark(
    db,
    Object.freeze({
      owner,
      reason: 'Lazy activation migrated the enabled tables at this start.',
      builtFor,
    }),
  );
}

/**
 * @internal Withdraw lazy activation's acceptance of `db` (a new `boot()` is
 * starting), also from transactions opened while it held. A runtime-managed
 * declaration is left alone.
 */
export function revokeActivatedDatabase(db: DatabaseInterface): void {
  const record = declarations.get(db);
  if (record?.builtFor !== undefined) revokedRecords.add(record);
}

/** The declaration covering `db` (the handle itself or its client), if any. */
export function runtimeManagedDatabaseDeclaration(
  db: DatabaseInterface,
): RuntimeManagedDatabaseDeclaration | undefined {
  const record = declarations.get(db);
  return record?.builtFor === undefined ? record : undefined;
}

/** The build stamp lazy activation accepted `db` for, if it did. */
export function activatedDatabaseBuild(
  db: DatabaseInterface,
): string | undefined {
  return declarations.get(db)?.builtFor;
}
