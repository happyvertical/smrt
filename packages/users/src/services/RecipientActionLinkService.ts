import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { usesPostgresDialect } from '@happyvertical/smrt-core';
import {
  CanonicalPersonProfileError,
  normalizeIdentityEmail,
} from '@happyvertical/smrt-profiles';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { isTransactionHandle } from '@happyvertical/sql/query';
import {
  requireExistingOwnedPerson,
  UserCollection,
} from '../collections/UserCollection.js';
import { TenantStatus } from '../types/index.js';

const TABLE = 'users_recipient_action_links';
const TOKEN_PATTERN = /^ral1_[A-Za-z0-9_-]{43}$/u;
const UUID_PATTERN =
  /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/u;
const HOUR = 3600;

/** Exact scope supplied independently by the host at every entry point. */
export interface RecipientActionScope {
  readonly tenantId: string;
  readonly userId: string;
  readonly profileId: string;
  readonly email: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly contextKey: string;
  readonly version: string;
}

/** A read action can be inspected but never redeemed as a mutation. */
export interface RecipientLinkAction {
  readonly action: string;
  readonly mode: 'read' | 'mutation';
}

/** Trusted callback context; the host must enforce current resource authority. */
export interface RecipientActionAuthorization {
  readonly db: DatabaseInterface;
  readonly scope: RecipientActionScope;
  readonly action: RecipientLinkAction;
}

/** The issuer principal must come from verified host context. */
export interface RecipientIssuerAuthorization
  extends RecipientActionAuthorization {
  readonly actorId: string;
  readonly purpose: 'issue' | 'revoke';
}

/** Receipt checks may need to distinguish a change committed by this request. */
export interface RecipientAccessAuthorization
  extends RecipientActionAuthorization {
  readonly purpose: 'inspect' | 'redeem' | 'receipt';
  readonly requestId?: string;
}

/** Host keys are trusted and both authorization callbacks are mandatory. */
export interface RecipientActionLinkOptions {
  readonly db: DatabaseInterface;
  readonly authorizeIssuer: (
    input: RecipientIssuerAuthorization,
  ) => Promise<boolean>;
  readonly authorizeRecipient: (
    input: RecipientAccessAuthorization,
  ) => Promise<boolean>;
}

/** Issue a bounded list of named actions and an explicit expiry in seconds. */
export interface IssueRecipientActionLinkInput {
  readonly actorId: string;
  readonly scope: RecipientActionScope;
  readonly actions: readonly RecipientLinkAction[];
  readonly expiresInSeconds: number;
}

/** Independent expected binding; never derive it by parsing a bearer proof. */
export interface RecipientActionLinkInput {
  readonly token: string;
  readonly scope: RecipientActionScope;
  readonly action: string;
}

/** Same request ID must represent the identical, canonical host mutation. */
export interface RecipientActionRequest extends RecipientActionLinkInput {
  readonly requestId: string;
}

/** Stable acknowledgment only. Domain-specific results stay with the host. */
export interface RecipientActionReceipt {
  readonly linkId: string;
  readonly action: string;
  readonly requestId: string;
  readonly redeemedAt: Date;
}

/** A mutation receives the exact savepoint-bound database executor. */
export type RecipientActionMutation = (
  context: RecipientActionAuthorization & { readonly requestId: string },
) => Promise<void>;

/** Safe, uniform refusal without token, scope or identity details. */
export class RecipientActionLinkError extends Error {
  readonly status = 403;
  constructor() {
    super('Recipient action link unavailable');
    this.name = 'RecipientActionLinkError';
  }
}

