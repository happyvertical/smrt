/**
 * Checked by `pnpm typecheck`, never run: SvelteKit's own functions fit
 * smrt-svelte's `PageActionKit` as they are (#6587). It lives here because
 * smrt-svelte does not depend on SvelteKit.
 */
import type {
  PageActionKit,
  PageActionResult,
} from '@happyvertical/smrt-svelte/web';
import type { ActionResult } from '$app/forms';
import { applyAction, deserialize } from '$app/forms';
import { goto, invalidateAll, refreshAll } from '$app/navigation';
import { page } from '$app/state';

export const kit: PageActionKit = {
  applyAction,
  deserialize,
  invalidateAll,
  goto,
  pageData: () => page.data,
};
export const refreshing: PageActionKit = { ...kit, invalidateAll: refreshAll };

// Both ways, so neither side can drift: a method signature would hide it.
export const fromKit = (result: ActionResult): PageActionResult => result;
export const toKit = (result: PageActionResult): ActionResult => result;
