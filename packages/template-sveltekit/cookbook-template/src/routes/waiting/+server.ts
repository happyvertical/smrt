import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/** Questions are answered on Attention; the browser keeps any `#question-…`. */
export const GET: RequestHandler = ({ url }) =>
  redirect(308, `/attention${url.search}`);
