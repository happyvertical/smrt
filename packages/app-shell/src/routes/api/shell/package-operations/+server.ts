/**
 * The operations of the package recipes this app has on (#6693): what the
 * owner may run now. Owner only.
 *
 * `GET /api/shell/package-operations`
 *   -> { operations: [{ recipe, name, tool, description, permission, effect,
 *        inputSchema, … }] }   (empty when the app has no package on)
 */
import { guarded, json, ownerOf } from '#lib/server/http.js';
import { listPackageOperations } from '#lib/server/package-operations.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  return json({ operations: await listPackageOperations(owner) });
});
