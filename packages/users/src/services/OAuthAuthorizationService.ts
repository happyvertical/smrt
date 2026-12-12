/** Session-backed consent and live authorization for the SDK OAuth server. */
import {
  type OAuthAuthorizationRequest,
  type OAuthAuthorizationServer,
  type OAuthConsentContext,
  type OAuthIdentityProvider,
  OAuthServerError,
} from '@happyvertical/auth/server';
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import type { JWTPayload } from 'jose';
import { UsersOAuthAuthorizationCollection } from '../collections/OAuthAuthorizationCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import type { UsersOAuthAuthorization } from '../models/OAuthAuthorization.js';
import {
  DurableOAuthConsent,
  type SmrtOAuthDurableAccess,
  type SmrtOAuthDurableConsentPolicy,
} from './DurableOAuthConsent.js';
import { SMRT_OAUTH_GRANT_CLAIM } from './OAuthAuthorizationStorage.js';
import { withOAuthTransaction } from './oauth-transaction.js';
import { type SessionContext, SessionService } from './SessionService.js';

export type {
  SmrtOAuthDurableAccess,
  SmrtOAuthDurableAuthority,
  SmrtOAuthDurableConsentPolicy,
} from './DurableOAuthConsent.js';

/** Every scope needs an explicit permission mapping; empty mappings allow any live session. */
export interface SmrtOAuthAuthorizationServiceOptions extends SmrtClassOptions {
  scopePermissions: Readonly<Record<string, readonly string[]>>;
  /**
   * Default `false`: consent grants the requested scopes the user holds
   * (requested ∩ held) and refuses only when none remain. `true` restores
   * all-or-nothing consent: a request for any scope the user cannot hold is
   * refused with `access_denied`.
   */
  refuseUnheldScopes?: boolean;
  durableConsent?: SmrtOAuthDurableConsentPolicy;
}
/** What consent would grant for a request: the requested scopes the user holds. */
export interface SmrtOAuthConsentScopes {
  requested: string[];
  granted: string[];
}
/** Safe account-settings projection; excludes session credentials and token hashes. */
export interface SmrtOAuthGrantSummary {
  id: string;
  clientId: string;
  tenantId: string | null;
  scopes: string[];
  resource: string | null;
  createdAt: Date | null;
  revokedAt: Date | null;
  durableExpiresAt?: Date;
}

/** Live authorization for session-bound consent and opt-in durable tenant consent. */
export class SmrtOAuthAuthorizationService {
  private constructor(
    private readonly options: SmrtOAuthAuthorizationServiceOptions,
    private readonly sessions: SessionService,
    private readonly grants: UsersOAuthAuthorizationCollection,
    private readonly durable: DurableOAuthConsent | null,
  ) {}
  static async create(
    options: SmrtOAuthAuthorizationServiceOptions,
  ): Promise<SmrtOAuthAuthorizationService> {
    const sessions = await SessionService.create({
      ...options,
      autoExtend: false,
    });
    return new SmrtOAuthAuthorizationService(
      options,
      sessions,
      await UsersOAuthAuthorizationCollection.create({
        db: sessions.getDatabase(),
      }),
      options.durableConsent
        ? await DurableOAuthConsent.create({ db: sessions.getDatabase() })
        : null,
    );
  }
  /** Suitable for createAuthorizationServer({ identity: service.identity }). */
  readonly identity: OAuthIdentityProvider & {
    revalidateConsent: (
      context: OAuthConsentContext,
      grant: {
        clientId: string;
        subject: string;
        tenantId?: string;
        scopes: readonly string[];
        resource?: string;
      },
    ) => Promise<OAuthConsentContext | null>;
  } = {
    refreshConsent: (context, grant) => this.revalidateConsent(context, grant),
    revalidateConsent: (context, grant) =>
      this.revalidateConsent(context, grant),
  };
  private async liveSession(sessionId: string): Promise<SessionContext | null> {
    const context = await this.sessions.loadSessionContext(sessionId);
    if (!context) return null;
    if (context.tenantId) {
      if (!context.tenantAuthorization?.membershipId) return null;
      const tenant = await (
        await TenantCollection.create({ db: this.sessions.getDatabase() })
      ).get(context.tenantId);
      if (!tenant?.isActive()) return null;
    }
    return context;
  }
  private permits(context: SessionContext, scopes: readonly string[]): boolean {
    return scopes.every(
      (scope) =>
        Object.hasOwn(this.options.scopePermissions, scope) &&
        this.options.scopePermissions[scope].every((permission) =>
          context.permissions.includes(permission),
        ),
    );
  }
  /**
   * Requested scopes the session may be granted: those whose mapped permissions
   * it holds (unmapped scopes never), or all-or-nothing with `refuseUnheldScopes`.
   */
  private grantable(
    context: SessionContext,
    requested: readonly string[],
  ): string[] {
    const held = requested.filter((scope) => this.permits(context, [scope]));
    return this.options.refuseUnheldScopes && held.length !== requested.length
      ? []
      : held;
  }
  private isDurableClient(clientId: string): boolean {
    const allowed = this.options.durableConsent?.allowedGrants;
    return (
      Array.isArray(allowed) &&
      allowed.some((grant) => grant?.clientId === clientId)
    );
  }

