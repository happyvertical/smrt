/**
 * `GET /api/shell/describe?target=live|draft`: the app now, as one copy
 * (default `live`).
 * -> { mode: 'live' | 'draft', draft: DraftInfo | null, frozen: boolean,
 *      name, version, recipes: string[], models: { [Model]: { kind, label,
 *      table, className, extends, fields: { [name]: FieldDef }, ownFields,
 *      methods } }, pendingApprovals: number, packageActions?: number }
 * `packageActions` counts the operations of the package recipes that are on
 * (#6693); it is left out of an app with none.
 * `mode` is the copy described; `draft` is the open draft (the same object
 * for either copy: a view of live shows the draft strip from it) or null;
 * `frozen` is whether THIS copy's structure is frozen (live, while a draft is
 * open). `target=draft` with no draft open is 404.
 */

import { pendingApprovalCount } from '#lib/server/approvals.js';
import { describeCopy } from '#lib/server/drafts.js';
import { guarded, json, ownerOf } from '#lib/server/http.js';
import { listPackageOperations } from '#lib/server/package-operations.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  // The count only decides whether the menu offers Actions: a package that
  // cannot answer must not take the whole shell down with it.
  const packageActions = (await listPackageOperations(owner).catch(() => []))
    .length;
  return json({
    ...(await describeCopy('live')),
    pendingApprovals: await pendingApprovalCount(),
    ...(packageActions ? { packageActions } : {}),
  });
});
