import {
  isUniqueViolationError,
  ObjectRegistry,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { VerifiedSmsEndpointCollection } from '../collections/VerifiedSmsEndpointCollection.js';
import {
  assertNotificationMaintenanceHost,
  getCurrentTenant,
  withTenant,
} from '../host.js';
import {
  persistVerifiedSmsEndpoint,
  VerifiedSmsEndpoint,
} from '../models/VerifiedSmsEndpoint.js';

const E164 = /^\+[1-9]\d{1,14}$/u;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

interface Subject {
  tenantId: string;
  userId: string;
  profileId: string;
}

interface Binding extends Subject {
  channel: 'sms';
  destination: string;
  revision: string;
}

/** An exact pending SMS verification attempt. */
export interface VerifiedSmsEndpointAttempt extends Binding {
  expiresAt: Date;
}

/** The server-only destination authority returned after current verification. */
export interface VerifiedSmsDestination extends Binding {
  verifiedUntil: Date;
}

/** The particular destination approved by the host for a delivery tenant. */
export interface ResolveVerifiedSmsEndpoint extends Subject {
  deliveryTenantId: string;
  revision: string;
}

/** Server-installed proof and live resource authorization. */
export interface VerifiedSmsEndpointOptions<Evidence> {
  db: DatabaseInterface;
  /** Check opaque proof against the exact, server-loaded attempt. */
  verify(request: {
    attempt: VerifiedSmsEndpointAttempt;
    evidence: Evidence;
  }): boolean | Promise<boolean>;
  /** Authorize the actual recipient and resource in the active delivery tenant. */
  authorizeResolution(
    request: Readonly<ResolveVerifiedSmsEndpoint>,
  ): boolean | Promise<boolean>;
  attemptTtlMs?: number;
  verificationTtlMs?: number;
  now?: () => Date;
}

/** Safe refusal for an invalid, stale, unauthorized or conflicting binding. */
export class VerifiedSmsEndpointDeniedError extends Error {
  constructor() {
    super('SMS endpoint verification was refused.');
    this.name = 'VerifiedSmsEndpointDeniedError';
  }
}

function refuse(): never {
  throw new VerifiedSmsEndpointDeniedError();
}

function lifetime(value: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum)
    throw new Error('Invalid SMS endpoint verification lifetime.');
  return value;
}

/** Server-only authority for recipient SMS possession. Host consent stays independent. */
export class VerifiedSmsEndpointService<Evidence> {
  private readonly attemptTtlMs: number;
  private readonly verificationTtlMs: number;

  constructor(private readonly options: VerifiedSmsEndpointOptions<Evidence>) {
    this.attemptTtlMs = lifetime(
      options.attemptTtlMs ?? 5 * MINUTE,
      10 * MINUTE,
    );
    this.verificationTtlMs = lifetime(
      options.verificationTtlMs ?? 7 * DAY,
      30 * DAY,
    );
  }

  /** Start a fresh attempt for the signed-in tenant actor and invalidate any prior binding. */
  async begin(input: {
    destination: string;
  }): Promise<VerifiedSmsEndpointAttempt> {
    const subject = await this.actor();
    const destination =
      typeof input.destination === 'string' && input.destination.trim();
    if (!destination || !E164.test(destination)) return refuse();
    let endpoint = await this.find(subject);
    if (!endpoint) {
      endpoint = new (ObjectRegistry.resolveEffectiveConstructor(
        VerifiedSmsEndpoint,
      ))({ db: this.options.db });
      await endpoint.initialize();
      endpoint.tenantId = subject.tenantId;
      endpoint.userId = subject.userId;
      endpoint.requireInsertOnSave();
    }
    const revision = crypto.randomUUID();
    const expiresAt = new Date(this.time() + this.attemptTtlMs);
    Object.assign(endpoint, {
      profileId: subject.profileId,
      revision,
      pendingDestination: destination,
      attemptExpiresAt: expiresAt,
      verifiedDestination: null,
      verifiedUntil: null,
    });
    await this.persist(endpoint);
    return { ...subject, channel: 'sms', destination, revision, expiresAt };
  }