  private async sessionConsent(
    request: OAuthAuthorizationRequest,
    sessionId: string,
  ) {
    if (this.isDurableClient(request.clientId))
      throw new OAuthServerError('access_denied', 'Authorization denied.', 403);
    const context = await this.liveSession(sessionId);
    if (this.isDurableClient(request.clientId))
      throw new OAuthServerError('access_denied', 'Authorization denied.', 403);
    return context;
  }
  /**
   * The scopes consent would grant, for the host's consent screen. Throws
   * `access_denied` for a dead session or when nothing can be granted.
   */
  async consentScopes(
    request: OAuthAuthorizationRequest,
    sessionId: string,
  ): Promise<SmrtOAuthConsentScopes> {
    const context = await this.sessionConsent(request, sessionId);
    if (!context)
      throw new OAuthServerError('access_denied', 'Sign in required.', 401);
    const granted = this.grantable(context, request.scopes);
    if (granted.length === 0)
      throw new OAuthServerError('access_denied', 'Authorization denied.', 403);
    return { requested: [...request.scopes], granted };
  }
  /**
   * Call only after an explicit user consent action; the session is loaded
   * again. Grants requested ∩ held, so the stored grant, the code, the tokens
   * and the token response `scope` (RFC 6749 §3.3) carry only the narrowed set.
   */
  async approve(
    server: OAuthAuthorizationServer,
    request: OAuthAuthorizationRequest,
    sessionId: string,
  ) {
    const context = await this.sessionConsent(request, sessionId);
    const scopes = context ? this.grantable(context, request.scopes) : [];
    if (!context || scopes.length === 0)
      throw new OAuthServerError('access_denied', 'Authorization denied.', 403);
    const row = await this.grants.create({
      subject: context.user.id as string,
      sessionId,
      clientId: request.clientId,
      tenantId: context.tenantId,
      scopes: JSON.stringify(scopes),
      permissionCeiling: JSON.stringify(context.permissions),
      resource: request.resource ?? null,
      revokedAt: null,
      _insertOnly: true,
    });
    return this.issueApproval(server, { ...request, scopes }, row);
  }

