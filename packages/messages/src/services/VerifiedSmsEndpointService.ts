import {
  isDatabaseTransactionActive,
  isUniqueViolationError,
  ObjectRegistry,
  usesEmbeddedRevisionFallback,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { isDatabaseRoot } from '@happyvertical/sql/query';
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
const OPAQUE_ID = /^[A-Za-z0-9._:-]{1,200}$/u;
const STARTING = 'starting';
const CLAIMED = 'claimed';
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

/** Opaque identifiers from a trusted provider's fresh attempt. */
export interface ExternalSmsAttemptReference {
  provider: string;
  verificationProfileId: string;
  attemptId: string;
}

/** Positive claims authenticated by the host's provider integration. */
export interface ExternalSmsVerificationResult
  extends ExternalSmsAttemptReference {
  channel: 'sms';
  destination: string;
  status: 'verified';
}

export interface ExternalSmsVerification<Evidence> {
  /** Start a fresh provider attempt for this exact binding. Return only opaque IDs. */
  start(
    attempt: Readonly<VerifiedSmsEndpointAttempt>,
  ):
    | ExternalSmsAttemptReference
    | null
    | Promise<ExternalSmsAttemptReference | null>;
  /** Authenticate the result from the exact claimed provider attempt. */
  verify(request: {
    attempt: Readonly<VerifiedSmsEndpointAttempt>;
    reference: Readonly<ExternalSmsAttemptReference>;
    evidence: Evidence;
  }):
    | ExternalSmsVerificationResult
    | null
    | Promise<ExternalSmsVerificationResult | null>;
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
  /** Optional server-installed integration for externally issued attempts. */
  externalVerification?: ExternalSmsVerification<Evidence>;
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

function isOpaqueId(value: unknown): value is string {
  return (
    typeof value === 'string' && value.trim() === value && OPAQUE_ID.test(value)
  );
}

function referenceFrom(
  value: Partial<ExternalSmsAttemptReference> | null,
): ExternalSmsAttemptReference | null {
  if (!value) return null;
  const { provider, verificationProfileId, attemptId } = value;
  if (
    !isOpaqueId(provider) ||
    !isOpaqueId(verificationProfileId) ||
    !isOpaqueId(attemptId)
  )
    return null;
  return { provider, verificationProfileId, attemptId };
}

function storedReference(
  state: string | null,
): ExternalSmsAttemptReference | null {
  // Only bound state is serialized as an object. A malformed binding fails closed.
  if (!state?.startsWith('{')) return null;
  try {
    return referenceFrom(JSON.parse(state));
  } catch {
    return null;
  }
}

function providerAttempt(attempt: VerifiedSmsEndpointAttempt) {
  return Object.freeze({ ...attempt, expiresAt: new Date(attempt.expiresAt) });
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
    const { attempt } = await this.startAttempt(input.destination, null);
    return attempt;
  }

  /** Start and durably bind a trusted provider attempt to the signed-in recipient. */
  async beginExternal(input: {
    destination: string;
    /** Refuse to replace an unexpired pending external attempt. Defaults to false. */
    refuseIfPending?: boolean;
  }): Promise<VerifiedSmsEndpointAttempt> {
    const external = this.externalVerifier();
    const { endpoint, attempt } = await this.startAttempt(
      input.destination,
      STARTING,
      input.refuseIfPending === true,
    );
    let reference: ExternalSmsAttemptReference | null;
    try {
      reference = referenceFrom(await external.start(providerAttempt(attempt)));
    } catch {
      return refuse();
    }
    if (!reference) return refuse();
    await this.requireCurrent(attempt);
    endpoint.externalAttempt = JSON.stringify(reference);
    await this.persist(endpoint, true);
    return attempt;
  }

  private async startAttempt(
    input: string,
    externalAttempt: string | null,
    refuseIfPending = false,
  ) {
    const subject = await this.actor();
    const destination = typeof input === 'string' && input.trim();
    if (!destination || !E164.test(destination)) return refuse();
    let endpoint = await this.find(subject);
    // The loaded row also supplies the conditional write below. A competing
    // reservation after this read must win the CAS or strict insert first.
    if (
      refuseIfPending &&
      endpoint &&
      endpoint.externalAttempt !== null &&
      endpoint.pendingDestination &&
      endpoint.attemptExpiresAt &&
      +endpoint.attemptExpiresAt > this.time()
    )
      return refuse();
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
      externalAttempt,
      verifiedDestination: null,
      verifiedUntil: null,
    });
    await this.persist(endpoint, externalAttempt !== null);
    const attempt: VerifiedSmsEndpointAttempt = {
      ...subject,
      channel: 'sms',
      destination,
      revision,
      expiresAt,
    };
    return { endpoint, attempt };
  }

  /** Verify evidence for the current attempt and atomically consume it. */
  async confirm(input: {
    revision: string;
    evidence: Evidence;
  }): Promise<VerifiedSmsDestination> {
    const { endpoint, attempt } = await this.loadPending(input.revision);
    if (
      endpoint.externalAttempt !== null ||
      !(await this.validProof(attempt, input.evidence))
    )
      return refuse();
    return this.complete(endpoint, attempt);
  }

  /** Claim an exact provider attempt before I/O, then complete only its current revision. */
  async confirmExternal(input: {
    revision: string;
    evidence: Evidence;
  }): Promise<VerifiedSmsDestination> {
    const external = this.externalVerifier();
    const { endpoint, attempt } = await this.loadPending(input.revision);
    const reference = storedReference(endpoint.externalAttempt);
    if (!reference) return refuse();

    // The same loaded instance supplies the conditional write for claim and completion.
    // Keep a marker for revocation and discard the provider reference before I/O.
    Object.assign(endpoint, {
      pendingDestination: null,
      attemptExpiresAt: null,
      externalAttempt: CLAIMED,
    });
    await this.persist(endpoint, true);
    await this.requireCurrent(attempt);

    let matches: boolean;
    try {
      const result = await external.verify({
        attempt: providerAttempt(attempt),
        reference: Object.freeze({ ...reference }),
        evidence: input.evidence,
      });
      matches =
        result?.status === 'verified' &&
        result.channel === attempt.channel &&
        result.destination === attempt.destination &&
        result.provider === reference.provider &&
        result.verificationProfileId === reference.verificationProfileId &&
        result.attemptId === reference.attemptId;
    } catch {
      return refuse();
    }
    if (!matches) return refuse();
    return this.complete(endpoint, attempt, true);
  }

  private externalVerifier() {
    const { db, externalVerification } = this.options;
    // A caller-owned transaction could roll back a claim after provider I/O.
    if (
      !externalVerification ||
      !isDatabaseRoot(db) ||
      isDatabaseTransactionActive(db)
    )
      return refuse();
    return externalVerification;
  }

  private async loadPending(revision: string) {
    const subject = await this.actor();
    const endpoint = await this.find(subject);
    if (
      !endpoint?.pendingDestination ||
      endpoint.profileId !== subject.profileId ||
      endpoint.revision !== revision ||
      !endpoint.attemptExpiresAt ||
      +endpoint.attemptExpiresAt <= this.time()
    )
      return refuse();
    const attempt: VerifiedSmsEndpointAttempt = {
      ...subject,
      channel: 'sms',
      destination: endpoint.pendingDestination,
      revision,
      expiresAt: new Date(endpoint.attemptExpiresAt),
    };
    return { endpoint, attempt };
  }

  private async requireCurrent(attempt: VerifiedSmsEndpointAttempt) {
    const current = await this.actor();
    const now = this.time();
    if (
      current.tenantId !== attempt.tenantId ||
      current.userId !== attempt.userId ||
      current.profileId !== attempt.profileId ||
      +attempt.expiresAt <= now
    )
      return refuse();
    return now;
  }

  private async complete(
    endpoint: VerifiedSmsEndpoint,
    attempt: VerifiedSmsEndpointAttempt,
    commit = false,
  ) {
    const now = await this.requireCurrent(attempt);
    const { expiresAt: _, ...binding } = attempt;
    const verifiedUntil = new Date(now + this.verificationTtlMs);
    Object.assign(endpoint, {
      pendingDestination: null,
      attemptExpiresAt: null,
      externalAttempt: null,
      verifiedDestination: binding.destination,
      verifiedUntil,
    });
    await this.persist(endpoint, commit);
    return { ...binding, verifiedUntil };
  }

  /** Remove the signed-in actor's current claim and invalidate in-flight evidence. */
  async revoke(): Promise<void> {
    const actor = await this.actor();
    const endpoint = await this.find(actor);
    if (
      !endpoint ||
      (!endpoint.pendingDestination &&
        !endpoint.verifiedDestination &&
        endpoint.externalAttempt === null)
    )
      return;
    Object.assign(endpoint, {
      revision: crypto.randomUUID(),
      pendingDestination: null,
      attemptExpiresAt: null,
      externalAttempt: null,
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
      // Verifier code receives a copy. Its mutations cannot change the binding.
      return (
        (await this.options.verify({
          attempt: { ...attempt, expiresAt: new Date(attempt.expiresAt) },
          evidence,
        })) === true
      );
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

  private async persist(endpoint: VerifiedSmsEndpoint, commit = false) {
    try {
      if (commit) {
        const { db } = this.options;
        await withEmbeddedWriteTransaction(
          db,
          usesEmbeddedRevisionFallback(db),
          (tx) => endpoint.withDatabase(tx, persistVerifiedSmsEndpoint),
        );
      } else {
        await persistVerifiedSmsEndpoint(endpoint);
      }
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
