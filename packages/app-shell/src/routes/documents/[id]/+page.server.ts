import { error } from '@sveltejs/kit';
import { documentShared, documentsAvailable } from '#lib/server/documents.js';
import { loadError, ownerOf } from '#lib/server/http.js';
import type { PageServerLoad } from './$types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One document, for the owner (#6711). Only the id and the owner's choice
 * about AI reach the page; what the document holds is read by the page
 * through `/api/shell/documents`.
 */
export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  if (!(await documentsAvailable()) || !UUID.test(event.params.id)) error(404);
  return {
    id: event.params.id,
    // Unknown reads as "not allowed": the page then offers to allow it.
    shared: await documentShared(event, event.params.id).catch(() => false),
  };
};
