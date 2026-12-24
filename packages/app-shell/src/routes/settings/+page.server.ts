// Phone access and backup are the desktop's own; the hosted app lists neither.
import { shellProfile } from '#lib/server/host.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
  const local = (await shellProfile()) === 'local';
  return { phoneAccess: local, backup: local };
};
