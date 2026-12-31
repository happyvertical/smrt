import { error, type RequestHandler } from '@sveltejs/kit';
import { host } from '#lib/server/smrt.js';

export const POST: RequestHandler = (event) => {
  if (!host.recipeSurfaces) error(404);
  return host.recipeSurfaces.setup(event);
};
