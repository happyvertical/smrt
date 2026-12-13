import { loadError, ownerOf } from '#lib/server/http.js';
import { DEPENDS } from '#lib/ui/events.js';
import { needOwner } from '#lib/ui/load.js';
import type { PageServerLoad } from './$types';

/** The queue comes from the layout (one source for the header count). */
export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  const { parent, depends } = event;
  depends(DEPENDS.approvals);
  depends(DEPENDS.changes);
  needOwner((await parent()).description);
  return {};
};
