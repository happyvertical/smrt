import { error } from '@sveltejs/kit';
import { callerOf, loadError, nativeText } from '#lib/server/http.js';
import { ApiError, api } from '#lib/ui/api.js';
import { DEPENDS } from '#lib/ui/events.js';
import { needOwner } from '#lib/ui/load.js';
import { reportApi } from '#lib/ui/reports.js';
import type { AppReportResult } from '#lib/ui/types.js';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async (event) => {
  await callerOf(event).catch((cause) => loadError(cause, event));
  const { parent, params, fetch, depends } = event;
  depends(DEPENDS.shell, DEPENDS.records);
  const description = needOwner((await parent()).description);
  const report = Object.hasOwn(description.reports ?? {}, params.name)
    ? description.reports?.[params.name]
    : undefined;
  if (!report)
    error(404, await nativeText(event, 'app_shell.native.report.missing'));
  let result: AppReportResult | null = null;
  let problem = '';
  try {
    result = (
      await api<AppReportResult>(reportApi(params.name), {
        fetch,
        target: description.mode,
      })
    ).data;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 401 || e.status === 403))
      error(
        e.status,
        await nativeText(event, 'app_shell.native.report.owner_required'),
      );
    problem =
      e instanceof ApiError
        ? e.message
        : await nativeText(event, 'app_shell.native.report.failed');
  }
  return {
    name: params.name,
    report,
    result,
    problem,
    target: description.mode,
  };
};
