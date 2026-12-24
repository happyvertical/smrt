import { error, redirect } from '@sveltejs/kit';
import { host } from '#lib/server/smrt.js';
import type { PageServerLoad } from './$types';

/**
 * Pending approvals, in full, for the owner only. The host re-verifies the
 * session principal as the tenant's owner for every read. Each approval
 * carries the revision the owner is shown: a decision names it, and is refused
 * when the request has since changed or was already decided.
 */
export const load: PageServerLoad = async (event) => {
  if (!event.locals.user) redirect(303, '/setup');
  event.depends('app:attention');
  try {
    const read = await host.attention.described(event);
    return {
      approvals: read.items.flatMap((item) =>
        item.data.kind === 'approval'
          ? [
              {
                id: item.data.approvalId,
                revision: item.data.revision,
                requester: item.data.requester,
                tool: item.data.tool,
                summary: item.title,
                details: item.data.details,
                args: item.data.args,
                expiresAt: item.data.expiresAt,
              },
            ]
          : [],
      ),
      unavailable: read.unavailable.includes('approvals'),
    };
  } catch (cause) {
    const code = (cause as { code?: unknown } | null)?.code;
    if (code === 'unauthenticated') redirect(303, '/setup');
    if (code === 'forbidden') error(403);
    throw cause;
  }
};
