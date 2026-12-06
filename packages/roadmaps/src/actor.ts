/**
 * The acting principal of a generated REST, MCP or CLI call.
 *
 * Identity comes only from the ambient request context, never from the call
 * body: the REST request principal first, then the tenancy context. The kind
 * fails closed. A caller is a `person` only when the host proved it: a REST
 * principal whose `callerKind` is `user`, or a tenancy context whose
 * `metadata.actorKind` is `person`. Everything else, including every MCP call
 * the host has not marked, is an `agent`, and agents can request sign-off but
 * never confirm it.
 *
 * @packageDocumentation
 */

import { getRequestPrincipal } from '@happyvertical/smrt-core';
import { getCurrentTenant } from '@happyvertical/smrt-tenancy';
import { type RoadmapActor, RoadmapError } from './types.js';

/** Resolve the ambient actor, or refuse (403) without tenant and user. */
export function resolveAmbientActor(): RoadmapActor {
  const principal = getRequestPrincipal();
  const tenant = getCurrentTenant();
  const tenantId = principal?.tenantId ?? tenant?.tenantId ?? null;
  const userId = principal?.userId ?? tenant?.userId ?? null;
  if (!tenantId || !userId)
    throw new RoadmapError(
      'ROADMAP_FORBIDDEN',
      'Roadmap actions need a signed-in actor in a tenant.',
    );
  const proved = principal
    ? principal.callerKind === 'user'
    : tenant?.metadata?.actorKind === 'person';
  return { tenantId, id: userId, kind: proved ? 'person' : 'agent' };
}
