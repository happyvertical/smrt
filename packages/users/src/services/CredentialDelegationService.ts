/** Bounded issuer appointments and transaction-affine child lineage. @packageDocumentation */
import { createHash, randomUUID } from 'node:crypto';
import {
  createAsyncContext,
  type SmrtClassOptions,
} from '@happyvertical/smrt-core';
import {
  getCurrentTenant,
  type TenantContextData,
  withSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { CredentialDelegationBindingCollection } from '../collections/CredentialDelegationBindingCollection.js';
import { CredentialIssuerAppointmentCollection } from '../collections/CredentialIssuerAppointmentCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import type { CredentialDelegationBinding } from '../models/CredentialDelegationBinding.js';
import type { CredentialIssuerAppointment } from '../models/CredentialIssuerAppointment.js';
import { TenantStatus, UserStatus } from '../types/index.js';
import type {
  CredentialDelegationActor,
  CredentialDelegationAuditEvent,
  CredentialDelegationBounds,
  CredentialDelegationCredential,
  CredentialDelegationLineage,
  CredentialDelegationPolicy,
  CredentialDelegationServiceOptions,
} from './credential-delegation-types.js';
import { ServicePrincipalService } from './ServicePrincipalService.js';
import { getCurrentSessionPermissionContext } from './SessionPermissionContext.js';

/** A refused delegation; database, authentication and audit outages retain their errors. */
export class CredentialDelegationError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 409 = 403,
  ) {
    super(message);
    this.name = 'CredentialDelegationError';
  }
}
/** Immutable appointment view; no token or permission context is created. */
export interface CredentialIssuerAppointmentSnapshot {
  id: string;
  tenantId: string;
  issuerUserId: string;
  approvingHumanUserId: string;
  approvingHumanProfileId: string;
  revision: string;
  policyVersion: string;
  custodyPolicyId: string;
  bounds: CredentialDelegationBounds;
  revokedAt: string | null;
}
/**
 * Fresh root proof, not a child binding or an elevated principal. Root ordinary
 * bounds come from its separately approved credential and live service grants;
 * appointment.bounds is the distinct ceiling for CHILD issuance.
 */
export interface CredentialIssuerAuthority {
  issuer: CredentialDelegationActor;
  parentCredentialId: string;
  parentBounds: CredentialDelegationBounds;
  issuerBounds: CredentialDelegationBounds;
  appointment: CredentialIssuerAppointmentSnapshot;
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function fail(message: string, status: 400 | 403 | 409 = 403): never {
  throw new CredentialDelegationError(message, status);
}
function text(value: unknown): asserts value is string {
  if (
    typeof value !== 'string' ||
    !value.length ||
    value.length > 512 ||
    value.trim() !== value
  )
    fail('Invalid identifier', 400);
}
function uuid(value: unknown): asserts value is string {
  text(value);
  if (!UUID.test(value)) fail('Invalid UUID', 400);
}
function exact(
  value: unknown,
  keys: string[],
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    fail('Unknown input field', 400);
}
function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function frozen<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) frozen(item);
    Object.freeze(value);
  }
  return value;
}

/**
 * Trusted host integration seam, not a generated transport. Every error MUST
 * abort the caller transaction. All appointment writers reserve the tenant;
 * policy locks parent/child custody rows against their lifecycle writers until
 * commit. The host inserts its child row in the SAME transaction before bind.
 */
