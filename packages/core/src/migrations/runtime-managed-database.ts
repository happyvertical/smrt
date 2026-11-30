import { createLogger } from '@happyvertical/logger';
import type { DatabaseInterface } from '@happyvertical/sql';
import { getVerificationKey } from '../table-cache.js';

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

// Keyed by the handle and by its driver client: a transaction handle is a new
// object over the same client, so it stays declared; a second handle opened
// on the same file has its own client and is not.
//
// A declaration is keyed by object identity only: no file path, and it is not
// shared across threads (a worker thread has its own module instance and
// registry). The app-shell engine therefore declares in `AppRuntime.boot`, once
// per handle it opens: each engine worker is its own thread with its own
// handle, and a new worker is spawned on every definition change; a draft copy
// or publish rehearsal is a different file with its own handle. Each of those
// boots declares its own handle; none inherits another's.
const declaredHandles = new WeakMap<object, DeclarationRecord>();
const declaredClients = new WeakMap<object, DeclarationRecord>();
// Withdrawn activation acceptances. Transaction handles hold the same record
// as their parent, so withdrawing the record reaches every copy at once.
const revokedRecords = new WeakSet<DeclarationRecord>();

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

function clientOf(db: DatabaseInterface): object | undefined {
  const client = (db as { client?: unknown }).client;
  return client && typeof client === 'object' ? client : undefined;
}

const wrappedHandles = new WeakSet<object>();
const wrappedFunctions = new WeakSet<Function>();

function resolveWritableMethodDescriptor(
  handle: object,
  prop: 'transaction' | 'beginTransaction',
  observedFn: Function,
): boolean {
  let cursor: object | null = handle;
  while (cursor !== null) {
    const desc = Object.getOwnPropertyDescriptor(cursor, prop);
    if (desc) {
      // If `handle` is a Proxy whose `get` trap synthesizes a wrapper function
      // without a matching `getOwnPropertyDescriptor`/`set` trap (e.g.
      // `app-shell` `scopeDatabase`), `desc.value` comes from the underlying
      // target and will not match `observedFn`. Assigning `handle[prop] = ...`
      // would mutate the raw target behind the Proxy and recurse infinitely.
      return Boolean(desc.writable && desc.value === observedFn);
    }
    cursor = Object.getPrototypeOf(cursor);
  }
  return false;
}

function inheritDeclarationOnChildHandle(
  child: DatabaseInterface,
  record: DeclarationRecord,
): void {
  if (!child || typeof child !== 'object') return;
  declaredHandles.set(child, record);
  const childClient = clientOf(child);
  if (childClient) declaredClients.set(childClient, record);
  wrapTransactionMethods(child);
}

function wrapTransactionMethods(handle: DatabaseInterface): void {
  if (wrappedHandles.has(handle)) {
    return;
  }
  wrappedHandles.add(handle);

  const txFn = handle.transaction;
  if (
    typeof txFn === 'function' &&
    !wrappedFunctions.has(txFn) &&
    resolveWritableMethodDescriptor(handle, 'transaction', txFn)
  ) {
    const originalTransaction = txFn.bind(handle) as <T>(
      callback: (tx: DatabaseInterface) => Promise<T>,
      ...rest: unknown[]
    ) => Promise<T>;
    const wrapped: NonNullable<DatabaseInterface['transaction']> = (<T>(
      callback: (tx: DatabaseInterface) => Promise<T>,
      ...rest: unknown[]
    ): Promise<T> => {
      const active = runtimeManagedRecord(handle);
      return originalTransaction(
        async (tx: DatabaseInterface) => {
          if (active && tx !== handle) {
            inheritDeclarationOnChildHandle(tx, active);
          }
          return callback(tx);
        },
        ...rest,
      );
    }) as NonNullable<DatabaseInterface['transaction']>;
    wrappedFunctions.add(wrapped);
    try {
      handle.transaction = wrapped;
    } catch {
      // Frozen or non-extensible handles keep driver-client fallback.
    }
  }

  const beginFn = handle.beginTransaction;
  if (
    typeof beginFn === 'function' &&
    !wrappedFunctions.has(beginFn) &&
    resolveWritableMethodDescriptor(handle, 'beginTransaction', beginFn)
  ) {
    const originalBegin = beginFn.bind(handle) as NonNullable<
      DatabaseInterface['beginTransaction']
    >;
    const wrappedBegin: NonNullable<DatabaseInterface['beginTransaction']> =
      (async (
        ...args: Parameters<NonNullable<DatabaseInterface['beginTransaction']>>
      ) => {
        const tx = await originalBegin(...args);
        const active = runtimeManagedRecord(handle);
        if (active && tx !== handle) {
          inheritDeclarationOnChildHandle(tx, active);
        }
        return tx;
      }) as NonNullable<DatabaseInterface['beginTransaction']>;
    wrappedFunctions.add(wrappedBegin);
    try {
      handle.beginTransaction = wrappedBegin;
    } catch {
      // Frozen or non-extensible handles keep driver-client fallback.
    }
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
  if (!declaredHandles.has(db))
    logger.info(
      `Runtime-managed database declared: owner ${owner}; reason: ${reason}; database ${describeDatabase(db)}. ` +
        "Core's migrate-record and build-stamp check is skipped for this handle.",
    );
  mark(db, Object.freeze({ owner, reason }));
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
  const current = runtimeManagedRecord(db);
  if (
    current &&
    (current.builtFor === undefined || current.builtFor === builtFor)
  )
    return;
  logger.info(
    `Lazily activated database accepted: package ${owner}; database ${describeDatabase(db)}. ` +
      'The startup check passes for this handle and build without a migrate record.',
  );
  mark(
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
  const record = runtimeManagedRecord(db);
  if (record?.builtFor !== undefined) revokedRecords.add(record);
}

function mark(db: DatabaseInterface, record: DeclarationRecord): void {
  declaredHandles.set(db, record);
  const client = clientOf(db);
  if (client) declaredClients.set(client, record);
  wrapTransactionMethods(db);
}

/** The declaration covering `db` (the handle itself or its client), if any. */
export function runtimeManagedDatabaseDeclaration(
  db: DatabaseInterface,
): RuntimeManagedDatabaseDeclaration | undefined {
  const record = runtimeManagedRecord(db);
  return record?.builtFor === undefined ? record : undefined;
}

/** The build stamp lazy activation accepted `db` for, if it did. */
export function activatedDatabaseBuild(
  db: DatabaseInterface,
): string | undefined {
  return runtimeManagedRecord(db)?.builtFor;
}

function runtimeManagedRecord(
  db: DatabaseInterface,
): DeclarationRecord | undefined {
  if (!db || typeof db !== 'object') return undefined;
  const live = (record: DeclarationRecord | undefined) =>
    record && !revokedRecords.has(record) ? record : undefined;
  const direct = live(declaredHandles.get(db));
  if (direct) return direct;
  const client = clientOf(db);
  return client ? live(declaredClients.get(client)) : undefined;
}
