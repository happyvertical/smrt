/**
 * UsersCliAuthRequestCollection — lookups for the device-code grant flow.
 *
 * @packageDocumentation
 */

import { isPostgresDatabase, SmrtCollection } from '@happyvertical/smrt-core';
import { UsersCliAuthRequest } from '../models/CliAuthRequest.js';
import {
  SESSION_DATA_KEYS,
  type Session,
  type SessionTtl,
} from '../models/Session.js';
import {
  DEVICE_ENROLLMENT_AUTH_METHOD,
  DEVICE_ENROLLMENT_MINT,
  type DeviceEnrollmentBinding,
  type DeviceEnrollmentScope,
  deviceEnrollmentId,
} from '../services/device-enrollment.js';
import {
  MembershipStatus,
  SessionStatus,
  TenantStatus,
  UserStatus,
} from '../types/index.js';
import { MembershipCollection } from './MembershipCollection.js';
import { SessionCollection } from './SessionCollection.js';
import { TenantCollection } from './TenantCollection.js';
import { UserCollection } from './UserCollection.js';

export interface ApprovePendingCliAuthRequestInput {
  /** Hard end of the session, when this approval has one. */
  absoluteExpiresAt?: Date;
  approvedBy: string;
  /** Renewal window of an approval that chose its own lifetime. */
  idleSeconds?: number;
  ipAddress?: string;
  /** Validated by the caller; written with the session row (#5927). */
  permissionCeiling?: string[];
  sessionTtlSeconds: SessionTtl;
  tenantId: string;
  userAgent?: string;
  userCode: string;
  userId: string;
}

export interface ApprovedCliAuthRequestSnapshot {
  deviceEnrollment: DeviceEnrollmentScope | null;
  approvedAt: Date;
  id: string;
  sessionId: string;
  tenantId: string;
  userId: string;
}

/** The one reply that carries the bearer of an approved request. */
export interface ConsumedCliAuthSession {
  sessionId: string;
  token: string;
}

interface ConsumedDeviceEnrollment extends ConsumedCliAuthSession {
  expiresAt: Date;
}

class CliAuthApprovalLostError extends Error {}

export class CliAuthEnrollmentAuthorityError extends Error {}

export interface CliAuthEnrollmentApproval {
  audience: string;
  browserSessionId: string;
  deviceId: string;
}

export function encodeEnrollmentIntent(
  audience: string,
  deviceId: string,
): string {
  return JSON.stringify([audience, deviceId]);
}

export function canApproveDeviceEnrollment(
  session: Session | null,
): session is Session {
  return !!(
    session?.tenantId &&
    !session.isLayered() &&
    session.getPermissionCeiling() === null &&
    ['oidc', 'magic-link', 'password', 'passkey'].includes(
      session.authMethod ?? '',
    )
  );
}

export class UsersCliAuthRequestCollection extends SmrtCollection<UsersCliAuthRequest> {
  static readonly _itemClass = UsersCliAuthRequest;

