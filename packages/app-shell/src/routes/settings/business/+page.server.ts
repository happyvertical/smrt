import { readBusinessSettings } from '#lib/server/business-settings.js';
import { loadError, ownerOf } from '#lib/server/http.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  const owner = await ownerOf(event).catch((cause) => loadError(cause, event));
  return readBusinessSettings(owner);
};