  /**
   * Trusted host entry point after explicit informed durable consent.
   * The generic SvelteKit consent handler continues to call approve().
   */
  async approveDurable(
    server: OAuthAuthorizationServer,
    request: OAuthAuthorizationRequest,
    sessionId: string,
  ) {
    const denied = () =>
      new OAuthServerError('access_denied', 'Authorization denied.', 403);
    const { clientId, resource, scopes } = request;
    const policy = this.options.durableConsent;
    const lifetime = resource
      ? DurableOAuthConsent.allowedLifetime(policy, clientId, resource, scopes)
      : null;
    if (!this.durable || !policy || !resource || !lifetime) throw denied();

    const live = await this.durable.approve(policy, sessionId);
    if (!live) throw denied();
    const { binding } = live;

    const currentLifetime = DurableOAuthConsent.allowedLifetime(
      this.options.durableConsent,
      clientId,
      resource,
      scopes,
    );
    if (this.options.durableConsent !== policy || !currentLifetime)
      throw denied();
    const permissions = this.mappedPermissions(scopes, live.permissions);
    if (!permissions) throw denied();

    const row = await this.grants.create({
      subject: binding.subject,
      sessionId: '',
      clientId,
      tenantId: binding.tenantId,
      scopes: JSON.stringify(scopes),
      permissionCeiling: JSON.stringify([
        ...new Set(permissions.flatMap(([, slugs]) => slugs)),
      ]),
      resource,
      durableMembershipId: binding.membershipId,
      durableAuthorityVersion: live.version,
      durableExpiresAt: new Date(
        Date.now() + Math.min(lifetime, currentLifetime) * 1000,
      ),
      durableScopePermissions: JSON.stringify(Object.fromEntries(permissions)),
      _insertOnly: true,
    });
    return this.issueApproval(server, request, row);
  }

  private mappedPermissions(
    scopes: readonly string[],
    live: ReadonlySet<string>,
    grant?: UsersOAuthAuthorization,
  ): [string, readonly string[]][] | null {
    const mapped: [string, readonly string[]][] = [];
    const ceiling = new Set(grant?.getPermissionCeiling());
    for (const scope of scopes) {
      if (!Object.hasOwn(this.options.scopePermissions, scope)) return null;
      const permissions = this.options.scopePermissions[scope];
      if (
        !Array.isArray(permissions) ||
        !permissions.every((permission) => live.has(permission))
      )
        return null;
      if (grant) {
        const snapshot = grant.getDurableScopePermissions(scope);
        if (
          !snapshot ||
          permissions.some(
            (permission) =>
              !snapshot.includes(permission) || !ceiling.has(permission),
          )
        )
          return null;
      }
      mapped.push([scope, permissions]);
    }
    return mapped;
  }

  private async issueApproval(
    server: OAuthAuthorizationServer,
    request: OAuthAuthorizationRequest,
    row: UsersOAuthAuthorization,
  ) {
    await row.save();
    try {
      return await server.approve(request, {
        subject: row.subject,
        ...(row.tenantId ? { tenantId: row.tenantId } : {}),
        claims: { [SMRT_OAUTH_GRANT_CLAIM]: row.id as string },
      });
    } catch (error) {
      await this.revokeOwned(row.subject, row.id as string);
      throw error;
    }
  }

