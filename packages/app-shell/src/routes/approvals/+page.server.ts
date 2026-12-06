import { loadError, ownerOf } from '#lib/server/http.js';
import { DEPENDS } from '#lib/ui/events.js';
import { load as loadApi, needOwner } from '#lib/ui/load.js';
import type { ApprovalView } from '#lib/ui/types.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  const { parent, depends, fetch } = event;
  depends(DEPENDS.approvals);
  const description = needOwner((await parent()).description);
  const { approvals } = await loadApi<{ approvals: ApprovalView[] }>(
    fetch,
    '/api/shell/approvals',
    'live',
  );
  return { approvals };
};
