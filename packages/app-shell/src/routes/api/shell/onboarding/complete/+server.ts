/**
 * `POST /api/shell/onboarding/complete` { start: 'fresh' | 'blank' } or
 * { start: 'template', attempt } after the exact Welcome card was applied.
 * Returns { onboarding }.
 * 409 until the assistant is ready; any other `start` is 400. Owner only.
 */
import { onboardingRoutes } from '#lib/server/onboarding.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) =>
  onboardingRoutes.complete(event as never);
