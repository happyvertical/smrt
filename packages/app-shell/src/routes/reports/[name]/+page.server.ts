import { error } from '@sveltejs/kit';
import { callerOf, loadError } from '#lib/server/http.js';
import { ApiError, api } from '#lib/ui/api.js';
import { DEPENDS } from '#lib/ui/events.js';
import { needOwner } from '#lib/ui/load.js';
import { reportApi } from '#lib/ui/reports.js';
import type { AppReportResult } from '#lib/ui/types.js';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async (event) => {
  await callerOf(event).catch(loadError);
  const { parent, params, fetch, depends } = event;
  depends(DEPENDS.shell, DEPENDS.records);
  const description = needOwner((await parent()).description);
  const report = Object.hasOwn(description.reports ?? {}, params.name)
    ? description.reports?.[params.name]
    : undefined;
  if (!report) error(404, 'This report is no longer available.');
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
      error(e.status, 'Sign in as the owner to see this report.');
    problem =
      e instanceof ApiError
        ? e.message
        : 'This report could not run. Try again.';
  }
  return {
    name: params.name,
    report,
    result,
    problem,
    target: description.mode,
  };
};