export class CredentialDelegationService {
  private readonly options: SmrtClassOptions;
  private readonly callerScopes = createAsyncContext<
    | Pick<TenantContextData, 'tenantId' | 'userId' | 'user' | 'permissions'>
    | undefined
  >();
  private constructor(
    private readonly db: DatabaseInterface,
    private readonly policy: CredentialDelegationPolicy,
  ) {
    this.options = {
      db,
      _reuseInitializedDb: true,
      _deferRuntimeInitialization: true,
    };
  }
  /** Snapshot a trusted adapter and its finite policy vocabularies. */
  static async create(
    options: CredentialDelegationServiceOptions,
  ): Promise<CredentialDelegationService> {
    const p = options.policy;
    if (
      !options.db ||
      typeof (options.db as DatabaseInterface).query !== 'function' ||
      options.transaction !== 'caller' ||
      !p
    )
      fail('Caller transaction and policy required', 400);
    text(p.version);
    for (const method of [
      'authenticate',
      'isHumanOwner',
      'resolveCredential',
      'resolveIssuerBounds',
      'validateResources',
      'authorizeContext',
      'audit',
    ] as const)
      if (typeof p[method] !== 'function')
        fail('Incomplete delegation policy', 400);
    if (
      !Array.isArray(p.resourceDimensions) ||
      !Array.isArray(p.delegableCapabilities) ||
      !p.delegableCapabilities.length
    )
      fail('Finite policy vocabularies required', 400);
    for (const item of [...p.resourceDimensions, ...p.delegableCapabilities]) {
      text(item);
      if (
        ['__proto__', 'constructor', 'prototype'].includes(item) ||
        /\*/u.test(item)
      )
        fail('Unsafe policy vocabulary', 400);
    }
    if (
      new Set(p.resourceDimensions).size !== p.resourceDimensions.length ||
      new Set(p.delegableCapabilities).size !== p.delegableCapabilities.length
    )
      fail('Duplicate policy vocabulary', 400);
    return new CredentialDelegationService(
      options.db as DatabaseInterface,
      Object.freeze({
        ...p,
        authenticate: p.authenticate.bind(p),
        isHumanOwner: p.isHumanOwner.bind(p),
        resolveCredential: p.resolveCredential.bind(p),
        resolveIssuerBounds: p.resolveIssuerBounds.bind(p),
        validateResources: p.validateResources.bind(p),
        authorizeContext: p.authorizeContext.bind(p),
        audit: p.audit.bind(p),
        resourceDimensions: Object.freeze([...p.resourceDimensions]),
        delegableCapabilities: Object.freeze([...p.delegableCapabilities]),
      }),
    );
  }

  /** Only an authenticated live human owner may create immutable issuer authority. */
  async appoint(input: {
    humanActor: CredentialDelegationActor;
    tenantId: string;
    issuerUserId: string;
    bounds: CredentialDelegationBounds;
    custodyPolicyId: string;
    idempotencyKey: string;
  }): Promise<CredentialIssuerAppointmentSnapshot> {
    exact(input, [
      'humanActor',
      'tenantId',
      'issuerUserId',
      'bounds',
      'custodyPolicyId',
      'idempotencyKey',
    ]);
    const tenantId = input.tenantId;
    const issuerUserId = input.issuerUserId;
    uuid(issuerUserId);
    text(input.custodyPolicyId);
    text(input.idempotencyKey);
    const custodyPolicyId = input.custodyPolicyId;
    const key = input.idempotencyKey;
    const bounds = this.bounds(input.bounds, true);
    const claimed = this.actorInput(input.humanActor);
    return this.internal(async () => {
      await this.lockTenant(tenantId);
      const actor = await this.authenticate(claimed, tenantId, 'human');
      await this.humanOwner(actor);
      await this.serviceUser(tenantId, issuerUserId);
      await this.context(actor, bounds, 'appoint');
      const requestDigest = digest({
        actor,
        issuerUserId,
        bounds,
        custodyPolicyId,
        policyVersion: this.policy.version,
      });
      const collection = await CredentialIssuerAppointmentCollection.create(
        this.options,
      );
      const existing = await collection.get(
        { tenantId, idempotencyKey: key },
        { cache: false },
      );
      if (existing) {
        if (existing.requestDigest !== requestDigest || existing.revokedAt)
          fail('Appointment replay conflicts', 409);
        return this.appointmentSnapshot(existing);
      }
      const appointment = await collection.create({
        tenantId,
        issuerUserId,
        approvingHumanUserId: actor.userId,
        approvingHumanProfileId: actor.profileId,
        revision: randomUUID(),
        policyVersion: this.policy.version,
        boundsJson: JSON.stringify(bounds),
        expiresAt: new Date(bounds.expiresAt as string),
        maxLeaseSeconds: bounds.maxLeaseSeconds,
        custodyPolicyId,
        idempotencyKey: key,
        requestDigest,
      });
      await this.audit('appoint', appointment, actor);
      return this.appointmentSnapshot(appointment);
    });
  }

