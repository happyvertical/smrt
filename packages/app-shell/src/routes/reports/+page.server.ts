import { callerOf, loadError } from '#lib/server/http.js';
import { needOwner } from '#lib/ui/load.js';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async (event) => {
  await callerOf(event).catch((cause) => loadError(cause, event));
  const { parent } = event;
  const description = needOwner((await parent()).description);
  return { target: description.mode };
};
