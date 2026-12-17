import { loadError, ownerOf } from '#lib/server/http.js';
import { listWorkbookRefreshSources } from '#lib/server/import-refresh.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  try {
    const owner = await ownerOf(event);
    return { sources: await listWorkbookRefreshSources(owner) };
  } catch (cause) {
    return loadError(cause, event);
  }
};
