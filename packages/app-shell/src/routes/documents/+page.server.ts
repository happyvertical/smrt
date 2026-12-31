import { forDocumentPage } from '#lib/server/documents.js';
import { loadError, ownerOf } from '#lib/server/http.js';
import type { PageServerLoad } from './$types';

/**
 * The owner's documents (#6711), where the product turned document intake on:
 * a 404 anywhere else. Only the owner's own browser session opens it. The page
 * holds nothing itself: every read and change goes through
 * `/api/shell/documents`, which asks for that session again.
 */
export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  return forDocumentPage(event, async () => ({}));
};
