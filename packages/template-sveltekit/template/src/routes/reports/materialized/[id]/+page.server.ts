import {
  assertMaterializedReportRead,
  findMaterializedReportHost,
} from '@happyvertical/smrt-reports';
import { error } from '@sveltejs/kit';
import { templateText } from '#lib/i18n/messages.js';
import { materializedReportHosts } from '#lib/server/materialized-reports.js';
import type { PageServerLoad } from './$types';

function pageValue(
  value: string | null,
  fallback: number,
  maximum: number,
  invalidPage: string,
): number {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) error(400, invalidPage);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > maximum)
    error(400, invalidPage);
  return parsed;
}

export const load: PageServerLoad = async ({ locals, params, url, parent }) => {
  const { i18n } = await parent();
  const invalidPage = templateText(i18n, 'app.reports.invalidPage');
  if (!locals.user?.id || !locals.tenantId)
    error(401, templateText(i18n, 'app.settings.signInRequired'));
  const host = findMaterializedReportHost(materializedReportHosts, params.id);
  if (!host) error(404, templateText(i18n, 'app.reports.notFound'));
  const context = {
    userId: locals.user.id,
    tenantId: locals.tenantId,
    permissions: locals.permissions ?? [],
  };
  try {
    assertMaterializedReportRead(host, context);
  } catch {
    error(403, templateText(i18n, 'app.reports.unavailable'));
  }
  const descriptor = await host.descriptor(context);
  const offset = pageValue(
    url.searchParams.get('offset'),
    0,
    100_000,
    invalidPage,
  );
  const limit = pageValue(url.searchParams.get('limit'), 50, 100, invalidPage);
  if (limit < 1) error(400, invalidPage);
  const result = await host.query(context, {
    version: 1,
    requestId: `materialized:${host.id}`,
    mode: 'rows',
    projection: [
      descriptor.identityField,
      ...descriptor.dataTable.columns.map((column) => column.id),
    ],
    page: { kind: 'offset', offset, limit },
  });
  if (result.page?.kind !== 'offset' || result.total.kind === 'unavailable')
    error(500, templateText(i18n, 'app.reports.pageUnavailable'));
  return {
    hostId: host.id,
    drilldownColumnIds: host.drilldownColumnIds,
    page: {
      descriptor,
      rows: result.rows,
      totalRows: result.total.value,
      offset: result.page.offset,
      limit: result.page.limit,
    },
  };
};