  /** Terminal human-owner revocation; never mutates or expands an appointment. */
  async revokeAppointment(input: {
    humanActor: CredentialDelegationActor;
    appointmentId: string;
    reason: string;
  }): Promise<void> {
    exact(input, ['humanActor', 'appointmentId', 'reason']);
    uuid(input.appointmentId);
    text(input.reason);
    const id = input.appointmentId;
    const reason = input.reason;
    const claimed = this.actorInput(input.humanActor);
    return this.internal(async () => {
      await this.lockTenant(claimed.tenantId);
      const actor = await this.authenticate(claimed, claimed.tenantId, 'human');
      await this.humanOwner(actor);
      const appointment = await this.loadAppointment(id, actor.tenantId, false);
      if (appointment.revokedAt) return;
      appointment.revokedAt = new Date();
      appointment.revokedReason = reason;
      await appointment.save();
      await this.audit('revokeAppointment', appointment, actor, reason);
    });
  }

  /** Validate a human-appointed ROOT without making it a child or broadening its grant. */
  async validateIssuer(input: {
    appointmentId: string;
    authenticatedIssuer: CredentialDelegationActor;
    parentCredentialId: string;
  }): Promise<CredentialIssuerAuthority> {
    exact(input, [
      'appointmentId',
      'authenticatedIssuer',
      'parentCredentialId',
    ]);
    uuid(input.appointmentId);
    text(input.parentCredentialId);
    const id = input.appointmentId;
    const parentId = input.parentCredentialId;
    const claimed = this.actorInput(input.authenticatedIssuer);
    return this.internal(async () => {
      await this.lockTenant(claimed.tenantId);
      const actor = await this.authenticate(
        claimed,
        claimed.tenantId,
        'service',
      );
      if (actor.credentialId !== parentId) fail('Issuer credential mismatch');
      const appointment = await this.loadAppointment(id, actor.tenantId);
      if (appointment.issuerUserId !== actor.userId)
        fail('Issuer appointment mismatch');
      const { parent, ceiling } = await this.liveAuthority(
        appointment,
        parentId,
      );
      if (actor.profileId !== parent.profileId)
        fail('Issuer profile does not match credential identity');
      const parentBounds = this.bounds(parent.bounds, false);
      await this.context(actor, parentBounds, 'validateIssuer');
      return frozen({
        issuer: actor,
        parentCredentialId: parentId,
        parentBounds,
        issuerBounds: ceiling,
        appointment: this.appointmentSnapshot(appointment),
      });
    });
  }