type Row = Record<string, unknown>;
const deny = (): never => {
  throw new RecipientActionLinkError();
};
const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
function key(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 512 &&
    value === value.trim()
  );
}
function uuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}
function scopeOf(scope: RecipientActionScope): RecipientActionScope {
  if (
    !scope ||
    !uuid(scope.userId) ||
    !uuid(scope.profileId) ||
    !uuid(scope.tenantId) ||
    !key(scope.email) ||
    !key(scope.resourceType) ||
    !key(scope.resourceId) ||
    !key(scope.contextKey) ||
    !key(scope.version)
  )
    return deny();
  return Object.freeze({
    tenantId: scope.tenantId,
    userId: scope.userId,
    profileId: scope.profileId,
    email: normalizeIdentityEmail(scope.email),
    resourceType: scope.resourceType,
    resourceId: scope.resourceId,
    contextKey: scope.contextKey,
    version: scope.version,
  });
}
function actionsOf(
  actions: readonly RecipientLinkAction[],
): readonly RecipientLinkAction[] {
  if (!Array.isArray(actions) || actions.length === 0 || actions.length > 32)
    return deny();
  const names = new Set<string>();
  return Object.freeze(
    actions.map((action) => {
      if (
        !action ||
        !key(action.action) ||
        !['read', 'mutation'].includes(action.mode) ||
        names.has(action.action)
      )
        return deny();
      names.add(action.action);
      return Object.freeze({ action: action.action, mode: action.mode });
    }),
  );
}
function storedActions(row: Row): readonly RecipientLinkAction[] {
  if (typeof row.actions_json !== 'string') return deny();
  try {
    return actionsOf(JSON.parse(row.actions_json));
  } catch {
    return deny();
  }
}
function storedScope(row: Row): RecipientActionScope {
  return scopeOf({
    tenantId: row.tenant_id,
    userId: row.user_id,
    profileId: row.profile_id,
    email: row.email,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    contextKey: row.context_key,
    version: row.version,
  } as RecipientActionScope);
}
function sameScope(a: RecipientActionScope, b: RecipientActionScope): boolean {
  return (
    a.tenantId === b.tenantId &&
    a.userId === b.userId &&
    a.profileId === b.profileId &&
    a.email === b.email &&
    a.resourceType === b.resourceType &&
    a.resourceId === b.resourceId &&
    a.contextKey === b.contextKey &&
    a.version === b.version
  );
}
function date(value: unknown): Date {
  if (!(value instanceof Date) && typeof value !== 'string') return deny();
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return deny();
  return parsed;
}
function live(row: Row): boolean {
  return row.revoked_at === null && date(row.expires_at).getTime() > Date.now();
}

/**
 * Existing-recipient capability service. It never creates identity, grants or
 * sessions. Writes require a caller transaction and run inside a savepoint.
 * Host authorization is mandatory, executes against the same executor, and
 * must lock/check the current share and resource when authorizing a mutation.
 */
export class RecipientActionLinkService {
  private readonly options: RecipientActionLinkOptions;

  constructor(options: RecipientActionLinkOptions) {
    if (
      !options?.db ||
      typeof options.authorizeIssuer !== 'function' ||
      typeof options.authorizeRecipient !== 'function'
    )
      throw new RecipientActionLinkError();
    this.options = { ...options };
  }

