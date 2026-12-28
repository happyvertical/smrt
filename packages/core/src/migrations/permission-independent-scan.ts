import type { DatabaseInterface } from '@happyvertical/sql';
import { HandleRegistry } from './handle-registry.js';

/** Runs `scan` on a handle the caller's row policies do not apply to. */
export type PermissionIndependentScanRunner = <T>(
  scan: (db: DatabaseInterface) => Promise<T>,
) => Promise<T>;

interface ScanRecord {
  readonly run: PermissionIndependentScanRunner;
}

// Realm-wide under a global symbol: a host bundled with its own copy of core
// (an app-shell worker bundle) and a package that resolves another copy must
// see one declaration. A worker thread has its own `globalThis`.
const REGISTRY_KEY = Symbol.for(
  '@happyvertical/smrt-core:permissionIndependentScans',
);

function registry(): HandleRegistry<ScanRecord> {
  const holder = globalThis as {
    [REGISTRY_KEY]?: HandleRegistry<ScanRecord>;
  };
  holder[REGISTRY_KEY] ??= new HandleRegistry<ScanRecord>();
  return holder[REGISTRY_KEY];
}

/**
 * Declare how a package runs a scan on `db` whose answer must not depend on
 * the caller's row permissions. A host whose handle a package cannot open a
 * second connection from (it carries no usable address) calls this once, where
 * it opens the handle; the handle's transactions are covered too.
 *
 * The contract:
 *
 * - The host runs every statement of `scan` so that the caller's row policies
 *   do not apply, and fails when it cannot. It never runs one with the
 *   caller's own row rights.
 * - No other statement of the caller's operation runs with raised rights,
 *   including statements issued while the scan is in flight.
 * - `scan` only reads, uses only the handle it is given, and returns booleans
 *   or ids, never row data. The host may refuse a write.
 * - The scan may see the caller's own uncommitted rows (a host with one
 *   connection runs it in the caller's transaction).
 */
export function declarePermissionIndependentScan(
  db: DatabaseInterface,
  run: PermissionIndependentScanRunner,
): void {
  if (!db || typeof db !== 'object')
    throw new TypeError(
      'declarePermissionIndependentScan needs a database handle',
    );
  if (typeof run !== 'function')
    throw new TypeError('declarePermissionIndependentScan needs a runner');
  registry().mark(db, Object.freeze({ run }));
}

/** The runner declared for `db` (the handle itself or its client), if any. */
export function permissionIndependentScanFor(
  db: DatabaseInterface,
): PermissionIndependentScanRunner | undefined {
  return registry().get(db)?.run;
}
