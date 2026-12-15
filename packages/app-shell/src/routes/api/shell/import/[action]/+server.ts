import { guarded, json, ownerOf, readJson } from '#lib/server/http.js';
import { shellImports } from '#lib/server/import-runtime.js';
import type { RequestHandler } from './$types';
export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const action = event.params.action;
  const input =
    action === 'revise' || action === 'confirm-business-setup'
      ? await readJson(event.request, 14_000)
      : undefined;
  return json(await (await shellImports()).action(owner, action, input));
});
