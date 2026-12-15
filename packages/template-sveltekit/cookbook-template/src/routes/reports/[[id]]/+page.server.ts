import { host } from '#lib/server/smrt.js';
import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params }) => {
  const allowed = await host.recipeSurfaces?.allowed(locals);
  if (!allowed?.['reports.runtime']?.includes('run')) error(404);
  return { reportId: params.id ?? null };
};
