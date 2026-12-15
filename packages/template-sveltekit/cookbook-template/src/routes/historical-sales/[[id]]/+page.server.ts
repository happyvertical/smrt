import { host } from '#lib/server/smrt.js';
import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  const history = host.workbookImport;
  if (!history) error(404);
  const { id } = event.params;
  try {
    if (id) {
      const sale = await history.historyGet({ event, id });
      if (!sale) error(404);
      return { sale, listing: null };
    }
    const from = event.url.searchParams.get('from') || undefined;
    const to = event.url.searchParams.get('to') || undefined;
    const cursor = event.url.searchParams.get('cursor') || undefined;
    const [rows, report] = await Promise.all([
      history.historyList({ event, from, to, cursor }),
      from && to ? history.historyReport({ event, from, to }) : null,
    ]);
    const following = new URLSearchParams(event.url.searchParams);
    if (rows.nextCursor) following.set('cursor', rows.nextCursor);
    return {
      sale: null,
      listing: {
        sales: rows.sales,
        report,
        from,
        to,
        nextHref: rows.nextCursor ? '/historical-sales?' + following : null,
      },
    };
  } catch (cause) {
    if (cause instanceof OperationError) error(cause.status, cause.message);
    throw cause;
  }
};
