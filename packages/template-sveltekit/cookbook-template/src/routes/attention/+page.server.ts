import { error, redirect } from '@sveltejs/kit';
import { host } from '#lib/server/smrt.js';
import type { PageServerLoad } from './$types';

/**
 * The owner's queue. The host re-verifies the session principal as the
 * tenant's owner for every read; a source that fails comes back as
 * `unavailable`, never as an empty list.
 */
export const load: PageServerLoad = async (event) => {
  if (!event.locals.user) redirect(303, '/setup');
  event.depends('app:attention');
  try {
    const read = await host.attention.list(event);
    return {
      // The queue shows what each item is; the exact action stays on its own page.
      items: read.items.map((item) => ({
        ...item,
        data: { kind: item.data.kind },
      })),
      unavailable: read.unavailable,
    };
  } catch (cause) {
    const code = (cause as { code?: unknown } | null)?.code;
    if (code === 'unauthenticated') redirect(303, '/setup');
    if (code === 'forbidden') error(403);
    throw cause;
  }
};
