import { error } from '@sveltejs/kit';
import { host } from '#lib/server/smrt.js';
import { nativeReportRun } from '../../../lib/server/native-recipes.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params }) => {
  const allowed = await host.recipeSurfaces?.allowed(locals);
  if (
    !nativeReportRun ||
    !allowed?.[nativeReportRun.recipeId]?.includes(
      nativeReportRun.operation.name,
    )
  )
    error(404);
  return {
    reportId: params.id ?? null,
    runPath: `/api/recipes${nativeReportRun.operation.http.path}`,
  };
};
