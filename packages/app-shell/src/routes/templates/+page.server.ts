import { loadError, ownerOf } from '#lib/server/http.js';
import { listTemplateSummaries } from '#lib/server/templates.js';
import { needOwner } from '#lib/ui/load.js';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  needOwner((await event.parent()).description);
  const templates = await listTemplateSummaries();
  const requested = event.url.searchParams.get('template');
  const templateId = templates.find(({ id }) => id === requested)?.id ?? null;
  return { templates, templateId };
};