  /** Mint a random proof. Deliver only after the caller commits. */
  async issue(
    input: IssueRecipientActionLinkInput,
  ): Promise<{ linkId: string; token: string; expiresAt: Date }> {
    const scope = scopeOf(input?.scope);
    const actions = actionsOf(input?.actions);
    const { actorId, expiresInSeconds } = input;
    if (
      !key(actorId) ||
      !Number.isSafeInteger(expiresInSeconds) ||
      expiresInSeconds < 1 ||
      expiresInSeconds > 7 * 24 * HOUR
    )
      return deny();
    return this.write(async (db) => {
      await this.requireRecipient(db, scope, true);
      await this.requireIssuer(db, 'issue', actorId, scope, actions);
      const linkId = randomUUID();
      const token = `ral1_${randomBytes(32).toString('base64url')}`;
      const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);
      const now = new Date().toISOString();
      await db.query(
        `INSERT INTO ${TABLE} (id, slug, token_digest, issuer_id, tenant_id,
        user_id, profile_id, email, resource_type, resource_id, context_key, version,
        actions_json, expires_at, revoked_at, redeemed_at, receipt_action, receipt_request_digest,
        created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, '', '', ?, ?)`,
        linkId,
        linkId,
        digest(token),
        actorId,
        scope.tenantId,
        scope.userId,
        scope.profileId,
        scope.email,
        scope.resourceType,
        scope.resourceId,
        scope.contextKey,
        scope.version,
        JSON.stringify(actions),
        expiresAt.toISOString(),
        now,
        now,
      );
      return { linkId, token, expiresAt };
    });
  }

  /** Read-only check, suitable for a preview or GET. Never claims a mutation. */
  async inspect(
    input: RecipientActionLinkInput,
  ): Promise<RecipientActionScope> {
    const { row, context } = await this.resolve(
      this.options.db,
      input,
      'inspect',
    );
    if (row.redeemed_at !== null || !live(row)) return deny();
    return context.scope;
  }

  /** Atomically claim one deliberate mutation along with the host's database writes. */
  async redeem(
    input: RecipientActionRequest,
    mutate: RecipientActionMutation,
  ): Promise<RecipientActionReceipt> {
    if (!key(input?.requestId) || typeof mutate !== 'function') return deny();
    const requestId = input.requestId;
    return this.write(async (db) => {
      const { row, context } = await this.resolve(
        db,
        input,
        'redeem',
        requestId,
        true,
      );
      if (row.redeemed_at !== null || context.action.mode !== 'mutation')
        return deny();
      const redeemedAt = new Date();
      const stamp = redeemedAt.toISOString();
      const claimed = await db.query(
        `UPDATE ${TABLE}
        SET redeemed_at = ?, receipt_action = ?, receipt_request_digest = ?, updated_at = ?
        WHERE id = ? AND revoked_at IS NULL AND redeemed_at IS NULL AND expires_at > ?`,
        stamp,
        context.action.action,
        digest(requestId),
        stamp,
        row.id,
        stamp,
      );
      if (claimed.rowCount !== 1 || !uuid(row.id)) return deny();
      await mutate(Object.freeze({ ...context, requestId }));
      return {
        linkId: row.id,
        action: context.action.action,
        requestId,
        redeemedAt,
      };
    });
  }

  /** Reauthorize and read a committed acknowledgment without re-running the mutation. */
  async receipt(
    input: RecipientActionRequest,
  ): Promise<RecipientActionReceipt> {
    if (!key(input?.requestId)) return deny();
    const requestId = input.requestId;
    const { row, context } = await this.resolve(
      this.options.db,
      input,
      'receipt',
      requestId,
    );
    if (
      !uuid(row.id) ||
      !live(row) ||
      row.redeemed_at === null ||
      context.action.mode !== 'mutation' ||
      row.receipt_action !== context.action.action ||
      row.receipt_request_digest !== digest(requestId)
    )
      return deny();
    return {
      linkId: row.id,
      action: context.action.action,
      requestId,
      redeemedAt: date(row.redeemed_at),
    };
  }

  /** Revoke a link only through a live authorized issuer in the exact scope. */
  async revoke(input: {
    actorId: string;
    linkId: string;
    scope: RecipientActionScope;
  }): Promise<void> {
    const scope = scopeOf(input?.scope);
    if (!key(input.actorId) || !uuid(input.linkId)) return deny();
    return this.write(async (db) => {
      const row = await this.find(db, 'id', input.linkId, true);
      if (!sameScope(scope, storedScope(row))) return deny();
      await this.requireRecipient(db, scope, true);
      await this.requireIssuer(
        db,
        'revoke',
        input.actorId,
        scope,
        storedActions(row),
      );
      if (row.revoked_at !== null) return;
      const stamp = new Date().toISOString();
      const changed = await db.query(
        `UPDATE ${TABLE} SET revoked_at = ?, updated_at = ? WHERE id = ? AND revoked_at IS NULL`,
        stamp,
        stamp,
        row.id,
      );
      if (changed.rowCount !== 1) return deny();
    });
  }

  private async write<T>(
    operation: (db: DatabaseInterface) => Promise<T>,
  ): Promise<T> {
    const { db } = this.options;
    if (
      !isTransactionHandle(db) ||
      !db.transaction ||
      !['node-sqlite', 'libsql', 'postgres'].includes(db.engine ?? '')
    )
      throw new Error(
        'Recipient action writes require a SQLite or PostgreSQL caller transaction with savepoints',
      );
    return await db.transaction(operation);
  }

  private async find(
    db: DatabaseInterface,
    column: 'id' | 'token_digest',
    value: string,
    lock: boolean,
  ): Promise<Row> {
    const result = await db.query(
      `SELECT * FROM ${TABLE} WHERE ${column} = ?${lock && usesPostgresDialect(db) ? ' FOR UPDATE' : ''}`,
      value,
    );
    if (result.rows.length !== 1) return deny();
    return result.rows[0];
  }

  private async resolve(
    db: DatabaseInterface,
    input: RecipientActionLinkInput,
    purpose: RecipientAccessAuthorization['purpose'],
    requestId?: string,
    lock = false,
  ) {
    const scope = scopeOf(input?.scope);
    if (
      typeof input.token !== 'string' ||
      !TOKEN_PATTERN.test(input.token) ||
      !key(input.action)
    )
      return deny();
    const actionName = input.action;
    const row = await this.find(db, 'token_digest', digest(input.token), lock);
    if (!live(row) || !sameScope(scope, storedScope(row))) return deny();
    const action = storedActions(row).find(
      (entry) => entry.action === actionName,
    );
    if (!action) return deny();
    await this.requireRecipient(db, scope, lock);
    const context = Object.freeze({ db, action, scope });
    if (
      (await this.options.authorizeRecipient(
        Object.freeze({ ...context, purpose, requestId }),
      )) !== true
    )
      return deny();
    return { row, context };
  }

  private async requireRecipient(
    db: DatabaseInterface,
    scope: RecipientActionScope,
    lock: boolean,
  ): Promise<void> {
    await withSystemContext(async () => {
      const tenant = await db.query(
        `SELECT status FROM tenants WHERE id = ?${lock && usesPostgresDialect(db) ? ' FOR UPDATE' : ''}`,
        scope.tenantId,
      );
      if (
        tenant.rows.length !== 1 ||
        tenant.rows[0].status !== TenantStatus.ACTIVE
      )
        return deny();
      try {
        const profile = await requireExistingOwnedPerson(
          db,
          scope.userId,
          lock,
        );
        if (profile.tenantId && profile.tenantId !== scope.tenantId) {
          const ownerTenant = await db.query(
            `SELECT status FROM tenants WHERE id = ?${lock && usesPostgresDialect(db) ? ' FOR UPDATE' : ''}`,
            profile.tenantId,
          );
          if (
            ownerTenant.rows.length !== 1 ||
            ownerTenant.rows[0].status !== TenantStatus.ACTIVE
          )
            return deny();
        }
        const user = await (await UserCollection.create({ db })).get(
          { id: scope.userId },
          { cache: false },
        );
        if (
          !user?.canHoldSession() ||
          user.profileId !== scope.profileId ||
          profile.id !== scope.profileId ||
          normalizeIdentityEmail(user.email) !== scope.email
        )
          return deny();
      } catch (error) {
        if (error instanceof CanonicalPersonProfileError) return deny();
        throw error;
      }
    });
  }

  private async requireIssuer(
    db: DatabaseInterface,
    purpose: RecipientIssuerAuthorization['purpose'],
    actorId: string,
    scope: RecipientActionScope,
    actions: readonly RecipientLinkAction[],
  ): Promise<void> {
    for (const action of actions) {
      if (
        (await this.options.authorizeIssuer(
          Object.freeze({ db, purpose, actorId, scope, action }),
        )) !== true
      )
        return deny();
    }
  }
}