  /**
   * Atomically approve one pending request and create its session. The
   * session has no bearer yet: {@link consumeApprovedSession} issues it to the
   * device, so nothing the approver or the database holds can sign in.
   *
   * The session is created inside the same transaction as the conditional
   * pending-to-approved transition. If another approver wins, or persisting
   * the approval fails, throwing rolls the losing session back with the
   * request write so no orphan session can remain.
   */
  async approvePendingRequest(
    input: ApprovePendingCliAuthRequestInput,
    enrollment?: CliAuthEnrollmentApproval,
  ): Promise<ApprovedCliAuthRequestSnapshot | null> {
    const transaction = this.db.transaction?.bind(this.db);
    if (!transaction) {
      throw new Error(
        'Terminal approval requires database transaction support.',
      );
    }

    try {
      return await transaction(async (tx) => {
        const sessions = await SessionCollection.create({ db: tx });
        let binding: DeviceEnrollmentBinding | null = null;
        if (enrollment) {
          const browser = await sessions.findValidSession(
            enrollment.browserSessionId,
          );
          if (
            !canApproveDeviceEnrollment(browser) ||
            browser.userId !== input.userId ||
            browser.tenantId !== input.tenantId
          )
            throw new CliAuthEnrollmentAuthorityError();

          const memberships = await MembershipCollection.create({ db: tx });
          const users = await UserCollection.create({ db: tx });
          const tenants = await TenantCollection.create({ db: tx });
          const membership = await memberships.findByUserAndTenant(
            input.userId,
            input.tenantId,
          );
          const user = await users.get(input.userId);
          const tenant = await tenants.get(input.tenantId);
          if (
            !membership?.id ||
            !membership.isActive() ||
            !user?.isActive() ||
            !user.canHoldSession() ||
            !tenant?.isActive()
          ) {
            throw new CliAuthEnrollmentAuthorityError();
          }
          binding = {
            audience: enrollment.audience,
            deviceId: enrollment.deviceId,
            membershipId: membership.id,
            tenantId: input.tenantId,
            userId: input.userId,
          };
        }

        const session = await sessions.createPendingSession({
          [DEVICE_ENROLLMENT_MINT]: binding ?? undefined,
          authMethod: binding ? DEVICE_ENROLLMENT_AUTH_METHOD : 'terminal',
          data: binding
            ? undefined
            : {
                approvedBy: input.approvedBy,
                kind: 'terminal',
                ...(input.permissionCeiling === undefined
                  ? {}
                  : {
                      [SESSION_DATA_KEYS.permissionCeiling]:
                        input.permissionCeiling,
                    }),
                ...(input.idleSeconds === undefined
                  ? {}
                  : { [SESSION_DATA_KEYS.idleSeconds]: input.idleSeconds }),
                ...(input.absoluteExpiresAt === undefined
                  ? {}
                  : {
                      [SESSION_DATA_KEYS.absoluteExpiresAt]:
                        input.absoluteExpiresAt.toISOString(),
                    }),
              },
          ipAddress: input.ipAddress,
          tenantId: input.tenantId,
          ttl: input.sessionTtlSeconds,
          userAgent: input.userAgent,
          userId: input.userId,
        });
        const createdSessionId = session.id;
        if (!createdSessionId) {
          throw new Error('Terminal approval failed to mint a session.');
        }

        const approvedAt = new Date();
        const now = approvedAt.toISOString();
        // The transaction's final write also checks liveness, so an authority
        // change committed while minting the session cancels the whole approval.
        const guard =
          enrollment && binding
            ? {
                predicate: `enrollment_intent = ?
            AND EXISTS (SELECT 1 FROM sessions
              WHERE id = ? AND user_id = ? AND tenant_id = ?
                AND token_hash IS NOT NULL
                AND status = ? AND expires_at > ?)
            AND EXISTS (SELECT 1 FROM memberships
              WHERE id = ? AND user_id = ? AND tenant_id = ? AND status = ?)
            AND EXISTS (SELECT 1 FROM users
              WHERE id = ? AND status = ? AND principal_kind IS NULL)
            AND EXISTS (SELECT 1 FROM tenants WHERE id = ? AND status = ?)`,
                values: [
                  encodeEnrollmentIntent(
                    enrollment.audience,
                    enrollment.deviceId,
                  ),
                  enrollment.browserSessionId,
                  binding.userId,
                  binding.tenantId,
                  SessionStatus.ACTIVE,
                  now,
                  binding.membershipId,
                  binding.userId,
                  binding.tenantId,
                  MembershipStatus.ACTIVE,
                  binding.userId,
                  UserStatus.ACTIVE,
                  binding.tenantId,
                  TenantStatus.ACTIVE,
                ],
              }
            : { predicate: 'enrollment_intent IS NULL', values: [] };
        const approved = await tx.query(
          `UPDATE ${this.tableName}
           SET approved_at = ?, session_id = ?, status = 'approved',
               tenant_id = ?, user_id = ?, updated_at = ?
           WHERE user_code = ? AND status = 'pending' AND expires_at > ?
             AND ${guard.predicate}
           RETURNING id`,
          now,
          createdSessionId,
          input.tenantId,
          input.userId,
          now,
          input.userCode.trim().toUpperCase(),
          now,
          ...guard.values,
        );
        if (approved.rows?.length !== 1) {
          throw new CliAuthApprovalLostError();
        }
        const id = approved.rows[0]?.id;
        if (typeof id !== 'string') {
          throw new Error('Terminal approval did not return its request id.');
        }
        return {
          approvedAt,
          deviceEnrollment: binding
            ? { ...binding, enrollmentId: deviceEnrollmentId(createdSessionId) }
            : null,
          id,
          sessionId: createdSessionId,
          tenantId: input.tenantId,
          userId: input.userId,
        };
      });
    } catch (error) {
      if (error instanceof CliAuthApprovalLostError) return null;
      throw error;
    }
  }

