/** Composition of tenant operation permissions with exact resource grants. @packageDocumentation */
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import { ResourceGrantCollection } from '../collections/ResourceGrantCollection.js';
import type {
  ResourceGrant,
  ResourceGrantEffect,
} from '../models/ResourceGrant.js';
import { withoutListBounds } from './authorization-read-options.js';
import {
  assertOperationPermission,
  type OperationPermissionOptions,
} from './OperationPermissionService.js';
import { getCurrentSessionPermissionContext } from './SessionPermissionContext.js';

export const MAX_RESOURCE_GRANT_DELEGATION_DEPTH = 8;
export interface ResourceIdentity {
  tenantId: string;
  resourceType: string;
  resourceId: string;
}
export type ResourceIdentityVerifier = (
  resource: ResourceIdentity,
) => Promise<boolean> | boolean;
export interface ResourceGrantDecision {
  allowed: boolean;
  reason:
    | 'tenant_permission_denied'
    | 'resource_not_verified'
    | 'resource_grant_denied'
    | 'resource_grant_missing'
    | 'resource_grant_allowed';
  grant?: ResourceGrant;
  /** Set when the tenant permission could not be resolved, so was denied. */
  error?: unknown;
}
export interface ResourceOperationPermissionOptions
  extends OperationPermissionOptions {
  resource: ResourceIdentity;
  verifyResource: ResourceIdentityVerifier;
}
/** Input to {@link checkResourceOperationPermissions}. */
export interface ResourceOperationPermissionsOptions
  extends OperationPermissionOptions {
  /** All of one tenant and one resource type. */
  resources: readonly ResourceIdentity[];
  verifyResource: ResourceIdentityVerifier;
}
export interface CreateResourceGrantOptions extends SmrtClassOptions {
  actor: Omit<OperationPermissionOptions, 'collection' | 'action'> & {
    collection: OperationPermissionOptions['collection'];
    action: string;
  };
  authorization: ResourceOperationPermissionOptions;
  grant: ResourceIdentity & {
    userId: string;
    permission: string;
    effect?: ResourceGrantEffect;
    canDelegate?: boolean;
    parentGrantId?: string | null;
  };
}
export interface RevokeResourceGrantOptions {
  actor: OperationPermissionOptions;
  verifyResource: ResourceIdentityVerifier;
}

/**
 * Public resource gate. It always verifies application ownership first and
 * requires the existing tenant/catalog operation permission before an exact
 * resource decision can allow. Applications own resource lookup; SMRT never
 * guesses that a project id belongs to a tenant.
 */
export async function checkResourceOperationPermission(
  options: ResourceOperationPermissionOptions,
): Promise<ResourceGrantDecision> {
  const { resource, ...rest } = options;
  const [decision] = await checkResourceOperationPermissions({
    ...rest,
    resources: [resource],
  });
  return decision;
}

/**
 * {@link checkResourceOperationPermission} for several resources of one tenant
 * and type: one decision each, in order. The tenant permission is resolved
 * once and the grants are read together, so the number of queries does not
 * follow the number of resources.
 */
export async function checkResourceOperationPermissions(
  options: ResourceOperationPermissionsOptions,
): Promise<ResourceGrantDecision[]> {
  const { resources, verifyResource, ...operation } = options;
  if (resources.length === 0) return [];
  const [{ tenantId, resourceType }] = resources;
  if (
    resources.some(
      (resource) =>
        resource.tenantId !== tenantId ||
        resource.resourceType !== resourceType,
    )
  )
    throw new Error('Resources must share one tenant and one type.');
  const verified: boolean[] = [];
  for (const resource of resources)
    verified.push(Boolean(await verifyResource(resource)));
  const decide = (
    reason: ResourceGrantDecision['reason'],
  ): ResourceGrantDecision[] =>
    verified.map((ok) => ({
      allowed: false,
      reason: ok ? reason : 'resource_not_verified',
    }));
  if (!verified.includes(true)) return decide('resource_not_verified');
  const tenant = await assertOperationPermission({
    ...operation,
    tenantId,
    onDeny: 'return',
  });
  if (!tenant.allowed || !tenant.permission)
    return decide('tenant_permission_denied').map((decision) =>
      tenant.reason === 'resolution_error'
        ? { ...decision, error: tenant.error }
        : decision,
    );
  const userId = options.userId ?? getCurrentSessionPermissionContext()?.userId;
  if (!userId) return decide('resource_grant_missing');
  // DENY wins only if every exact-tuple row is read: a list bound carried in
  // by the caller's options would drop a DENY past the bound while keeping a
  // GRANT, widening the decision (#3048).
  const collection = await ResourceGrantCollection.create(
    withoutListBounds(operation),
  );
  const active = await withActiveAncestors(
    collection,
    await collection.findForResources(
      tenantId,
      userId,
      resourceType,
      resources
        .filter((_, index) => verified[index])
        .map(({ resourceId }) => resourceId),
      tenant.permission,
    ),
  );
  return resources.map(({ resourceId }, index) => {
    if (!verified[index])
      return { allowed: false, reason: 'resource_not_verified' };
    const grants = active.filter((grant) => grant.resourceId === resourceId);
    const deny = grants.find((grant) => grant.effect === 'deny');
    if (deny)
      return { allowed: false, reason: 'resource_grant_denied', grant: deny };
    const grant = grants.find((candidate) => candidate.effect === 'grant');
    return grant
      ? { allowed: true, reason: 'resource_grant_allowed', grant }
      : { allowed: false, reason: 'resource_grant_missing' };
  });
}

