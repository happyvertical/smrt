import { host } from '#lib/server/smrt.js';
import { error, type RequestHandler } from '@sveltejs/kit';

export const POST: RequestHandler = (event) => {
  if (!host.recipeSurfaces) error(404);
  return host.recipeSurfaces.setup(event);
};
