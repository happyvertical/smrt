import { SmrtCollection, type SmrtCreateInput } from '@happyvertical/smrt-core';
import {
  ContentGovernanceProfile,
  type ContentGovernanceProfileOptions,
} from './content-governance-profile';
import { getByTenantKey } from './tenant-keyed-lookup';

// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: The inherited collection method already passes raw requirements to the model constructor.
export class ContentGovernanceProfileCollection extends SmrtCollection<ContentGovernanceProfile> {
  static readonly _itemClass = ContentGovernanceProfile;

  /**
   * The effective profile for `key`: the tenant's own row (`options.tenantId`,
   * else the active tenant context), else the global (NULL-tenant) default.
   * Keys are unique per tenant (#3305 M1), so this never returns another
   * tenant's row; without a tenant only a global row is returned.
   */
  async getByKey(
    key: string,
    options: { tenantId?: string | null } = {},
  ): Promise<ContentGovernanceProfile | null> {
    return getByTenantKey(this, 'key', key, {
      tenantId: options.tenantId,
      globalFallback: true,
      label: 'ContentGovernanceProfileCollection.getByKey',
    });
  }
}

type WithProfileRequirements<Input> = {
  [Field in keyof Input]: Field extends 'requirements'
    ? Required<ContentGovernanceProfileOptions>['requirements']
    : Input[Field];
};

export interface ContentGovernanceProfileCollection {
  /** Create a profile with structured requirements or their serialized JSON. */
  create(
    options: WithProfileRequirements<SmrtCreateInput<ContentGovernanceProfile>>,
    context?: Parameters<SmrtCollection<ContentGovernanceProfile>['create']>[1],
  ): Promise<ContentGovernanceProfile>;
}
