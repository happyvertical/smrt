/**
 * RoadmapBlocker: the one "blocked by" link between two items.
 *
 * A requirement and a blocker are the same link: `itemId` cannot finish
 * until `blockedByItemId` is done or not applicable. Both ends are items of
 * the same subject. The service refuses cycles and self-links on write.
 *
 * @packageDocumentation
 */

import {
  field,
  foreignKey,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import { RoadmapItem } from './RoadmapItem.js';

/** Constructor options for {@link RoadmapBlocker}. */
export interface RoadmapBlockerOptions extends SmrtObjectOptions {
  tenantId?: string;
  metaType?: string;
  metaId?: string;
  itemId?: string;
  blockedByItemId?: string;
}

/** A "blocked by" link. Written only by `RoadmapService`. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'roadmaps_blockers',
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'], skipApiCheck: true },
  indexes: [
    {
      name: 'roadmaps_blockers_pair_key',
      columns: ['tenantId', 'itemId', 'blockedByItemId'],
      unique: true,
    },
    {
      name: 'roadmaps_blockers_blocker_idx',
      columns: ['tenantId', 'blockedByItemId'],
    },
    {
      name: 'roadmaps_blockers_subject_idx',
      columns: ['tenantId', 'metaType', 'metaId'],
    },
  ],
})
export class RoadmapBlocker extends SmrtObject {
  /** Owning tenant. */
  @tenantId()
  tenantId: string = '';

  /** Subject type, copied from the items so one roadmap loads in one query. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'integrity',
    description: 'What kind of thing the roadmap belongs to.',
  })
  metaType: string = '';

  /** Subject id. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'integrity',
    description: 'Which thing the roadmap belongs to.',
  })
  metaId: string = '';

  /** The item that has to wait. */
  @field({ description: 'The item that has to wait.' })
  @foreignKey(RoadmapItem, {
    required: true,
    requiredFor: 'integrity',
    onDelete: 'CASCADE',
  })
  itemId: string = '';

  /** The item it waits for. */
  @field({ description: 'The item it is waiting for.' })
  @foreignKey(RoadmapItem, {
    required: true,
    requiredFor: 'integrity',
    onDelete: 'CASCADE',
  })
  blockedByItemId: string = '';

  constructor(options: RoadmapBlockerOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.metaType !== undefined) this.metaType = options.metaType;
    if (options.metaId !== undefined) this.metaId = options.metaId;
    if (options.itemId !== undefined) this.itemId = options.itemId;
    if (options.blockedByItemId !== undefined)
      this.blockedByItemId = options.blockedByItemId;
  }
}
