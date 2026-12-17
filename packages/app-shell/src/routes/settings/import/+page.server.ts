import { shellProfile } from '#lib/server/host.js';
import { loadError, ownerOf } from '#lib/server/http.js';
import { api } from '#lib/ui/api.js';
import { needOwner } from '#lib/ui/load.js';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  const { parent, fetch } = event;
  needOwner((await parent()).description);
  const { data } = await api<{ maxCells: number }>(
    '/api/shell/import/settings',
    { fetch },
  );
  return { ...data, canRefresh: (await shellProfile()) === 'local' };
};
