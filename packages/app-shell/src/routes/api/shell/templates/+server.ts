/**
 * The template catalog. Owner only.
 *
 * `GET` -> { templates: [{ id, name, description, icon, source, models }] }.
 * `POST` { id } -> adds that template as one change waiting (check, then Apply).
 */
import { templateRoutes } from '#lib/server/template-routes.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
  templateRoutes.list(event as never);

export const POST: RequestHandler = (event) =>
  templateRoutes.add(event as never);
