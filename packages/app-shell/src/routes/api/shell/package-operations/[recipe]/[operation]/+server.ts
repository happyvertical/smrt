/**
 * Run one operation a package recipe of this app publishes (#6693). Owner
 * only. The body is the operation's input, as its `inputSchema` says.
 *
 * `POST /api/shell/package-operations/<recipe>/<operation>`
 *   -> 200 { status: 'done', recipe, operation, result }
 *   -> 202 { status: 'pending_approval', approvalId, summary, preview } for an
 *      operation that cannot be undone: nothing ran; it runs when the owner
 *      approves it.
 *   -> 400 { error } with the package's own reason when it refuses
 *   -> 404 when the app has no such operation
 *   -> 409 { code: 'changes_waiting' } while changes wait
 */
import { isPending } from '#lib/server/builder.js';
import { guarded, json, ownerOf, readOptionalJson } from '#lib/server/http.js';
import { runPackageOperation } from '#lib/server/package-operations.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const outcome = await runPackageOperation(
    owner,
    event.params.recipe ?? '',
    event.params.operation ?? '',
    await readOptionalJson(event.request),
  );
  return json(outcome, isPending(outcome) ? 202 : 200);
});
