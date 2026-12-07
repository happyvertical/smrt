/**
 * RoadmapWorkLink: a reference from a roadmap item to outside work.
 *
 * Work items are not modelled here. The link holds only an opaque
 * `(externalType, externalId)` pair; the work side reports completion
 * through `reportLinkCompleted`, and an item whose links are all complete
 * completes with them.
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

/** Constructor options for {@link RoadmapWorkLink}. */
export interface RoadmapWorkLinkOptions extends SmrtObjectOptions {
  tenantId?: string;
  itemId?: string;
  externalType?: string;
  externalId?: string;
  completed?: boolean;
  completedAt?: Date | null;
}

/** A link to outside work. Written only by `RoadmapService`. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'roadmaps_work_links',
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'], skipApiCheck: true },
  indexes: [
    {
      name: 'roadmaps_work_links_ref_key',
      columns: ['tenantId', 'itemId', 'externalType', 'externalId'],
      unique: true,
    },
    {
      name: 'roadmaps_work_links_external_idx',
      columns: ['tenantId', 'externalType', 'externalId'],
    },
  ],
})
export class RoadmapWorkLink extends SmrtObject {
  /** Owning tenant. */
  @tenantId()
  tenantId: string = '';

  /** The roadmap item the work is for. */
  @field({ description: 'The roadmap item this work is for.' })
  @foreignKey(RoadmapItem, {
    required: true,
    requiredFor: 'integrity',
    onDelete: 'CASCADE',
  })
  itemId: string = '';

  /** What kind of work record it is, in the work system's words. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'integrity',
    description: 'What kind of work record this is.',
  })
  externalType: string = '';

  /** The work record's id. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'integrity',
    description: 'The id of the work record.',
  })
  externalId: string = '';

  /** The work record finished. */
  @field({
    type: 'boolean',
    description: 'Whether the work record is finished.',
  })
  completed: boolean = false;

  /** When the work record finished. */
  @field({
    type: 'datetime',
    nullable: true,
    description: 'When the work record finished.',
  })
  completedAt: Date | null = null;

  constructor(options: RoadmapWorkLinkOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.itemId !== undefined) this.itemId = options.itemId;
    if (options.externalType !== undefined)
      this.externalType = options.externalType;
    if (options.externalId !== undefined) this.externalId = options.externalId;
    if (options.completed !== undefined) this.completed = options.completed;
    if (options.completedAt !== undefined)
      this.completedAt = options.completedAt;
  }
}
