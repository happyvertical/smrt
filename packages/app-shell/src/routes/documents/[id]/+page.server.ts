import {
  documentShared,
  forDocumentPage,
  IntakeError,
} from '#lib/server/documents.js';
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
  return forDocumentPage(event, async () => {
    if (!UUID.test(event.params.id))
      throw new IntakeError('not_found', 'No such document.');
    return {
      id: event.params.id,
      shared: await documentShared(event, event.params.id),
    };
  });
};
