import { error } from '@sveltejs/kit';
import type { BackupState } from '#lib/server/backup.js';
import { shellProfile } from '#lib/server/host.js';
import { loadError, nativeText, ownerOf } from '#lib/server/http.js';
import { api } from '#lib/ui/api.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  // The hosted app's data is backed up by its operator.
  if ((await shellProfile()) !== 'local')
    error(404, await nativeText(event, 'app_shell.native.setup.not_found'));
  await ownerOf(event).catch((cause) => loadError(cause, event));
  // Never the recovery code: the page asks for it only to show it once.
  return (
    await api<BackupState>('/api/shell/backup', {
      fetch: event.fetch,
      target: null,
    })
  ).data;
};