  private async resolve(
    grantId: unknown,
    subject: unknown,
    tenantId: unknown,
    clientId: unknown,
    scopes: readonly string[],
    resource?: unknown,
  ): Promise<SessionContext | null> {
    if (
      typeof grantId !== 'string' ||
      typeof subject !== 'string' ||
      typeof clientId !== 'string' ||
      this.isDurableClient(clientId)
    )
      return null;
    const grant = await this.grants.get(grantId);
    if (
      !grant ||
      grant.revokedAt ||
      grant.hasDurableAuthority() ||
      grant.subject !== subject ||
      grant.clientId !== clientId ||
      (grant.tenantId ?? undefined) !== (tenantId ?? undefined) ||
      (grant.resource && grant.resource !== resource) ||
      scopes.some((scope) => !grant.getScopes().includes(scope))
    )
      return null;
    const context = await this.liveSession(grant.sessionId);
    if (
      !context ||
      context.user.id !== grant.subject ||
      context.tenantId !== grant.tenantId ||
      !this.permits(context, scopes) ||
      scopes.some((scope) =>
        this.options.scopePermissions[scope]?.some(
          (permission) => !grant.getPermissionCeiling().includes(permission),
        ),
      )
    )
      return null;
    // Authorization mutations racing the session load must not return a stale grant.
    const current = await this.grants.get(grantId);
    if (!current || current.revokedAt || this.isDurableClient(clientId))
      return null;
    const allowed = new Set(
      scopes.flatMap((scope) => this.options.scopePermissions[scope] ?? []),
    );
    const permissions = context.permissions.filter((permission) =>
      allowed.has(permission),
    );
    return { ...context, permissions, permissionCeiling: permissions };
  }
  private async resolveDurable(
    grantId: unknown,
    subject: unknown,
    tenantId: unknown,
    clientId: unknown,
    scopes: readonly string[],
    resource: unknown,
  ): Promise<SmrtOAuthDurableAccess | null> {
    const policy = this.options.durableConsent;
    if (
      !this.durable ||
      !policy ||
      typeof grantId !== 'string' ||
      typeof subject !== 'string' ||
      typeof tenantId !== 'string' ||
      !tenantId ||
      typeof clientId !== 'string' ||
      typeof resource !== 'string' ||
      scopes.length === 0
    )
      return null;

    const grant = await this.grants.get(grantId);
    if (
      !grant ||
      grant.revokedAt ||
      grant.subject !== subject ||
      grant.tenantId !== tenantId ||
      grant.clientId !== clientId ||
      grant.resource !== resource ||
      !grant.durableMembershipId ||
      !grant.durableAuthorityVersion ||
      !this.durableExpiry(grant)
    )
      return null;
    const grantedScopes = grant.getScopes();
    if (scopes.some((scope) => !grantedScopes.includes(scope))) return null;

    const live = await this.durable.authorization(
      policy,
      { subject, tenantId, membershipId: grant.durableMembershipId },
      grant.durableAuthorityVersion,
    );
    if (!live) return null;

    // A revoke during the live authority reads must invalidate this decision.
    const current = await this.grants.get(grantId);
    if (
      !current ||
      current.revokedAt ||
      current.subject !== subject ||
      current.tenantId !== tenantId ||
      current.clientId !== clientId ||
      current.resource !== resource ||
      current.durableAuthorityVersion !== live.version ||
      current.durableMembershipId !== grant.durableMembershipId ||
      this.options.durableConsent !== policy
    )
      return null;
    const expiresAt = this.durableExpiry(current);
    const mapped = this.mappedPermissions(scopes, live.permissions, current);
    if (!expiresAt || !mapped) return null;

    return {
      grantId,
      subject,
      tenantId,
      clientId,
      resource,
      scopes: [...scopes],
      permissions: [...new Set(mapped.flatMap(([, slugs]) => slugs))],
      expiresAt,
    };
  }

  private durableExpiry(grant: UsersOAuthAuthorization): Date | null {
    if (
      !grant.resource ||
      !grant.durableExpiresAt ||
      !(grant.durableExpiresAt.getTime() > Date.now()) ||
      !DurableOAuthConsent.allowedLifetime(
        this.options.durableConsent,
        grant.clientId,
        grant.resource,
        grant.getScopes(),
      )
    )
      return null;
    return grant.durableExpiresAt;
  }

