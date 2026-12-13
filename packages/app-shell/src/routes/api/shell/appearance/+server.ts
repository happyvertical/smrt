/**
 * The owner's look. Owner only.
 *
 * `GET` returns the resolved preset, scheme, saved palette and product palette.
 * `PUT` saves a registered theme, scheme or palette for the owner.
 */
import { appearanceRoutes } from '#lib/server/appearance.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
  appearanceRoutes.state(event as never);

export const PUT: RequestHandler = (event) =>
  appearanceRoutes.save(event as never);
