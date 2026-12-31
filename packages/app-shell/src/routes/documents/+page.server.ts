import { error } from '@sveltejs/kit';
import { documentsAvailable } from '#lib/server/documents.js';
import { loadError, ownerOf } from '#lib/server/http.js';
import type { PageServerLoad } from './$types';

/**
 * The owner's documents (#6711), where the product turned document intake on:
 * a 404 anywhere else. The page holds nothing itself: every read and change
 * goes through `/api/shell/documents`, which asks for the owner's own browser
 * session again.
 */
export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  if (!(await documentsAvailable())) error(404);
  return {};
};
