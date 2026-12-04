import {
  createOwnerSetupPage,
  DEFAULT_OWNER_SETUP_MESSAGES,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import type { RequestEvent } from '@sveltejs/kit';
import { error } from '@sveltejs/kit';
import { isDesktopWrapper } from '#lib/server/desktop.js';
import { shellProfile } from '#lib/server/host.js';
import { type NativePresentationEvent, nativeText } from '#lib/server/http.js';
import { runtime } from '#lib/server/smrt.js';

/**
 * Local-profile, loopback-only, single-use owner bootstrap for terminal use
 * (`smrt app setup` / `open` / `recover`). The runtime removes the hand-off
 * files once the claim commits. Under the desktop wrapper the owner link signs
 * the person in, so this page never sends them to a terminal command.
 */
const desktop = isDesktopWrapper();

const desktopMessages = {
  setup_invalid:
    'This sign-in link is no longer valid. Quit and reopen the app.',
  setup_conflict:
    'A workspace for this app already exists. Quit and reopen the app.',
};
const page = createOwnerSetupPage(runtime, { messages: desktopMessages });

/** The local owner bootstrap does not exist in the cloud profile: a 404. */
async function localOnly(event: NativePresentationEvent): Promise<void> {
  if ((await shellProfile()) !== 'local')
    error(404, await nativeText(event, 'app_shell.native.setup.not_found'));
}

export const actions = {
  default: async (event: RequestEvent) => {
    await localOnly(event);
    if (desktop) return page.actions.default(event);
    const messages = { ...DEFAULT_OWNER_SETUP_MESSAGES };
    for (const code of Object.keys(messages) as (keyof typeof messages)[]) {
      messages[code] = await nativeText(
        event,
        `app_shell.native.setup.${code}`,
      );
    }
    return createOwnerSetupPage(runtime, { messages }).actions.default(event);
  },
};

export const load = async (event: RequestEvent) => {
  await localOnly(event);
  return { ...(await page.load(event)), desktop };
};