  /**
   * Atomically consume the session attached to an approved request and issue
   * its bearer, returned here and nowhere else.
   *
   * The conditional update is the arbiter: concurrent exchangers may observe
   * the same candidate, but only one can change `approved` to `consumed` while
   * matching the same session id. The winning transaction clears the
   * reference and stores the new bearer's hash on the session. Restricted
   * exchanges also return the session's persisted expiry from the same update.
   * Null when the session ended before the exchange.
   */
  async consumeApprovedSession(
    deviceCodeHash: string,
    enrollmentIntent?: null,
  ): Promise<ConsumedCliAuthSession | null>;
  async consumeApprovedSession(
    deviceCodeHash: string,
    enrollmentIntent: string,
  ): Promise<ConsumedDeviceEnrollment | null>;
  async consumeApprovedSession(
    deviceCodeHash: string,
    enrollmentIntent: string | null = null,
  ): Promise<ConsumedCliAuthSession | ConsumedDeviceEnrollment | null> {
    const transaction = this.db.transaction?.bind(this.db);
    if (!transaction) {
      throw new Error(
        'Terminal device exchange requires database transaction support.',
      );
    }
    return transaction(async (tx) => {
      const scope =
        enrollmentIntent === null
          ? { predicate: 'enrollment_intent IS NULL', values: [] }
          : { predicate: 'enrollment_intent = ?', values: [enrollmentIntent] };
      const lock =
        enrollmentIntent !== null && isPostgresDatabase(tx)
          ? ' FOR UPDATE'
          : '';
      const selected = await tx.query(
        `SELECT id, session_id FROM ${this.tableName}
         WHERE device_code_hash = ? AND status = 'approved' AND session_id IS NOT NULL
           AND ${scope.predicate}
         LIMIT 1${lock}`,
        deviceCodeHash,
        ...scope.values,
      );
      const candidate = selected.rows?.[0];
      const id = typeof candidate?.id === 'string' ? candidate.id : null;
      const sessionId =
        typeof candidate?.session_id === 'string' ? candidate.session_id : null;
      if (!id || !sessionId) return null;

      // A PostgreSQL selector can wait for another writer. Take one cutoff
      // after that wait so both deadlines are checked at the same instant.
      const now = new Date().toISOString();
      const liveness =
        enrollmentIntent === null
          ? { predicate: '', values: [] }
          : {
              predicate: `AND expires_at > ? AND EXISTS (
                SELECT 1 FROM sessions
                WHERE sessions.id = ${this.tableName}.session_id
                  AND sessions.device_enrollment_binding IS NOT NULL
                  AND sessions.status = ?
                  AND sessions.expires_at > ?
              )`,
              values: [now, SessionStatus.ACTIVE, now],
            };
      const returning =
        enrollmentIntent === null
          ? 'id'
          : 'id, (SELECT expires_at FROM sessions WHERE sessions.id = ?) AS session_expires_at';
      const consumed = await tx.query(
        `UPDATE ${this.tableName}
         SET status = 'consumed', session_id = NULL, updated_at = ?
         WHERE id = ? AND status = 'approved' AND session_id = ?
           AND ${scope.predicate} ${liveness.predicate}
         RETURNING ${returning}`,
        now,
        id,
        sessionId,
        ...scope.values,
        ...liveness.values,
        ...(enrollmentIntent === null ? [] : [sessionId]),
      );
      if (consumed.rows?.length !== 1) return null;
      const sessions = await SessionCollection.create({ db: tx });
      const token = await sessions.issueToken(sessionId);
      if (!token) return null;
      if (enrollmentIntent === null) return { sessionId, token };

      const rawExpiry = consumed.rows[0]?.session_expires_at;
      const expiresAt =
        rawExpiry instanceof Date
          ? rawExpiry
          : new Date(typeof rawExpiry === 'string' ? rawExpiry : Number.NaN);
      if (!Number.isFinite(expiresAt.getTime())) {
        // Roll back consumption if the database cannot return a valid expiry.
        throw new Error(
          'Device enrollment exchange did not return a valid expiry.',
        );
      }
      return { sessionId, token, expiresAt };
    });
  }

