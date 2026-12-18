/** Owner-only manual workbook refresh. Apply remains in the Changes route. */
import { guarded, HttpError, json, ownerOf } from '#lib/server/http.js';
import {
  listWorkbookRefreshSources,
  stageWorkbookRefresh,
  WorkbookRefreshError,
} from '#lib/server/import-refresh.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  return json({ sources: await listWorkbookRefreshSources(owner) });
});

export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const source = event.url.searchParams.get('source');
  if (!source) throw new HttpError(400, 'Choose an approved workbook.');
  try {
    return json(await stageWorkbookRefresh(owner, source, event.request));
  } catch (error) {
    if (error instanceof WorkbookRefreshError)
      return json({ error: error.message, reason: error.reason }, error.status);
    throw error;
  }
});
