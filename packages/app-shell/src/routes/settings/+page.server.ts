// Phone access is the desktop's own; the hosted app does not list it.
import { shellProfile } from '#lib/server/host.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => ({
  phoneAccess: (await shellProfile()) === 'local',
});
