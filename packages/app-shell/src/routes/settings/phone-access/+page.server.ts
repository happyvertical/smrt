import { error } from '@sveltejs/kit';
import { shellProfile } from '#lib/server/host.js';
import { loadError, nativeText, ownerOf } from '#lib/server/http.js';
import type { PhoneAccessState } from '#lib/server/phone-access.js';
import { api } from '#lib/ui/api.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  // The hosted app has no desktop to reach: as if the page did not exist.
  if ((await shellProfile()) !== 'local')
    error(404, await nativeText(event, 'app_shell.native.setup.not_found'));
  await ownerOf(event).catch((cause) => loadError(cause, event));
  // Never the pairing ticket: the page asks for it only to show it.
  return (
    await api<PhoneAccessState>('/api/shell/phone-access', {
      fetch: event.fetch,
      target: null,
    })
  ).data;
};