/** Administration surface; generated ResourceGrant writes remain unavailable. */
export class ResourceGrantService {
  constructor(private readonly options: SmrtClassOptions) {}
  async create(input: CreateResourceGrantOptions): Promise<ResourceGrant> {
    const { authorization, grant } = input;
    if (!(await authorization.verifyResource(authorization.resource)))
      throw new Error('Resource identity was not verified.');
    // The caller selects an already catalogued administrative operation (for
    // example projects.manage). This makes bootstrap explicit and avoids an
    // impossible first-grant cycle.
    await assertOperationPermission({
      ...input.actor,
      ...this.options,
      tenantId: grant.tenantId,
      // Grant administration must never accept an actor-selected return-mode
      // denial: this mutation has no safe denied result to return.
      onDeny: 'throw',
    });
    if (
      authorization.resource.tenantId !== grant.tenantId ||
      authorization.resource.resourceType !== grant.resourceType ||
      authorization.resource.resourceId !== grant.resourceId
    )
      throw new Error('Grant must be authorized for its exact resource.');
    const collection = await ResourceGrantCollection.create(this.options);
    if (grant.parentGrantId)
      await this.assertDelegationParent(
        collection,
        input.actor.userId ?? '',
        grant,
      );
    const record = await collection.create({
      ...grant,
      effect: grant.effect ?? 'grant',
      canDelegate: grant.canDelegate ?? false,
    });
    await record.save();
    return record;
  }
  async revoke(
    grantId: string,
    options: RevokeResourceGrantOptions,
  ): Promise<void> {
    const collection = await ResourceGrantCollection.create(this.options);
    const grant = await collection.get({ id: grantId });
    if (!grant) throw new Error('Resource grant not found.');
    const resource = {
      tenantId: grant.tenantId ?? '',
      resourceType: grant.resourceType,
      resourceId: grant.resourceId,
    };
    if (!resource.tenantId || !(await options.verifyResource(resource)))
      throw new Error('Resource identity was not verified.');
    await assertOperationPermission({
      ...options.actor,
      ...this.options,
      tenantId: resource.tenantId,
      onDeny: 'throw',
    });
    grant.revokedAt = new Date().toISOString();
    await grant.save();
  }
  private async assertDelegationParent(
    collection: ResourceGrantCollection,
    actorUserId: string,
    grant: CreateResourceGrantOptions['grant'],
  ): Promise<void> {
    const parentGrantId = grant.parentGrantId;
    if (!parentGrantId) throw new Error('Delegation parent is required.');
    const parent = await collection.get({ id: parentGrantId });
    if (
      !parent ||
      !parent.isActive() ||
      !parent.canDelegate ||
      parent.effect !== 'grant' ||
      parent.userId !== actorUserId ||
      parent.tenantId !== grant.tenantId ||
      parent.resourceType !== grant.resourceType ||
      parent.resourceId !== grant.resourceId ||
      parent.permission !== grant.permission
    )
      throw new Error('Delegation parent does not cover this grant.');
    let depth = 1;
    let cursor: ResourceGrant | null = parent;
    const visited = new Set<string>();
    while (cursor?.parentGrantId) {
      if (
        !cursor.id ||
        visited.has(cursor.id) ||
        ++depth > MAX_RESOURCE_GRANT_DELEGATION_DEPTH
      )
        throw new Error('Invalid resource grant delegation chain.');
      visited.add(cursor.id);
      cursor = await collection.get({ id: cursor.parentGrantId });
      if (!cursor?.isActive())
        throw new Error('Delegation ancestor is revoked or missing.');
    }
  }
}

/**
 * The grants whose every ancestor is active: a child is never usable after any
 * ancestor is revoked or malformed. Each step reads one level of all chains.
 */
async function withActiveAncestors(
  collection: ResourceGrantCollection,
  grants: ResourceGrant[],
): Promise<ResourceGrant[]> {
  const active = new Set<ResourceGrant>();
  let chains = grants.map((grant) => ({
    grant,
    cursor: grant,
    visited: new Set<string>(),
  }));
  for (
    let depth = 0;
    chains.length && depth <= MAX_RESOURCE_GRANT_DELEGATION_DEPTH;
    depth++
  ) {
    const open = chains.filter(({ grant, cursor, visited }) => {
      if (!cursor.isActive() || !cursor.id || visited.has(cursor.id))
        return false;
      visited.add(cursor.id);
      if (!cursor.parentGrantId) active.add(grant);
      return Boolean(cursor.parentGrantId);
    });
    const parents = new Map(
      (
        await collection.findByIds(
          open.map(({ cursor }) => cursor.parentGrantId as string),
        )
      ).map((parent) => [parent.id, parent]),
    );
    // A non-root record with an unresolved parent is malformed. Do not turn
    // that lookup failure into a root grant, even if stale data bypassed the
    // database foreign-key constraint.
    chains = open.flatMap((chain) => {
      const cursor = parents.get(chain.cursor.parentGrantId as string);
      return cursor ? [{ ...chain, cursor }] : [];
    });
  }
  return grants.filter((grant) => active.has(grant));
}