  private async revalidateConsent(
    context: OAuthConsentContext,
    grant: {
      clientId: string;
      subject: string;
      tenantId?: string;
      scopes: readonly string[];
      resource?: string;
    },
  ): Promise<OAuthConsentContext | null> {
    const live = await this.resolve(
      context.claims?.[SMRT_OAUTH_GRANT_CLAIM],
      grant.subject,
      grant.tenantId,
      grant.clientId,
      grant.scopes,
      grant.resource,
    );
    if (
      context.subject !== grant.subject ||
      context.tenantId !== grant.tenantId
    )
      return null;
    if (live) return context;
    const durable = await this.resolveDurable(
      context.claims?.[SMRT_OAUTH_GRANT_CLAIM],
      grant.subject,
      grant.tenantId,
      grant.clientId,
      grant.scopes,
      grant.resource,
    );
    return durable ? context : null;
  }
  /** Call after SDK signature/audience/revocation verification, never on decoded-only JWTs. */
  async validateAccessTokenClaims(
    payload: JWTPayload,
  ): Promise<SessionContext | null> {
    if (typeof payload.scope !== 'string') return null;
    return this.resolve(
      payload[SMRT_OAUTH_GRANT_CLAIM],
      payload.sub,
      payload.tenant_id,
      payload.client_id,
      payload.scope.split(' ').filter(Boolean),
      payload.aud,
    );
  }
  /** Call only with claims from SDK signature/audience/revocation verification. */
  async validateDurableAccessTokenClaims(
    payload: JWTPayload,
  ): Promise<SmrtOAuthDurableAccess | null> {
    if (typeof payload.scope !== 'string') return null;
    return this.resolveDurable(
      payload[SMRT_OAUTH_GRANT_CLAIM],
      payload.sub,
      payload.tenant_id,
      payload.client_id,
      payload.scope.split(' ').filter(Boolean),
      payload.aud,
    );
  }

  /** Lists only the current authenticated user's consent decisions. */
  async listGrants(sessionId: string): Promise<SmrtOAuthGrantSummary[]> {
    const context = await this.liveSession(sessionId);
    if (!context)
      throw new OAuthServerError('access_denied', 'Sign in required.', 401);
    const result = await this.sessions
      .getDatabase()
      .query(
        'SELECT id FROM users_oauth_authorizations WHERE subject = ? ORDER BY created_at DESC',
        context.user.id,
      );
    const grants: SmrtOAuthGrantSummary[] = [];
    for (const row of result.rows) {
      const grant = await this.grants.get(String(row.id));
      if (grant) grants.push(this.summary(grant));
    }
    return grants;
  }
  /** Revocation is idempotent and confined to the authenticated subject. */
  async revokeGrant(sessionId: string, grantId: string): Promise<boolean> {
    const context = await this.liveSession(sessionId);
    if (!context)
      throw new OAuthServerError('access_denied', 'Sign in required.', 401);
    return this.revokeOwned(context.user.id as string, grantId);
  }
  private async revokeOwned(
    subject: string,
    grantId: string,
  ): Promise<boolean> {
    const db = this.sessions.getDatabase();
    if (!db.transaction)
      throw new Error('OAuth revocation requires transaction support.');
    return withOAuthTransaction(db, async (db) => {
      const now = new Date().toISOString();
      const locked = await db.query(
        'UPDATE users_oauth_authorizations SET revoked_at = ?, updated_at = ? WHERE id = ? AND subject = ?',
        now,
        now,
        grantId,
        subject,
      );
      if (locked.rowCount !== 1) return false;
      await db.query(
        'UPDATE users_oauth_authorization_codes SET consumed_at = ? WHERE authorization_id = ? AND consumed_at IS NULL',
        now,
        grantId,
      );
      await db.query(
        'UPDATE users_oauth_refresh_families SET revoked_at = ? WHERE authorization_id = ?',
        now,
        grantId,
      );
      await db.query(
        'UPDATE users_oauth_refresh_grants SET revoked_at = ? WHERE authorization_id = ?',
        now,
        grantId,
      );
      return true;
    });
  }
  private summary(grant: UsersOAuthAuthorization): SmrtOAuthGrantSummary {
    return {
      id: grant.id as string,
      clientId: grant.clientId,
      tenantId: grant.tenantId,
      scopes: grant.getScopes(),
      resource: grant.resource,
      createdAt: grant.created_at ?? null,
      revokedAt: grant.revokedAt,
      ...(grant.durableExpiresAt
        ? { durableExpiresAt: grant.durableExpiresAt }
        : {}),
    };
  }
}
