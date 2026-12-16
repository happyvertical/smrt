import { host } from '#lib/server/smrt.js';
import { error, type RequestHandler } from '@sveltejs/kit';

export const GET: RequestHandler = (event) => {
  if (!host.recipeSurfaces) error(404);
  return host.recipeSurfaces.approval(event);
};
export const POST = GET;
