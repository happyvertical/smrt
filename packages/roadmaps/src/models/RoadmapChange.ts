/**
 * RoadmapChange: the attribution ledger. One row per change, naming who
 * made it (an agent or a person) and what moved.
 *
 * Rows outlive the item they describe, so `itemId` is a plain id, not a
 * foreign key. Only `RoadmapService` appends; the surface is read-only.
 *
 * @packageDocumentation
 */

import {
  field,
  SmrtObject,
  type SmrtObjectOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import type { RoadmapActorKind, RoadmapChangeAction } from '../types.js';

/** Constructor options for {@link RoadmapChange}. */
export interface RoadmapChangeOptions extends SmrtObjectOptions {
  tenantId?: string;
  metaType?: string;
  metaId?: string;
  itemId?: string | null;
  action?: RoadmapChangeAction;
  actorKind?: RoadmapActorKind;
  actorId?: string;
  fromValue?: string;
  toValue?: string;
  note?: string;
  occurredAt?: Date | null;
}

/** One entry of a roadmap's change ledger. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'roadmaps_changes',
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'], skipApiCheck: true },
  indexes: [
    {
      name: 'roadmaps_changes_subject_idx',
      columns: ['tenantId', 'metaType', 'metaId', 'occurredAt'],
    },
    {
      name: 'roadmaps_changes_item_idx',
      columns: ['tenantId', 'itemId', 'occurredAt'],
    },
  ],
})
export class RoadmapChange extends SmrtObject {
  /** Owning tenant. */
  @tenantId()
  tenantId: string = '';

  /** Subject type. */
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

  /** The item changed; null for group or template changes. */
  @field({
    type: 'text',
    nullable: true,
    description: 'The item that changed, if the change was to one item.',
  })
  itemId: string | null = null;

  /** What happened. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'integrity',
    description: 'What was done.',
  })
  action: RoadmapChangeAction = 'item_updated';

  /** Whether an agent or a person acted. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'integrity',
    description: 'Whether an agent or a person made the change.',
  })
  actorKind: RoadmapActorKind = 'agent';

  /** Who acted. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'integrity',
    description: 'Who made the change.',
  })
  actorId: string = '';

  /** Value before, as text. */
  @field({ type: 'text', description: 'The value before the change.' })
  fromValue: string = '';

  /** Value after, as text. */
  @field({ type: 'text', description: 'The value after the change.' })
  toValue: string = '';

  /** Free-text note. */
  @field({ type: 'text', description: 'A note about the change.' })
  note: string = '';

  /** When it happened. */
  @field({
    type: 'datetime',
    nullable: true,
    description: 'When the change happened.',
  })
  occurredAt: Date | null = null;

  constructor(options: RoadmapChangeOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.metaType !== undefined) this.metaType = options.metaType;
    if (options.metaId !== undefined) this.metaId = options.metaId;
    if (options.itemId !== undefined) this.itemId = options.itemId;
    if (options.action !== undefined) this.action = options.action;
    if (options.actorKind !== undefined) this.actorKind = options.actorKind;
    if (options.actorId !== undefined) this.actorId = options.actorId;
    if (options.fromValue !== undefined) this.fromValue = options.fromValue;
    if (options.toValue !== undefined) this.toValue = options.toValue;
    if (options.note !== undefined) this.note = options.note;
    if (options.occurredAt !== undefined) this.occurredAt = options.occurredAt;
  }
}
