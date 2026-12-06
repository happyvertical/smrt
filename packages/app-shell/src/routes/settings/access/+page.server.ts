import type { AccessSettingsState } from '#lib/server/access-settings.js';
import { loadError, ownerOf } from '#lib/server/http.js';
import { api } from '#lib/ui/api.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  const { fetch } = event;
  return (
    await api<AccessSettingsState>('/api/shell/access', {
      fetch,
      target: null,
    })
  ).data;
};