  /** Bind a host-inserted nonissuer child; errors must roll back BOTH host row and binding. */
  async bindChild(input: {
    authenticatedIssuer: CredentialDelegationActor;
    appointmentId: string;
    parentCredentialId: string;
    childCredentialId: string;
    requestedBounds: CredentialDelegationBounds;
    idempotencyKey: string;
  }): Promise<CredentialDelegationLineage> {
    exact(input, [
      'authenticatedIssuer',
      'appointmentId',
      'parentCredentialId',
      'childCredentialId',
      'requestedBounds',
      'idempotencyKey',
    ]);
    uuid(input.appointmentId);
    text(input.parentCredentialId);
    text(input.childCredentialId);
    text(input.idempotencyKey);
    const id = input.appointmentId;
    const parentId = input.parentCredentialId;
    const childId = input.childCredentialId;
    const key = input.idempotencyKey;
    if (parentId === childId) fail('Self-target issuance forbidden');
    const claimed = this.actorInput(input.authenticatedIssuer);
    const bounds = this.bounds(input.requestedBounds, true);
    return this.internal(async () => {
      await this.lockTenant(claimed.tenantId);
      const actor = await this.authenticate(
        claimed,
        claimed.tenantId,
        'service',
      );
      if (actor.credentialId !== parentId) fail('Issuer credential mismatch');
      const appointment = await this.loadAppointment(id, actor.tenantId);
      if (appointment.issuerUserId !== actor.userId)
        fail('Issuer appointment mismatch');
      const { parent, ceiling } = await this.liveAuthority(
        appointment,
        parentId,
      );
      if (actor.profileId !== parent.profileId)
        fail('Issuer profile does not match credential identity');
      const child = await this.credential(childId, actor.tenantId);
      if (
        !['pending', 'issued'].includes(child.state) ||
        child.kind !== 'service' ||
        child.issuer !== false ||
        child.userId === actor.userId ||
        child.id === parent.id
      )
        fail('Child must be a distinct nonissuer service principal');
      await this.serviceUser(child.tenantId, child.userId, child.profileId);
      if (child.custodyPolicyId !== appointment.custodyPolicyId)
        fail('Child custody policy mismatch');
      if (digest(this.bounds(child.bounds, true)) !== digest(bounds))
        fail('Host child bounds mismatch');
      this.attenuate(
        bounds,
        this.bounds(parent.bounds, false),
        ceiling,
        this.appointmentBounds(appointment),
      );
      await this.context(actor, bounds, 'bindChild');
      const requestDigest = digest({
        actor,
        appointmentId: id,
        revision: appointment.revision,
        parentId,
        childId,
        childUserId: child.userId,
        childProfileId: child.profileId,
        bounds,
      });
      const collection = await CredentialDelegationBindingCollection.create(
        this.options,
      );
      const byKey = await collection.get(
        { tenantId: actor.tenantId, idempotencyKey: key },
        { cache: false },
      );
      const byChild = await collection.get(
        { childCredentialId: childId },
        { cache: false },
      );
      if (byKey || byChild) {
        if (
          !byKey ||
          !byChild ||
          byKey.id !== byChild.id ||
          byKey.requestDigest !== requestDigest
        )
          fail('Child replay conflicts', 409);
        return this.lineage(byKey, appointment);
      }
      // Exact still-live replay already returned above. Only a NEW issuance
      // must fit its original maximum lease into the remaining lifetime.
      this.bounds(bounds, true, Date.now(), true);
      const binding = await collection.create({
        tenantId: actor.tenantId,
        issuerUserId: actor.userId,
        approvingHumanUserId: appointment.approvingHumanUserId,
        approvingHumanProfileId: appointment.approvingHumanProfileId,
        appointmentId: id,
        appointmentRevision: appointment.revision,
        parentCredentialId: parentId,
        childCredentialId: childId,
        executionCredentialId: actor.credentialId as string,
        childUserId: child.userId,
        childProfileId: child.profileId,
        boundsJson: JSON.stringify(bounds),
        boundsDigest: digest(bounds),
        requestDigest,
        idempotencyKey: key,
      });
      await this.audit(
        'bindChild',
        appointment,
        actor,
        undefined,
        binding.id as string,
      );
      return this.lineage(binding, appointment);
    });
  }

