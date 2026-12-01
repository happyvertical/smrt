/** Immutable bounded credential authority record; no generated transport. @packageDocumentation */
import {
  crossPackageRef,
  field,
  foreignKey,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';

export interface CredentialDelegationBindingOptions extends SmrtObjectOptions {
  revokedAt?: Date | null;
  tenantId?: string;
  issuerUserId?: string;
  approvingHumanUserId?: string;
  approvingHumanProfileId?: string;
  appointmentId?: string;
  appointmentRevision?: string;
  parentCredentialId?: string;
  childCredentialId?: string;
  executionCredentialId?: string;
  childUserId?: string;
  childProfileId?: string;
  boundsJson?: string;
  boundsDigest?: string;
  requestDigest?: string;
  idempotencyKey?: string;
}

@smrt({
  tenantScoped: true,
  api: { include: [] },
  mcp: { include: [] },
  cli: false,
  indexes: [
    {
      name: 'credential_binding_retry_idx',
      columns: ['tenantId', 'idempotencyKey'],
      unique: true,
    },
    {
      name: 'credential_binding_child_idx',
      columns: ['childCredentialId'],
      unique: true,
    },
    {
      name: 'credential_binding_parent_idx',
      columns: ['tenantId', 'parentCredentialId'],
    },
    {
      name: 'credential_binding_appointment_idx',
      columns: ['tenantId', 'appointmentId'],
    },
  ],
})
export class CredentialDelegationBinding extends SmrtObject {
  @foreignKey('Tenant', { required: true, requiredFor: 'identity' })
  tenantId: string = '';
  @foreignKey('User', { required: true, requiredFor: 'identity' })
  issuerUserId: string = '';
  @foreignKey('User', { required: true, requiredFor: 'identity' })
  approvingHumanUserId: string = '';
  @crossPackageRef('@happyvertical/smrt-profiles:Profile')
  approvingHumanProfileId: string = '';
  @foreignKey('CredentialIssuerAppointment', {
    required: true,
    requiredFor: 'identity',
  })
  appointmentId: string = '';
  @field({
    description: 'Immutable authority revision.',
    type: 'text',
    readonly: true,
  })
  appointmentRevision: string = '';
  @field({
    description: 'Opaque host authority parent credential.',
    type: 'text',
    readonly: true,
  })
  parentCredentialId: string = '';
  @field({
    description: 'Opaque host child credential.',
    type: 'text',
    readonly: true,
  })
  childCredentialId: string = '';
  @field({
    description: 'Actual issuer credential.',
    type: 'text',
    readonly: true,
  })
  executionCredentialId: string = '';
  @foreignKey('User', { required: true, requiredFor: 'identity' })
  childUserId: string = '';
  @crossPackageRef('@happyvertical/smrt-profiles:Profile')
  childProfileId: string = '';
  @field({
    description: 'Canonical authorized bounds.',
    type: 'text',
    readonly: true,
  })
  boundsJson: string = '';
  @field({
    description: 'Immutable bounds digest.',
    type: 'text',
    readonly: true,
  })
  boundsDigest: string = '';
  @field({
    description: 'Canonical retry request digest.',
    type: 'text',
    readonly: true,
  })
  requestDigest: string = '';
  @field({
    description: 'Tenant-scoped issuance retry key.',
    type: 'text',
    readonly: true,
  })
  idempotencyKey: string = '';
  @field({
    description: 'Terminal trusted lifecycle reconciliation timestamp.',
    type: 'datetime',
    nullable: true,
    readonly: true,
  })
  revokedAt: Date | null = null;
  constructor(options: CredentialDelegationBindingOptions = {}) {
    super(options);
    if (options.revokedAt !== undefined) this.revokedAt = options.revokedAt;
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.issuerUserId !== undefined)
      this.issuerUserId = options.issuerUserId;
    if (options.approvingHumanUserId !== undefined)
      this.approvingHumanUserId = options.approvingHumanUserId;
    if (options.approvingHumanProfileId !== undefined)
      this.approvingHumanProfileId = options.approvingHumanProfileId;
    if (options.appointmentId !== undefined)
      this.appointmentId = options.appointmentId;
    if (options.appointmentRevision !== undefined)
      this.appointmentRevision = options.appointmentRevision;
    if (options.parentCredentialId !== undefined)
      this.parentCredentialId = options.parentCredentialId;
    if (options.childCredentialId !== undefined)
      this.childCredentialId = options.childCredentialId;
    if (options.executionCredentialId !== undefined)
      this.executionCredentialId = options.executionCredentialId;
    if (options.childUserId !== undefined)
      this.childUserId = options.childUserId;
    if (options.childProfileId !== undefined)
      this.childProfileId = options.childProfileId;
    if (options.boundsJson !== undefined) this.boundsJson = options.boundsJson;
    if (options.boundsDigest !== undefined)
      this.boundsDigest = options.boundsDigest;
    if (options.requestDigest !== undefined)
      this.requestDigest = options.requestDigest;
    if (options.idempotencyKey !== undefined)
      this.idempotencyKey = options.idempotencyKey;
  }
}
