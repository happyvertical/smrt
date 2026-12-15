import { host } from '#lib/server/smrt.js';
import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async ({ locals, parent, url }) => {
  if (!locals.user) redirect(303, '/setup');
  const data = await parent();
  const workbook = url.searchParams.get('workbook');
  const returnToWorkbook = host.workbookImport && workbook && /^[\w-]{1,128}$/.test(workbook)
    ? '/workbook?upload=' + encodeURIComponent(workbook)
    : null;
  if (
    data.onboarding?.completed &&
    !data.onboarding.rerunning &&
    url.searchParams.get('restart') !== '1'
  )
    redirect(303, returnToWorkbook ?? '/');
  return {
    onboarding: data.onboarding,
    workbookHref: host.workbookImport ? returnToWorkbook ?? '/workbook' : null,
  };
};