  async expirePending(userCode: string): Promise<boolean> {
    const now = new Date().toISOString();
    const updated = await this.db.query(
      `UPDATE ${this.tableName}
       SET status = 'expired', updated_at = ?
       WHERE user_code = ? AND status = 'pending' AND expires_at <= ?
       RETURNING id`,
      now,
      userCode.trim().toUpperCase(),
      now,
    );
    return updated.rows?.length === 1;
  }

  /**
   * Look up a pending or completed request by the short user code shown in the CLI.
   */
  async findByUserCode(userCode: string): Promise<UsersCliAuthRequest | null> {
    const [request] = await this.list({
      limit: 1,
      where: { userCode: userCode.trim().toUpperCase() },
    });
    return request ?? null;
  }

  /**
   * Look up a request by the hash of its device code (the CLI's polling key).
   */
  async findByDeviceCodeHash(
    deviceCodeHash: string,
  ): Promise<UsersCliAuthRequest | null> {
    const [request] = await this.list({
      limit: 1,
      where: { deviceCodeHash },
    });
    return request ?? null;
  }

  /**
   * Delete expired pending, lazily-expired, or already-consumed requests.
   *
   * Scheduled by the framework retention sweep (#2375); `expiresAt` carries an
   * index for this predicate.
   *
   * @param options.dryRun - Count the requests the predicate selects without
   *   deleting them.
   * @returns Number of requests deleted (or, under `dryRun`, matched)
   */
  async deleteExpired(options: { dryRun?: boolean } = {}): Promise<number> {
    // One statement, for the same reason `SessionCollection.deleteExpired()`
    // is one (#1400): this runs unattended on the retention sweep's timer, and
    // a per-row delete that throws part-way leaves the rest of the expired
    // requests un-reaped. It also avoids hydrating every row just to delete it.
    const now = new Date().toISOString();
    const predicate = `(status IN ('pending', 'expired', 'consumed')
       OR (status = 'approved' AND enrollment_intent IS NOT NULL))
       AND expires_at < ?`;

    const counted = await this.db.query(
      `SELECT COUNT(*) AS total FROM ${this.tableName} WHERE ${predicate}`,
      now,
    );
    const total = Number(counted.rows?.[0]?.total ?? 0);
    if (!Number.isFinite(total) || total <= 0) return 0;

    if (!options.dryRun) {
      await this.db.query(
        `DELETE FROM ${this.tableName} WHERE ${predicate}`,
        now,
      );
    }

    return total;
  }
}

export { UsersCliAuthRequestCollection as CliAuthRequestCollection };
