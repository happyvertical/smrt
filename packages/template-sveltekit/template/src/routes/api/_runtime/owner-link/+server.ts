import { createOwnerLinkHandler } from '@happyvertical/smrt-app-runtime/sveltekit';

import { runtime } from '#lib/server/smrt.js';

/**
 * Owner link for this device: the single-use sign-in link `smrt app recover`
 * prints, and the desktop wrapper's launch link. Refuses everything else.
 */
export const GET = createOwnerLinkHandler(runtime);
