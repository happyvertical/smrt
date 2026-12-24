import type { PhoneAccessState } from '@happyvertical/smrt-types';
import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  if (!event.locals.user) redirect(303, '/setup');
  const response = await event.fetch('/api/shell/phone-access');
  if (!response.ok) error(response.status, 'Unavailable');
  return { service: (await response.json()) as PhoneAccessState };
};
