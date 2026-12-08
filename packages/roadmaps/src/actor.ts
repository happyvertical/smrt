/**
 * The acting principal of a generated REST, MCP or CLI call.
 *
 * Identity comes only from the ambient request context, never from the call
 * body: the REST request principal first, then the tenancy context, then the
 * authenticated smrt-users session. The kind fails closed and follows the
 * same rule as the budget actions: a caller is a `person` only when its user
 * row is a person (`principalKind` empty) AND its profile resolves to a
 * non-bot type. A REST principal whose `callerKind` is set to anything but
 * `user` is an agent outright. A missing row or profile, a bot profile, a
 * service principal and every call with no human principal (MCP without a
 * session user) is an `agent`; agents can request sign-off but never confirm
 * it.
 *
 * In-process hosts that call `RoadmapService` directly pass the actor
 * themselves and must pass it truthfully.
 *
 * @packageDocumentation
 */

import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import { getRequestPrincipal } from '@happyvertical/smrt-core';
import {
  AGENT_PROFILE_TYPE_SLUG,
  ProfileCollection,
} from '@happyvertical/smrt-profiles';
import {
  getCurrentTenant,
  withSystemContext,
} from '@happyvertical/smrt-tenancy';
import {
  getCurrentSessionPermissionContext,
  UserCollection,
} from '@happyvertical/smrt-users';
import {
  type RoadmapActor,
  type RoadmapActorKind,
  RoadmapError,
} from './types.js';

/** Classify a user as a person or an agent (fail closed). */
export async function actorKindOf(
  userId: string,
  options: SmrtClassOptions,
): Promise<RoadmapActorKind> {
  try {
    const base = { db: options.db ?? options.persistence } as SmrtClassOptions;
    // The profile may sit outside the active tenant: read in system context.
    return await withSystemContext(async () => {
      const users = await UserCollection.create(base);
      const user = (await users.get({ id: userId })) as {
        principalKind?: string | null;
        profileId?: string | null;
      } | null;
      if (!user || user.principalKind || !user.profileId) return 'agent';
      const profiles = await ProfileCollection.create(base);
      const profile = await profiles.get({ id: user.profileId });
      if (!profile) return 'agent';
      const slug = await profile.getTypeSlug();
      return slug && slug !== AGENT_PROFILE_TYPE_SLUG ? 'person' : 'agent';
    });
  } catch {
    return 'agent';
  }
}

/** Resolve the ambient actor, or refuse (403) without tenant and user. */
export async function resolveAmbientActor(
  options: SmrtClassOptions,
): Promise<RoadmapActor> {
  const principal = getRequestPrincipal();
  const tenant = getCurrentTenant();
  const session = getCurrentSessionPermissionContext();
  const tenantId =
    principal?.tenantId ?? tenant?.tenantId ?? session?.tenantId ?? null;
  const userId = principal?.userId ?? tenant?.userId ?? session?.userId ?? null;
  if (!tenantId || !userId)
    throw new RoadmapError(
      'ROADMAP_FORBIDDEN',
      'Roadmap actions need a signed-in actor in a tenant.',
    );
  const notUser = principal?.callerKind && principal.callerKind !== 'user';
  const kind = notUser ? 'agent' : await actorKindOf(userId, options);
  return { tenantId, id: userId, kind };
}