  /** Fresh validation for EVERY child authentication and meaningful action. Never cache across requests. */
  async validateBinding(input: {
    childCredentialId: string;
    authenticatedChild: CredentialDelegationActor;
    now?: Date;
  }): Promise<CredentialDelegationLineage> {
    exact(input, ['childCredentialId', 'authenticatedChild', 'now']);
    text(input.childCredentialId);
    const id = input.childCredentialId;
    const claimed = this.actorInput(input.authenticatedChild);
    // A supplied clock can only make validation stricter, never revive expired authority.
    const now = Math.max(
      Date.now(),
      input.now === undefined ? 0 : input.now.getTime(),
    );
    if (!Number.isFinite(now)) fail('Invalid clock', 400);
    return this.internal(async () => {
      await this.lockTenant(claimed.tenantId);
      const actor = await this.authenticate(
        claimed,
        claimed.tenantId,
        'service',
      );
      if (actor.credentialId !== id) fail('Child credential mismatch');
      const binding = await (
        await CredentialDelegationBindingCollection.create(this.options)
      ).get(
        { tenantId: actor.tenantId, childCredentialId: id },
        { cache: false },
      );
      if (
        !binding ||
        binding.revokedAt ||
        binding.childUserId !== actor.userId ||
        binding.childProfileId !== actor.profileId
      )
        fail('Child binding unavailable');
      const appointment = await this.loadAppointment(
        binding.appointmentId,
        actor.tenantId,
      );
      if (
        binding.appointmentRevision !== appointment.revision ||
        binding.issuerUserId !== appointment.issuerUserId ||
        binding.approvingHumanUserId !== appointment.approvingHumanUserId ||
        binding.approvingHumanProfileId !==
          appointment.approvingHumanProfileId ||
        binding.executionCredentialId !== binding.parentCredentialId
      )
        fail('Invalid authority lineage');
      const { parent, ceiling } = await this.liveAuthority(
        appointment,
        binding.parentCredentialId,
      );
      const child = await this.credential(id, actor.tenantId);
      if (
        child.state !== 'issued' ||
        child.kind !== 'service' ||
        child.issuer !== false ||
        child.userId !== actor.userId ||
        child.profileId !== actor.profileId ||
        child.custodyPolicyId !== appointment.custodyPolicyId
      )
        fail('Child lifecycle unavailable');
      await this.serviceUser(actor.tenantId, actor.userId, actor.profileId);
      const bounds = this.bounds(JSON.parse(binding.boundsJson), true, now);
      if (
        digest(bounds) !== binding.boundsDigest ||
        digest(this.bounds(child.bounds, true, now)) !== binding.boundsDigest
      )
        fail('Child bounds changed');
      this.attenuate(
        bounds,
        this.bounds(parent.bounds, false, now),
        ceiling,
        this.appointmentBounds(appointment),
      );
      await this.context(actor, bounds, 'validateBinding');
      return this.lineage(binding, appointment);
    });
  }

