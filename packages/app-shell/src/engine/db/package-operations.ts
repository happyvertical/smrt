// Who ran a package operation (#6516).
//
// A package's own records name a Profile, and the engine has no Profile row
// for a user (#6527), so a stock movement made here carries none. This is
// where the person is named instead: one row per request a package
// operation accepted, written in the operation's own transaction, so a
// refused operation, or one whose writes are taken back, leaves none. It is
// the app's data and travels in a backup. It grants nothing: nothing reads it
// to decide what a caller may do.
//
// What a row says is "this user's request ran". Whether it wrote or was a
// replay is the package's knowledge, not the engine's. The same user
// replaying a request adds no row. A second user replaying the first user's
// request gets a row of their own even where the package wrote nothing
// (Inventory keeps one receipt per request, whoever sends it; Products keeps
// one per user, so there the second request does write). For one replay key
// the earliest row is the request that made the first writes.
//
// The table is made at boot (`Dialect.packageOperationsDDL`) in an app with a
// package on. `profile_id` is empty until users are linked to Profiles.
import { randomUUID } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  PACKAGE_BINDINGS_INDEX,
  PACKAGE_BINDINGS_TABLE,
} from './package-bindings.ts';

/** The table, also its name in a backup. */
export const PACKAGE_OPERATIONS_TABLE = '_app_package_operations';
/** Its unique index: one row per recipe, operation, replay key and user. */
const PACKAGE_OPERATIONS_INDEX = '_app_package_operations_once';

/**
 * Are the engine's package tables (this one and the approved bindings,
 * `package-bindings.ts`) and their indexes all there? Boot asks before it
 * makes them:
 * making an index needs the table's owner even when the index exists, and a
 * boot must not need more rights than the app's first one did.
 */
export async function packageOperationsPresent(
  db: Pick<DatabaseInterface, 'query'>,
  dialect: 'sqlite' | 'postgres',
): Promise<boolean> {
  const names = [
    PACKAGE_OPERATIONS_TABLE,
    PACKAGE_OPERATIONS_INDEX,
    PACKAGE_BINDINGS_TABLE,
    PACKAGE_BINDINGS_INDEX,
  ];
  const { rows } = await db.query(
    dialect === 'sqlite'
      ? `SELECT name FROM sqlite_schema WHERE name IN (?, ?, ?, ?)`
      : `SELECT c.relname AS name FROM pg_class c
          WHERE c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = current_schema())
            AND c.relname IN (?, ?, ?, ?)`,
    names,
  );
  return rows.length === names.length;
}

/** One package operation that wrote, and the signed-in user who ran it. */
export interface PackageOperationRecord {
  tenantId: string;
  appId: string;
  recipeId: string;
  operation: string;
  /**
   * The request's own replay key (`operationId` in the input of an operation
   * its package marks idempotent), or null when it has none.
   */
  operationId: string | null;
  userId: string;
}

/**
 * Write the row on `tx`, the operation's transaction. The same user sending
 * the same replay key to the same operation again adds nothing. Another user
 * sending it gets a row of their own (see the note at the top). A request
 * with no replay key is a row of its own each time.
 */
export async function recordPackageOperation(
  tx: Pick<DatabaseInterface, 'query'>,
  record: PackageOperationRecord,
): Promise<void> {
  await tx.query(
    `INSERT INTO ${PACKAGE_OPERATIONS_TABLE}
       (id, tenant_id, app_id, recipe_id, operation, operation_id, user_id, profile_id, occurred_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
     ON CONFLICT DO NOTHING`,
    [
      randomUUID(),
      record.tenantId,
      record.appId,
      record.recipeId,
      record.operation,
      record.operationId,
      record.userId,
      // Written here as text, so it reads the same on either database.
      new Date().toISOString(),
    ],
  );
}
