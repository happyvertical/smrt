/**
 * RoadmapGroup: one named bucket of a subject's roadmap.
 *
 * Every subject gets the default set (product, design, legal, financial,
 * support, marketing, operations) the first time it is written to, and may
 * add its own. An item sits in exactly one group, by `key`.
 *
 * @packageDocumentation
 */

import {
  field,
  SmrtPolymorphicAssociation,
  type SmrtPolymorphicAssociationOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';

/** Constructor options for {@link RoadmapGroup}. */
export interface RoadmapGroupOptions extends SmrtPolymorphicAssociationOptions {
  tenantId?: string;
  key?: string;
  name?: string;
}

/** A group of one subject's roadmap. Written only by `RoadmapService`. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'roadmaps_groups',
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'], skipApiCheck: true },
  indexes: [
    {
      name: 'roadmaps_groups_subject_key',
      columns: ['tenantId', 'metaType', 'metaId', 'key'],
      unique: true,
    },
  ],
})
export class RoadmapGroup extends SmrtPolymorphicAssociation {
  /** Owning tenant. */
  @tenantId()
  tenantId: string = '';

  /** Stable lower-case key items refer to. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'integrity',
    description: 'The short key items use to say which group they are in.',
  })
  key: string = '';

  /** Display name. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'integrity',
    description: 'The name people see for this group.',
  })
  name: string = '';

  constructor(options: RoadmapGroupOptions = {}) {
    super({ ...options, role: 'group' });
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.key !== undefined) this.key = options.key;
    if (options.name !== undefined) this.name = options.name;
  }
}
