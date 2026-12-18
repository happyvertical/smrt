import { json } from '@sveltejs/kit';
import { workerModeInfo } from '#lib/server/host.js';
import { runtime } from '#lib/server/smrt.js';

/**
 * Liveness; local responses add the identity `smrt app start` verifies. The
 * body also carries `workerMode` (`{ mode: 'bundle' | 'source', reason }`,
 * #6349): which worker the app threads boot from, additive for a wrapper's
 * launch smoke. It is liveness-grade (no paths, no versions), same as the rest.
 */
export const GET = async () =>
  json({ ...(await runtime.health()), workerMode: workerModeInfo() });
