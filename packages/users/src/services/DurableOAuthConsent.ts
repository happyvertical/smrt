import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { PermissionResolver } from './PermissionResolver.js';

const INTERACTIVE_AUTH_METHODS = new Set([
  'password',
  'passkey',
  'oidc',
  'magic-link',
]);
const MAX_LIFETIME_SECONDS = 30 * 24 * 60 * 60;

export interface SmrtOAuthDurableAuthority {
  subject: string;
  tenantId: string;
  membershipId: string;
}

export interface SmrtOAuthDurableConsentPolicy {
  /** Each entry pins one exact client, resource and set of requested scopes. */
  allowedGrants: readonly {
    clientId: string;
    resource: string;
    scopes: readonly string[];
  }[];
  /** Absolute lifetime from consent, in seconds (1 through 30 days). */
  lifetimeSeconds: number;
  /** Live generation for this binding. A missing or unavailable value denies. */
  resolveAuthorityVersion: (
    authority: SmrtOAuthDurableAuthority,
  ) => string | null | Promise<string | null>;
}

/** Live tenant authority, bounded by the consent and the verified token's scopes. */
export interface SmrtOAuthDurableAccess {
  grantId: string;
  subject: string;
  tenantId: string;
  clientId: string;
  resource: string;
  scopes: string[];
  permissions: string[];
  expiresAt: Date;
}

export class DurableOAuthConsent {
  private constructor(
    private readonly users: UserCollection,
    private readonly tenants: TenantCollection,
    private readonly memberships: MembershipCollection,
    private readonly resolver: PermissionResolver,
    private readonly sessions: SessionCollection,
  ) {}

  static async create(options: SmrtClassOptions): Promise<DurableOAuthConsent> {
    return new DurableOAuthConsent(
      await UserCollection.create(options),
      await TenantCollection.create(options),
      await MembershipCollection.create(options),
      await PermissionResolver.create(options, { ancestorReadPolicy: null }),
      await SessionCollection.create(options),
    );
  }

  static allowedLifetime(
    policy: SmrtOAuthDurableConsentPolicy | undefined,
    clientId: string,
    resource: string,
    scopes: readonly string[],
  ): number | null {
    if (
      !policy ||
      typeof policy.resolveAuthorityVersion !== 'function' ||
      !Array.isArray(policy.allowedGrants) ||
      !Number.isInteger(policy.lifetimeSeconds) ||
      policy.lifetimeSeconds < 1 ||
      policy.lifetimeSeconds > MAX_LIFETIME_SECONDS ||
      !clientId ||
      !resource ||
      scopes.length === 0 ||
      new Set(scopes).size !== scopes.length
    )
      return null;

    return policy.allowedGrants.some(
      (entry) =>
        entry?.clientId === clientId &&
        entry.resource === resource &&
        Array.isArray(entry.scopes) &&
        entry.scopes.length === scopes.length &&
        scopes.every((scope) => entry.scopes.includes(scope)),
    )
      ? policy.lifetimeSeconds
      : null;
  }

  private static async version(
    policy: SmrtOAuthDurableConsentPolicy,
    authority: SmrtOAuthDurableAuthority,
  ): Promise<string | null> {
    try {
      const version = await policy.resolveAuthorityVersion({ ...authority });
      return typeof version === 'string' && version.trim().length > 0
        ? version
        : null;
    } catch {
      return null;
    }
  }

  private async activeMembership(binding: SmrtOAuthDurableAuthority) {
    const { subject, tenantId, membershipId } = binding;
    const [user, tenant, membership] = await Promise.all([
      this.users.get(subject),
      this.tenants.get(tenantId),
      this.memberships.findByUserAndTenant(subject, tenantId),
    ]);
    return user?.isActive() &&
      user.canHoldSession() &&
      tenant?.isActive() &&
      membership?.id === membershipId &&
      membership.userId === subject &&
      membership.tenantId === tenantId &&
      membership.isActive()
      ? membership
      : null;
  }

  private async interactiveSession(sessionId: string) {
    const session = await this.sessions.findValidSession(sessionId);
    if (
      !session?.tenantId ||
      !session.authMethod ||
      !INTERACTIVE_AUTH_METHODS.has(session.authMethod) ||
      session.isLayered() ||
      session.getPermissionCeiling() !== null
    )
      return null;
    return { subject: session.userId, tenantId: session.tenantId };
  }

  async approve(policy: SmrtOAuthDurableConsentPolicy, sessionId: string) {
    const interactive = await this.interactiveSession(sessionId);
    if (!interactive) return null;
    const { subject, tenantId } = interactive;
    const membership = await this.memberships.findByUserAndTenant(
      subject,
      tenantId,
    );
    if (!membership?.id || !membership.isActive()) return null;

    const binding = { subject, tenantId, membershipId: membership.id };
    const live = await this.authorization(policy, binding);
    if (!live) return null;
    const current = await this.interactiveSession(sessionId);
    if (current?.subject !== subject || current.tenantId !== tenantId)
      return null;
    return { binding, ...live };
  }

  async authorization(
    policy: SmrtOAuthDurableConsentPolicy,
    binding: SmrtOAuthDurableAuthority,
    expectedVersion?: string,
  ): Promise<{ version: string; permissions: Set<string> } | null> {
    const membership = await this.activeMembership(binding);
    if (!membership) return null;
    const version = await DurableOAuthConsent.version(policy, binding);
    if (
      !version ||
      (expectedVersion !== undefined && version !== expectedVersion)
    )
      return null;

    const result = await this.resolver.resolvePermissions(
      binding.subject,
      binding.tenantId,
      { membership },
    );
    if (
      result.membershipId !== binding.membershipId ||
      result.inheritedFromTenantId !== null ||
      (await DurableOAuthConsent.version(policy, binding)) !== version
    )
      return null;

    const current = await this.activeMembership(binding);
    if (!current || current.roleId !== membership.roleId) return null;
    return { version, permissions: result.permissions };
  }
}
