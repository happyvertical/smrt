import { guarded, json, ownerOf, readJson } from '#lib/server/http.js';
import { shellImports } from '#lib/server/import-runtime.js';
import { workbookConsentResponse } from '#lib/server/import-workflow.js';
import type { RequestHandler } from './$types';
export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const action = event.params.action;
  const input =
    action === 'revise' || action === 'confirm-business-setup'
      ? await readJson(event.request, 14_000)
      : undefined;
  try {
    return json(
      await (await shellImports()).action(
        owner,
        action,
        input,
        event.request.headers.get('x-workbook-consent'),
      ),
    );
  } catch (error) {
    return workbookConsentResponse(error);
  }
});
