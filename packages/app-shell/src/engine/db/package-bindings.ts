// What the owner approved for a package recipe's binding (#6516).
//
// A recipe that works through another package's recipe names a binding (a
// sale that takes stock binds `stock`), and its package says what the owner
// has to settle before it runs: for a sale, which location the stock leaves
// and the unit each product is sold in. Those are the business's own facts,
// they change as products are added, and they are read inside the
// operation's transaction. So they are rows here, not part of the app's
// definition: adding a product for sale is no new app version.
//
// One row per recipe and binding. The settings are the JSON the package's
// own `normalize` accepted (core `RecipeSurfaceBindingSettings`); the engine
// never reads inside them. The table is made with the engine's record of
// package operations (`Dialect.packageOperationsDDL`) and travels in a
// backup like it.
import { randomUUID } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/sql';

/** The table, also its name in a backup. */
export const PACKAGE_BINDINGS_TABLE = '_app_package_bindings';
/** Its unique index: one row per recipe and binding. */
export const PACKAGE_BINDINGS_INDEX = '_app_package_bindings_once';

type Db = Pick<DatabaseInterface, 'query'>;

/** The approved settings of one binding, or null when none are saved. */
export async function readPackageBinding(
  db: Db,
  recipeId: string,
  bindingId: string,
): Promise<unknown | null> {
  const { rows } = await db.query(
    `SELECT settings FROM ${PACKAGE_BINDINGS_TABLE} WHERE recipe_id = ? AND binding_id = ?`,
    [recipeId, bindingId],
  );
  const text = (rows[0] as { settings?: unknown } | undefined)?.settings;
  if (typeof text !== 'string') return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // Settings nobody can read are settings nobody approved.
    return null;
  }
}

/** Save what the owner approved, in place of what was there. */
export async function savePackageBinding(
  db: Db,
  row: {
    tenantId: string;
    appId: string;
    recipeId: string;
    bindingId: string;
    settings: unknown;
    userId: string;
  },
): Promise<void> {
  await db.query(
    `DELETE FROM ${PACKAGE_BINDINGS_TABLE} WHERE recipe_id = ? AND binding_id = ?`,
    [row.recipeId, row.bindingId],
  );
  await db.query(
    `INSERT INTO ${PACKAGE_BINDINGS_TABLE}
       (id, tenant_id, app_id, recipe_id, binding_id, settings, user_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      randomUUID(),
      row.tenantId,
      row.appId,
      row.recipeId,
      row.bindingId,
      JSON.stringify(row.settings),
      row.userId,
      // Written here as text, so it reads the same on either database.
      new Date().toISOString(),
    ],
  );
}
