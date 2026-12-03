import { loadError, ownerOf } from '#lib/server/http.js';
import { DEPENDS } from '#lib/ui/events.js';
import { newestFirst } from '#lib/ui/format.js';
import { load as loadApi, needOwner } from '#lib/ui/load.js';
import type { VersionInfo } from '#lib/ui/types.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  const { parent, depends, fetch } = event;
  depends(DEPENDS.history);
  const description = needOwner((await parent()).description);
  const { versions } = await loadApi<{ versions: VersionInfo[] }>(
    fetch,
    '/api/shell/history',
    description.mode,
  );
  return { versions: newestFirst(versions) };
};
