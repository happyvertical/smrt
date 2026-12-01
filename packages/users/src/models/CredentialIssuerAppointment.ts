/** Immutable bounded credential authority record; no generated transport. @packageDocumentation */
import {
  crossPackageRef,
  field,
  foreignKey,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';

export interface CredentialIssuerAppointmentOptions extends SmrtObjectOptions {
  expiresAt?: Date | null;
  maxLeaseSeconds?: number;
  tenantId?: string;
  issuerUserId?: string;
  approvingHumanUserId?: string;
  approvingHumanProfileId?: string;
  revision?: string;
  policyVersion?: string;
  boundsJson?: string;
  custodyPolicyId?: string;
  requestDigest?: string;
  idempotencyKey?: string;
  revokedAt?: Date | null;
  revokedReason?: string;
}

@smrt({
  tenantScoped: true,
  api: { include: [] },
  mcp: { include: [] },
  cli: false,
  indexes: [
    {
      name: 'credential_appointment_retry_idx',
      columns: ['tenantId', 'idempotencyKey'],
      unique: true,
    },
  ],
})
export class CredentialIssuerAppointment extends SmrtObject {
  @foreignKey('Tenant', { required: true, requiredFor: 'identity' })
  tenantId: string = '';
  @foreignKey('User', { required: true, requiredFor: 'identity' })
  issuerUserId: string = '';
  @foreignKey('User', { required: true, requiredFor: 'identity' })
  approvingHumanUserId: string = '';
  @crossPackageRef('@happyvertical/smrt-profiles:Profile')
  approvingHumanProfileId: string = '';
  @field({
    description: 'Immutable appointment revision.',
    type: 'text',
    readonly: true,
  })
  revision: string = '';
  @field({
    description: 'Host authorization policy version.',
    type: 'text',
    readonly: true,
  })
  policyVersion: string = '';
  @field({
    description: 'Canonical validated capability and resource bounds.',
    type: 'text',
    readonly: true,
  })
  boundsJson: string = '';
  @field({
    description: 'Required host custody policy.',
    type: 'text',
    readonly: true,
  })
  custodyPolicyId: string = '';
  @field({
    description: 'Canonical idempotent request digest.',
    type: 'text',
    readonly: true,
  })
  requestDigest: string = '';
  @field({
    description: 'Tenant-scoped retry key.',
    type: 'text',
    readonly: true,
  })
  idempotencyKey: string = '';
  @field({
    description: 'Terminal revocation timestamp.',
    type: 'datetime',
    nullable: true,
    readonly: true,
  })
  revokedAt: Date | null = null;
  @field({
    description: 'Terminal revocation reason.',
    type: 'text',
    readonly: true,
  })
  revokedReason: string = '';
  @field({
    description: 'Required appointment authority expiry.',
    type: 'datetime',
    nullable: true,
    readonly: true,
  })
  expiresAt: Date | null = null;
  @field({
    description: 'Maximum child credential lease in seconds.',
    readonly: true,
  })
  maxLeaseSeconds: number = 0;
  constructor(options: CredentialIssuerAppointmentOptions = {}) {
    super(options);
    if (options.expiresAt !== undefined) this.expiresAt = options.expiresAt;
    if (options.maxLeaseSeconds !== undefined)
      this.maxLeaseSeconds = options.maxLeaseSeconds;
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.issuerUserId !== undefined)
      this.issuerUserId = options.issuerUserId;
    if (options.approvingHumanUserId !== undefined)
      this.approvingHumanUserId = options.approvingHumanUserId;
    if (options.approvingHumanProfileId !== undefined)
      this.approvingHumanProfileId = options.approvingHumanProfileId;
    if (options.revision !== undefined) this.revision = options.revision;
    if (options.policyVersion !== undefined)
      this.policyVersion = options.policyVersion;
    if (options.boundsJson !== undefined) this.boundsJson = options.boundsJson;
    if (options.custodyPolicyId !== undefined)
      this.custodyPolicyId = options.custodyPolicyId;
    if (options.requestDigest !== undefined)
      this.requestDigest = options.requestDigest;
    if (options.idempotencyKey !== undefined)
      this.idempotencyKey = options.idempotencyKey;
    if (options.revokedAt !== undefined) this.revokedAt = options.revokedAt;
    if (options.revokedReason !== undefined)
      this.revokedReason = options.revokedReason;
  }
}
