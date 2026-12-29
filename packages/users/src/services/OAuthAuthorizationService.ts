/** Session-backed consent and live authorization for the SDK OAuth server. */
import {
  type OAuthAuthorizationRequest,
  type OAuthAuthorizationServer,
  type OAuthConsentContext,
  type OAuthIdentityProvider,
  OAuthServerError,
} from '@happyvertical/auth/server';
import {
  isUniqueViolationError,
  type SmrtClassOptions,
} from '@happyvertical/smrt-core';
import type { JWTPayload } from 'jose';
import { UsersOAuthAuthorizationCollection } from '../collections/OAuthAuthorizationCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import type { UsersOAuthAuthorization } from '../models/OAuthAuthorization.js';
import {
  DurableOAuthConsent,
  type SmrtOAuthDurableAccess,
  type SmrtOAuthDurableAuthority,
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
/** Trusted host projection for binding an informed durable consent decision. */
export interface SmrtOAuthDurableConsentPreview
  extends SmrtOAuthDurableAuthority {
  authorityVersion: string;
  lifetimeSeconds: number;
}
export interface SmrtOAuthDurableApproval
  extends SmrtOAuthDurableConsentPreview {
  /** A server-generated random UUID that consumes a host decision once. */
  approvalId?: string;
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

const DURABLE_APPROVAL_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function durableConsentDenied(): OAuthServerError {
  return new OAuthServerError('access_denied', 'Authorization denied.', 403);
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
    const context = await this.sessions.loadSessionContextById(sessionId);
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

  private async checkDurableConsent(
    request: OAuthAuthorizationRequest,
    sessionId: string,
  ) {
    const { clientId, resource, scopes } = request;
    const policy = this.options.durableConsent;
    const lifetime = resource
      ? DurableOAuthConsent.allowedLifetime(policy, clientId, resource, scopes)
      : null;
    if (!this.durable || !policy || !resource || !lifetime)
      throw durableConsentDenied();

    const live = await this.durable.approve(policy, sessionId);
    if (!live) throw durableConsentDenied();

    const currentLifetime = DurableOAuthConsent.allowedLifetime(
      this.options.durableConsent,
      clientId,
      resource,
      scopes,
    );
    if (this.options.durableConsent !== policy || !currentLifetime)
      throw durableConsentDenied();
    const permissions = this.mappedPermissions(scopes, live.permissions);
    if (!permissions) throw durableConsentDenied();

    return {
      preview: {
        ...live.binding,
        authorityVersion: live.version,
        lifetimeSeconds: Math.min(lifetime, currentLifetime),
      },
      permissions,
      resource,
    };
  }

  /** Check that the exact parsed request can receive durable consent. */
  async previewDurableConsent(
    request: OAuthAuthorizationRequest,
    sessionId: string,
  ): Promise<SmrtOAuthDurableConsentPreview> {
    return (await this.checkDurableConsent(request, sessionId)).preview;
  }

  /**
   * Trusted host entry point after explicit informed durable consent.
   * Pass the exact previewed request and binding to reject changed authority.
   */
  async approveDurable(
    server: OAuthAuthorizationServer,
    request: OAuthAuthorizationRequest,
    sessionId: string,
    expected?: SmrtOAuthDurableApproval,
  ) {
    const { preview, permissions, resource } = await this.checkDurableConsent(
      request,
      sessionId,
    );
    const {
      subject,
      tenantId,
      membershipId,
      authorityVersion,
      lifetimeSeconds,
    } = preview;
    const approvalId = expected?.approvalId;
    if (
      expected &&
      (expected.subject !== subject ||
        expected.tenantId !== tenantId ||
        expected.membershipId !== membershipId ||
        expected.authorityVersion !== authorityVersion ||
        expected.lifetimeSeconds !== lifetimeSeconds ||
        (approvalId !== undefined && !DURABLE_APPROVAL_ID.test(approvalId)))
    )
      throw durableConsentDenied();

    const row = await this.grants
      .create({
        ...(approvalId === undefined ? {} : { id: approvalId }),
        subject,
        sessionId: '',
        clientId: request.clientId,
        tenantId,
        scopes: JSON.stringify(request.scopes),
        permissionCeiling: JSON.stringify([
          ...new Set(permissions.flatMap(([, slugs]) => slugs)),
        ]),
        resource,
        durableMembershipId: membershipId,
        durableAuthorityVersion: authorityVersion,
        durableExpiresAt: new Date(Date.now() + lifetimeSeconds * 1000),
        durableScopePermissions: JSON.stringify(
          Object.fromEntries(permissions),
        ),
        _insertOnly: true,
      })
      .catch((error: unknown) => {
        if (approvalId !== undefined && isUniqueViolationError(error))
          throw durableConsentDenied();
        throw error;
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
