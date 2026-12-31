import { error, type RequestHandler } from '@sveltejs/kit';
import { host } from '#lib/server/smrt.js';

export const GET: RequestHandler = (event) => {
  if (!host.recipeSurfaces) error(404);
  return host.recipeSurfaces.approval(event);
};
export const POST = GET;
