/**
 * `GET /api/shell/describe?target=live|draft`: the app now, as one copy
 * (default `live`).
 * -> { mode: 'live' | 'draft', draft: DraftInfo | null, frozen: boolean,
 *      name, version, recipes: string[], models: { [Model]: { kind, label,
 *      table, className, extends, fields: { [name]: FieldDef }, ownFields,
 *      methods } }, pendingApprovals: number, packageActions?: number,
 *      documents?: true }
 * `packageActions` counts the operations of the package recipes that are on
 * (#6693); it is left out of an app with none. `documents` says the product
 * turned document intake on (#6711), so the menu offers Documents.
 * `mode` is the copy described; `draft` is the open draft (the same object
 * for either copy: a view of live shows the draft strip from it) or null;
 * `frozen` is whether THIS copy's structure is frozen (live, while a draft is
 * open). `target=draft` with no draft open is 404.
 */

import { pendingApprovalCount } from '#lib/server/approvals.js';
import { documentsAvailable } from '#lib/server/documents.js';
import { describeCopy } from '#lib/server/drafts.js';
import { guarded, json, ownerOf } from '#lib/server/http.js';
import { listPackageOperations } from '#lib/server/package-operations.js';
import { operationForm } from '#lib/ui/operation-forms.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const described = await describeCopy('live');
  // The count only decides whether the menu offers Actions, so it counts
  // what the Actions page can show. A package that cannot answer must not
  // take the whole shell down with it.
  const packageActions = (
    await listPackageOperations(owner).catch(() => [])
  ).filter((operation) => operationForm(operation, described.models)).length;
  return json({
    ...described,
    pendingApprovals: await pendingApprovalCount(),
    ...(packageActions ? { packageActions } : {}),
    ...((await documentsAvailable()) ? { documents: true } : {}),
  });
});
