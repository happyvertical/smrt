import { loadError, ownerOf } from '#lib/server/http.js';
import { listTemplateSummaries } from '#lib/server/templates.js';
import { needOwner } from '#lib/ui/load.js';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  needOwner((await event.parent()).description);
  return { templates: listTemplateSummaries() };
};
