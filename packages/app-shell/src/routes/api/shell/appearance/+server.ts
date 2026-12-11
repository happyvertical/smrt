/**
 * The owner's look. Owner only.
 *
 * `GET` -> { preset, colorScheme, saved }. `PUT` { theme?, colorScheme? } with a
 * built-in theme preset (smrt, material, studio, glass, happyvertical) and/or
 * light / dark / system -> the saved look.
 */
import { appearanceRoutes } from '#lib/server/appearance.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
  appearanceRoutes.state(event as never);

export const PUT: RequestHandler = (event) =>
  appearanceRoutes.save(event as never);