  private bounds(
    value: unknown,
    requiredExpiry: boolean,
    now = Date.now(),
    enforceLeaseLifetime = false,
  ): CredentialDelegationBounds {
    exact(value, ['capabilities', 'resources', 'expiresAt', 'maxLeaseSeconds']);
    if (
      !Array.isArray(value.capabilities) ||
      !value.capabilities.length ||
      value.capabilities.some(
        (cap) =>
          typeof cap !== 'string' ||
          !cap.length ||
          cap.includes('*') ||
          (requiredExpiry && !this.policy.delegableCapabilities.includes(cap)),
      ) ||
      new Set(value.capabilities).size !== value.capabilities.length
    )
      fail('Invalid or nondelegable capability', 400);
    exact(value.resources, [...this.policy.resourceDimensions]);
    if (
      Object.keys(value.resources).length !==
      this.policy.resourceDimensions.length
    )
      fail('Every resource dimension must be explicit', 400);
    const resources: Record<string, string[] | null> = {};
    for (const key of [...this.policy.resourceDimensions].sort()) {
      const ids = value.resources[key];
      if (
        ids !== null &&
        (!Array.isArray(ids) ||
          ids.some(
            (id) =>
              typeof id !== 'string' ||
              !id.length ||
              id.length > 512 ||
              id.trim() !== id,
          ) ||
          new Set(ids).size !== ids.length)
      )
        fail('Invalid resource ceiling', 400);
      resources[key] = ids === null ? null : [...(ids as string[])].sort();
    }
    const expiry = value.expiresAt;
    if (
      expiry !== null &&
      (typeof expiry !== 'string' ||
        !Number.isFinite(Date.parse(expiry)) ||
        new Date(expiry).toISOString() !== expiry)
    )
      fail('Invalid expiry', 400);
    if (
      (requiredExpiry && expiry === null) ||
      (expiry !== null && Date.parse(expiry as string) <= now)
    )
      fail('Expired or missing delegation expiry');
    if (
      !Number.isSafeInteger(value.maxLeaseSeconds) ||
      (value.maxLeaseSeconds as number) <= 0 ||
      (enforceLeaseLifetime &&
        expiry !== null &&
        (value.maxLeaseSeconds as number) * 1000 >
          Date.parse(expiry as string) - now)
    )
      fail('Invalid lease ceiling', 400);
    return frozen({
      capabilities: [...value.capabilities].sort(),
      resources,
      expiresAt: expiry as string | null,
      maxLeaseSeconds: value.maxLeaseSeconds as number,
    });
  }
  private attenuate(
    child: CredentialDelegationBounds,
    ...ceilings: CredentialDelegationBounds[]
  ): void {
    for (const ceiling of ceilings) {
      if (
        child.capabilities.some((cap) => !ceiling.capabilities.includes(cap)) ||
        child.maxLeaseSeconds > ceiling.maxLeaseSeconds ||
        (ceiling.expiresAt !== null &&
          (child.expiresAt === null ||
            Date.parse(child.expiresAt) > Date.parse(ceiling.expiresAt)))
      )
        fail('Credential exceeds authority ceiling');
      for (const key of this.policy.resourceDimensions) {
        const bound = ceiling.resources[key];
        const requested = child.resources[key];
        if (
          bound !== null &&
          (requested === null || requested.some((id) => !bound.includes(id)))
        )
          fail('Resource ceiling widened');
      }
    }
  }
  private actorInput(
    value: CredentialDelegationActor,
  ): CredentialDelegationActor {
    exact(value, ['kind', 'tenantId', 'userId', 'profileId', 'credentialId']);
    if (!['human', 'service'].includes(value.kind)) fail('Invalid actor', 400);
    uuid(value.tenantId);
    uuid(value.userId);
    uuid(value.profileId);
    if (value.kind === 'service') text(value.credentialId);
    else if (value.credentialId !== null)
      fail('Human credential identity must be null', 400);
    return frozen({
      kind: value.kind,
      tenantId: value.tenantId,
      userId: value.userId,
      profileId: value.profileId,
      credentialId: value.credentialId,
    });
  }
  private async authenticate(
    claimed: CredentialDelegationActor,
    tenantId: string,
    kind: 'human' | 'service',
  ) {
    const current = await this.hostPolicy(tenantId, () =>
      this.policy.authenticate(this.db),
    );
    if (!current) fail('Authenticated principal required');
    const actor = this.actorInput(current);
    if (
      actor.kind !== kind ||
      actor.tenantId !== tenantId ||
      digest(actor) !== digest(claimed)
    )
      fail('Authenticated principal mismatch');
    return actor;
  }
  private async humanOwner(actor: CredentialDelegationActor): Promise<void> {
    await this.db.query('UPDATE users SET id = id WHERE id = ?', actor.userId);
    const user = await (await UserCollection.create(this.options)).get(
      { id: actor.userId },
      { cache: false },
    );
    if (
      !user ||
      !user.canHoldSession() ||
      user.status !== UserStatus.ACTIVE ||
      user.profileId !== actor.profileId ||
      !(await this.hostPolicy(actor.tenantId, () =>
        this.policy.isHumanOwner({ db: this.db, actor }),
      ))
    )
      fail('Live human owner required');
  }
  private async serviceUser(
    tenantId: string,
    userId: string,
    profileId?: string,
  ): Promise<void> {
    uuid(userId);
    await this.db.query('UPDATE users SET id = id WHERE id = ?', userId);
    const service = await ServicePrincipalService.create({
      db: this.db,
      transaction: 'caller',
    });
    const user = await service.getServicePrincipal({ tenantId, userId });
    if (
      !user ||
      !(await service.isActiveServicePrincipal({ tenantId, userId })) ||
      (profileId !== undefined && user.profileId !== profileId)
    )
      fail('Active tenant service principal required');
  }
  private async lockTenant(tenantId: string): Promise<void> {
    uuid(tenantId);
    await this.db.query('UPDATE tenants SET id = id WHERE id = ?', tenantId);
    const tenant = await (await TenantCollection.create(this.options)).get(
      { id: tenantId },
      { cache: false },
    );
    if (!tenant || tenant.status !== TenantStatus.ACTIVE)
      fail('Active tenant required');
  }
  private async loadAppointment(
    id: string,
    tenantId: string,
    active = true,
  ): Promise<CredentialIssuerAppointment> {
    const appointment = await (
      await CredentialIssuerAppointmentCollection.create(this.options)
    ).get({ id, tenantId }, { cache: false });
    if (
      !appointment ||
      (active &&
        (appointment.revokedAt ||
          appointment.policyVersion !== this.policy.version))
    )
      fail('Appointment unavailable');
    return appointment;
  }
  private appointmentBounds(
    appointment: CredentialIssuerAppointment,
  ): CredentialDelegationBounds {
    const bounds = this.bounds(JSON.parse(appointment.boundsJson), true);
    if (
      bounds.expiresAt !== appointment.expiresAt?.toISOString() ||
      bounds.maxLeaseSeconds !== appointment.maxLeaseSeconds
    )
      fail('Appointment bounds changed');
    return bounds;
  }
  private async credential(
    id: string,
    tenantId: string,
  ): Promise<CredentialDelegationCredential> {
    const value = await this.hostPolicy(tenantId, () =>
      this.policy.resolveCredential({
        db: this.db,
        credentialId: id,
        lock: true,
      }),
    );
    if (!value || value.id !== id || value.tenantId !== tenantId)
      fail('Credential unavailable');
    uuid(value.userId);
    uuid(value.profileId);
    return frozen(structuredClone(value));
  }
  private async liveAuthority(
    appointment: CredentialIssuerAppointment,
    parentId: string,
  ) {
    this.appointmentBounds(appointment);
    await this.serviceUser(appointment.tenantId, appointment.issuerUserId);
    await this.humanOwner({
      kind: 'human',
      tenantId: appointment.tenantId,
      userId: appointment.approvingHumanUserId,
      profileId: appointment.approvingHumanProfileId,
      credentialId: null,
    });
    const parent = await this.credential(parentId, appointment.tenantId);
    const parentBinding = await (
      await CredentialDelegationBindingCollection.create(this.options)
    ).get({ childCredentialId: parentId }, { cache: false });
    if (
      parentBinding ||
      parent.kind !== 'service' ||
      parent.state !== 'issued' ||
      parent.issuer !== true ||
      parent.userId !== appointment.issuerUserId ||
      parent.custodyPolicyId !== appointment.custodyPolicyId
    )
      fail('Authority parent unavailable or delegated');
    await this.serviceUser(parent.tenantId, parent.userId, parent.profileId);
    const issuer: CredentialDelegationActor = {
      kind: 'service',
      tenantId: parent.tenantId,
      userId: parent.userId,
      profileId: parent.profileId,
      credentialId: parentId,
    };
    const ceiling = this.bounds(
      await this.hostPolicy(parent.tenantId, () =>
        this.policy.resolveIssuerBounds({
          db: this.db,
          issuer: frozen(issuer),
        }),
      ),
      false,
    );
    return { parent, ceiling };
  }
  /** Capture only real caller fields per invocation, including concurrent/nested calls. */
  private internal<T>(callback: () => Promise<T>): Promise<T> {
    if (!this.callerScopes.propagatesAcrossAwait)
      fail('Asynchronous caller context unavailable');
    const principal = getCurrentSessionPermissionContext();
    // An existing canonical permission context is authoritative, even when it
    // has no user/tenant. Never replace it with a foreign ambient identity.
    const actual = principal
      ? principal.tenantId
        ? {
            tenantId: principal.tenantId,
            userId: principal.userId ?? undefined,
            user: principal.user ?? undefined,
            permissions: new Set(principal.permissions),
          }
        : undefined
      : getCurrentTenant();
    const captured = actual
      ? {
          tenantId: actual.tenantId,
          userId: actual.userId,
          user: actual.user,
          permissions: new Set(actual.permissions),
        }
      : undefined;
    return this.callerScopes.run(captured, () => withSystemContext(callback));
  }
  /** Policy code never inherits the internal persistence bypass or a synthetic human identity. */
  private hostPolicy<T>(
    tenantId: string,
    callback: () => Promise<T>,
  ): Promise<T> {
    const captured = this.callerScopes.getStore();
    const actual = captured?.tenantId === tenantId ? captured : undefined;
    return withTenant(
      {
        tenantId,
        database: this.db,
        superAdminBypass: false,
        ...(actual
          ? {
              userId: actual.userId,
              user: actual.user,
              permissions: new Set(actual.permissions),
            }
          : {}),
      },
      callback,
    );
  }
  private async context(
    actor: CredentialDelegationActor,
    bounds: CredentialDelegationBounds,
    operation: 'appoint' | 'bindChild' | 'validateBinding' | 'validateIssuer',
  ) {
    return this.hostPolicy(actor.tenantId, async () => {
      if (
        !(await this.policy.validateResources({
          db: this.db,
          tenantId: actor.tenantId,
          bounds,
        })) ||
        !(await this.policy.authorizeContext({
          db: this.db,
          actor,
          bounds,
          operation,
        }))
      )
        fail('Contextual resource authorization denied');
    });
  }
  private appointmentSnapshot(
    value: CredentialIssuerAppointment,
  ): CredentialIssuerAppointmentSnapshot {
    return frozen({
      id: value.id as string,
      tenantId: value.tenantId,
      issuerUserId: value.issuerUserId,
      approvingHumanUserId: value.approvingHumanUserId,
      approvingHumanProfileId: value.approvingHumanProfileId,
      revision: value.revision,
      policyVersion: value.policyVersion,
      custodyPolicyId: value.custodyPolicyId,
      bounds: this.appointmentBounds(value),
      revokedAt: value.revokedAt?.toISOString() ?? null,
    });
  }
  private lineage(
    binding: CredentialDelegationBinding,
    appointment: CredentialIssuerAppointment,
  ): CredentialDelegationLineage {
    return frozen({
      bindingId: binding.id as string,
      tenantId: binding.tenantId,
      appointmentId: binding.appointmentId,
      appointmentRevision: binding.appointmentRevision,
      parentCredentialId: binding.parentCredentialId,
      childCredentialId: binding.childCredentialId,
      issuerUserId: binding.issuerUserId,
      executionCredentialId: binding.executionCredentialId,
      childUserId: binding.childUserId,
      childProfileId: binding.childProfileId,
      approvingHumanUserId: binding.approvingHumanUserId,
      approvingHumanProfileId: binding.approvingHumanProfileId,
      custodyPolicyId: appointment.custodyPolicyId,
      policyVersion: appointment.policyVersion,
      boundsDigest: binding.boundsDigest,
      bounds: this.bounds(JSON.parse(binding.boundsJson), true),
    });
  }
  private async audit(
    action: CredentialDelegationAuditEvent['action'],
    appointment: CredentialIssuerAppointment,
    actor: CredentialDelegationActor,
    reason?: string,
    recordId = appointment.id as string,
  ) {
    await this.hostPolicy(appointment.tenantId, () =>
      this.policy.audit({
        db: this.db,
        event: frozen({
          action,
          tenantId: appointment.tenantId,
          recordId,
          actor,
          approvingHumanUserId: appointment.approvingHumanUserId,
          approvingHumanProfileId: appointment.approvingHumanProfileId,
          ...(reason === undefined ? {} : { reason }),
        }),
      }),
    );
  }
}
