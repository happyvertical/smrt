import '../__smrt-register__.js';
import {
  crossPackageRef,
  field,
  SmrtObject,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy/decorators';

const writable = new WeakSet<VerifiedSmsEndpoint>();

/** Protected, service-owned state for one person's SMS destination in their tenant. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'verified_sms_endpoints',
  sensitive: true,
  api: false,
  cli: false,
  mcp: false,
  indexes: [
    {
      name: 'verified_sms_endpoints_owner_uq',
      columns: ['tenantId', 'userId'],
      unique: true,
    },
    {
      name: 'verified_sms_endpoints_destination_uq',
      columns: ['tenantId', 'verifiedDestination'],
      unique: true,
    },
  ],
})
export class VerifiedSmsEndpoint extends SmrtObject {
  static readonly commandWriteContract = {
    owner: 'VerifiedSmsEndpointService',
    refusal: 'Verified SMS endpoints are service-owned.',
  } as const;

  @tenantId()
  tenantId = '';

  @crossPackageRef('@happyvertical/smrt-users:User', {
    required: true,
    requiredFor: 'identity',
  })
  userId = '';

  @crossPackageRef('@happyvertical/smrt-profiles:Profile', {
    required: true,
    requiredFor: 'identity',
  })
  profileId = '';

  /** Opaque identity of this attempt and of the resulting verified binding. */
  @field({ required: true, requiredFor: 'idempotency' })
  revision = '';

  @field({ type: 'text', nullable: true, sensitive: true })
  pendingDestination: string | null = null;

  @field({ type: 'datetime', nullable: true })
  attemptExpiresAt: Date | null = null;

  /** Private external reservation, opaque reference, or consumed marker. */
  @field({ type: 'text', nullable: true, sensitive: true })
  externalAttempt: string | null = null;

  /** One currently claimed number. The unique index arbitrates parallel claims. */
  @field({ type: 'text', nullable: true, sensitive: true })
  verifiedDestination: string | null = null;

  @field({ type: 'datetime', nullable: true })
  verifiedUntil: Date | null = null;

  override async save(options?: SmrtSaveOptions): Promise<this> {
    if (!writable.delete(this))
      throw new Error('Verified SMS endpoints are service-owned.');
    return super.save(options);
  }

  override async delete(): Promise<never> {
    throw new Error('Verified SMS endpoints are service-owned.');
  }
}

/** @internal A one-use write permission for the owning service, never a package export. */
export async function persistVerifiedSmsEndpoint(
  endpoint: VerifiedSmsEndpoint,
): Promise<void> {
  writable.add(endpoint);
  try {
    await endpoint.save();
  } finally {
    writable.delete(endpoint);
  }
}
