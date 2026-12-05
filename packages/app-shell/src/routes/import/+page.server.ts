import { loadError, ownerOf } from '#lib/server/http.js';
import { api } from '#lib/ui/api.js';
import type { ImportState } from '#lib/ui/import.js';
import { needOwner } from '#lib/ui/load.js';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  const { parent, fetch } = event;
  needOwner((await parent()).description);
  return {
    current: (
      await api<{ import: ImportState | null }>('/api/shell/import', { fetch })
    ).data.import,
  };
};
