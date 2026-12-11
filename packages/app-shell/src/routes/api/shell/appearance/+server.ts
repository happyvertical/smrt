/**
 * The owner's look. Owner only.
 *
 * `GET` -> { preset, colorScheme, palette?, saved }. `PUT` { theme?, colorScheme? }
 * with a registered theme preset and/or
 * light / dark / system -> the saved look.
 */
import { appearanceRoutes } from '#lib/server/appearance.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
  appearanceRoutes.state(event as never);

export const PUT: RequestHandler = (event) =>
  appearanceRoutes.save(event as never);
