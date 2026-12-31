import { createSessionLayoutLoad } from '@happyvertical/smrt-app-runtime/sveltekit';
import type { ServerLoadEvent } from '@sveltejs/kit';
import { applicationTitle } from '#lib/application.js';
import { loadLanguageState } from '#lib/server/i18n.js';

const sessionLoad = createSessionLayoutLoad();

/** Page/data loads own locale state; API requests never build snapshots. */
export const load = async (
  event: Pick<
    ServerLoadEvent,
    'locals' | 'url' | 'request' | 'cookies' | 'depends'
  >,
) => ({
  ...sessionLoad(event),
  ...(await loadLanguageState(event)),
  productName:
    applicationTitle ?? (process.env.SMRT_APP_SHELL_NAME?.trim() || null),
});