  /** Verify evidence for the current attempt and atomically consume it. */
  async confirm(input: {
    revision: string;
    evidence: Evidence;
  }): Promise<VerifiedSmsDestination> {
    const subject = await this.actor();
    const endpoint = await this.find(subject);
    const { revision } = input;
    if (
      !endpoint?.pendingDestination ||
      endpoint.profileId !== subject.profileId ||
      endpoint.revision !== revision ||
      !endpoint.attemptExpiresAt ||
      +endpoint.attemptExpiresAt <= this.time()
    )
      return refuse();
    const destination = endpoint.pendingDestination;
    const attempt: VerifiedSmsEndpointAttempt = {
      ...subject,
      channel: 'sms',
      destination,
      revision,
      expiresAt: new Date(endpoint.attemptExpiresAt),
    };
    if (!(await this.validProof(attempt, input.evidence))) return refuse();
    const current = await this.actor();
    const now = this.time();
    if (
      current.tenantId !== subject.tenantId ||
      current.userId !== subject.userId ||
      current.profileId !== subject.profileId ||
      +endpoint.attemptExpiresAt <= now
    )
      return refuse();

    const verifiedUntil = new Date(now + this.verificationTtlMs);
    Object.assign(endpoint, {
      pendingDestination: null,
      attemptExpiresAt: null,
      verifiedDestination: destination,
      verifiedUntil,
    });
    await this.persist(endpoint);
    return { ...subject, channel: 'sms', destination, revision, verifiedUntil };
  }

  /** Remove the signed-in actor's current claim and invalidate in-flight evidence. */
  async revoke(): Promise<void> {
    const actor = await this.actor();
    const endpoint = await this.find(actor);
    if (!endpoint?.pendingDestination && !endpoint?.verifiedDestination) return;
    Object.assign(endpoint, {
      revision: crypto.randomUUID(),
      pendingDestination: null,
      attemptExpiresAt: null,
      verifiedDestination: null,
      verifiedUntil: null,
    });
    await this.persist(endpoint);
  }

  /** Read only an exact, still-verified destination after host authorization. */
  async resolve(
    input: ResolveVerifiedSmsEndpoint,
  ): Promise<VerifiedSmsDestination | null> {
    assertNotificationMaintenanceHost();
    const context = getCurrentTenant();
    const request = Object.freeze({ ...input });
    if (
      !context ||
      context.superAdminBypass ||
      context.tenantId !== request.deliveryTenantId
    )
      return null;
    if (!(await this.canResolve(request))) return null;
    return withTenant({ tenantId: request.tenantId }, async () => {
      const users = await this.users();
      if (
        !(await users.matchesOwnedPersonForTenant(
          request.userId,
          request.profileId,
          request.tenantId,
        ))
      )
        return null;
      const endpoint = await this.find(request);
      if (
        !endpoint?.verifiedDestination ||
        endpoint.profileId !== request.profileId ||
        endpoint.revision !== request.revision ||
        !endpoint.verifiedUntil ||
        +endpoint.verifiedUntil <= this.time()
      )
        return null;
      return {
        tenantId: request.tenantId,
        userId: request.userId,
        profileId: request.profileId,
        channel: 'sms',
        destination: endpoint.verifiedDestination,
        revision: endpoint.revision,
        verifiedUntil: endpoint.verifiedUntil,
      };
    });
  }

  private async actor(): Promise<Subject> {
    assertNotificationMaintenanceHost();
    const context = getCurrentTenant();
    if (!context?.userId || context.superAdminBypass) return refuse();
    const { userId, tenantId } = context;
    const users = await this.users();
    try {
      const profile = await users.requireOwnedPersonForTenant(userId, tenantId);
      return { tenantId, userId, profileId: profile.id as string };
    } catch {
      return refuse();
    }
  }

  private async users() {
    const { UserCollection } = await import('@happyvertical/smrt-users');
    return UserCollection.create({ db: this.options.db });
  }

  private async find({
    tenantId,
    userId,
  }: Pick<Subject, 'tenantId' | 'userId'>) {
    const rows = await VerifiedSmsEndpointCollection.create({
      db: this.options.db,
    });
    return rows.get({ tenantId, userId }, { cache: false });
  }

  private async validProof(
    attempt: VerifiedSmsEndpointAttempt,
    evidence: Evidence,
  ) {
    try {
      return (await this.options.verify({ attempt, evidence })) === true;
    } catch {
      return false;
    }
  }

  private async canResolve(request: Readonly<ResolveVerifiedSmsEndpoint>) {
    try {
      return (await this.options.authorizeResolution(request)) === true;
    } catch {
      return false;
    }
  }

  private async persist(endpoint: VerifiedSmsEndpoint) {
    try {
      await persistVerifiedSmsEndpoint(endpoint);
    } catch (error) {
      if (
        isUniqueViolationError(error) ||
        (error instanceof Error &&
          'code' in error &&
          error.code === 'RUNTIME_REVISION_CONFLICT')
      )
        return refuse();
      throw error;
    }
  }

  private time() {
    return +(this.options.now?.() ?? new Date());
  }
}
