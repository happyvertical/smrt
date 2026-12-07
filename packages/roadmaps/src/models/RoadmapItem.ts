/**
 * RoadmapItem: one entry in a subject's flat roadmap.
 *
 * Rows are written only by `RoadmapService`, which enforces the group, cycle,
 * owner sign-off and attribution rules. The generated surface exposes reads
 * plus the service-backed actions on `RoadmapItemCollection`; generic
 * create, update and delete stay closed so no rule can be skipped.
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
import type {
  RoadmapActorKind,
  RoadmapItemStatus,
  RoadmapSignOffState,
} from '../types.js';

/** Constructor options for {@link RoadmapItem}. */
export interface RoadmapItemOptions extends SmrtPolymorphicAssociationOptions {
  tenantId?: string;
  groupKey?: string;
  title?: string;
  summary?: string;
  status?: RoadmapItemStatus;
  evidence?: string;
  isMilestone?: boolean;
  needsOwnerSignOff?: boolean;
  signOffState?: RoadmapSignOffState;
  waitingNote?: string;
  waitingOwner?: string;
  templateKey?: string | null;
  templateItemKey?: string | null;
  lastActorKind?: RoadmapActorKind;
  lastActorId?: string;
}

/** One item of a subject's roadmap. */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'roadmaps_items',
  api: {
    include: [
      'list',
      'get',
      'roadmapItems',
      'neededFor',
      'itemsByGroup',
      'readyToStart',
      'blockedItems',
      'waitingOnOwner',
      'itemHistory',
      'availableTemplates',
      'seedGroups',
      'addGroup',
      'removeGroup',
      'renameGroup',
      'addItem',
      'proposeItem',
      'acceptItem',
      'updateItem',
      'setStatus',
      'removeItem',
      'addBlocker',
      'removeBlocker',
      'setWaiting',
      'clearWaiting',
      'attachEvidence',
      'requestSignOff',
      'confirmSignOff',
      'linkWork',
      'unlinkWork',
      'reportLinkCompleted',
      'applyTemplate',
    ],
  },
  mcp: {
    include: [
      'list',
      'get',
      'roadmapItems',
      'neededFor',
      'itemsByGroup',
      'readyToStart',
      'blockedItems',
      'waitingOnOwner',
      'itemHistory',
      'availableTemplates',
      'seedGroups',
      'addGroup',
      'removeGroup',
      'renameGroup',
      'addItem',
      'proposeItem',
      'acceptItem',
      'updateItem',
      'setStatus',
      'removeItem',
      'addBlocker',
      'removeBlocker',
      'setWaiting',
      'clearWaiting',
      'attachEvidence',
      'requestSignOff',
      'confirmSignOff',
      'linkWork',
      'unlinkWork',
      'reportLinkCompleted',
      'applyTemplate',
    ],
  },
  cli: {
    include: [
      'list',
      'get',
      'roadmapItems',
      'neededFor',
      'itemsByGroup',
      'readyToStart',
      'blockedItems',
      'waitingOnOwner',
      'itemHistory',
      'availableTemplates',
      'seedGroups',
      'addGroup',
      'removeGroup',
      'renameGroup',
      'addItem',
      'proposeItem',
      'acceptItem',
      'updateItem',
      'setStatus',
      'removeItem',
      'addBlocker',
      'removeBlocker',
      'setWaiting',
      'clearWaiting',
      'attachEvidence',
      'requestSignOff',
      'confirmSignOff',
      'linkWork',
      'unlinkWork',
      'reportLinkCompleted',
      'applyTemplate',
    ],
    skipApiCheck: true,
  },
  indexes: [
    {
      name: 'roadmaps_items_subject_idx',
      columns: ['tenantId', 'metaType', 'metaId', 'status'],
    },
    {
      name: 'roadmaps_items_template_key',
      columns: [
        'tenantId',
        'metaType',
        'metaId',
        'templateKey',
        'templateItemKey',
      ],
      unique: true,
    },
  ],
})
export class RoadmapItem extends SmrtPolymorphicAssociation {
  /** Owning tenant. */
  @tenantId()
  tenantId: string = '';

  /** The one group this item sits in. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'integrity',
    description: 'Which group of the roadmap this item belongs to.',
  })
  groupKey: string = '';

  /** Short title. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'integrity',
    description: 'A short title for the item.',
  })
  title: string = '';

  /** Longer description. */
  @field({
    type: 'text',
    description: 'What the item is and what finishing it means.',
  })
  summary: string = '';

  /** Stored progress. */
  @field({
    type: 'text',
    required: true,
    requiredFor: 'integrity',
    description:
      'Where the item stands: not started, in progress, done or not applicable.',
  })
  status: RoadmapItemStatus = 'not_started';

  /** Evidence and notes. */
  @field({
    type: 'text',
    description: 'Proof the item is done, and any notes.',
  })
  evidence: string = '';

  /** Whether other items are required for this one. */
  @field({
    type: 'boolean',
    description: 'Whether this item is a milestone other items lead up to.',
  })
  isMilestone: boolean = false;

  /** Only a person can complete the item. */
  @field({
    type: 'boolean',
    description: 'Whether only the owner may mark this item done.',
  })
  needsOwnerSignOff: boolean = false;

  /** Sign-off progress. */
  @field({
    type: 'text',
    description: 'Whether owner sign-off is not asked, asked or confirmed.',
  })
  signOffState: RoadmapSignOffState = 'none';

  /** Free-text wait outside the roadmap. */
  @field({
    type: 'text',
    description: 'What the item is waiting on that is not in the roadmap.',
  })
  waitingNote: string = '';

  /** Who the wait is on. */
  @field({
    type: 'text',
    description: 'Who the wait is on, usually the owner.',
  })
  waitingOwner: string = '';

  /** Template that seeded this item; null for hand-made items. */
  @field({
    type: 'text',
    nullable: true,
    description: 'The template this item came from, if any.',
  })
  templateKey: string | null = null;

  /** Item key inside its template; null for hand-made items. */
  @field({
    type: 'text',
    nullable: true,
    description: 'The item key inside its template, if any.',
  })
  templateItemKey: string | null = null;

  /** Kind of the last actor. */
  @field({
    type: 'text',
    description: 'Whether an agent or a person made the last change.',
  })
  lastActorKind: RoadmapActorKind = 'agent';

  /** Id of the last actor. */
  @field({
    type: 'text',
    description: 'Who made the last change.',
  })
  lastActorId: string = '';

  constructor(options: RoadmapItemOptions = {}) {
    super({ ...options, role: 'item' });
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.groupKey !== undefined) this.groupKey = options.groupKey;
    if (options.title !== undefined) this.title = options.title;
    if (options.summary !== undefined) this.summary = options.summary;
    if (options.status !== undefined) this.status = options.status;
    if (options.evidence !== undefined) this.evidence = options.evidence;
    if (options.isMilestone !== undefined)
      this.isMilestone = options.isMilestone;
    if (options.needsOwnerSignOff !== undefined)
      this.needsOwnerSignOff = options.needsOwnerSignOff;
    if (options.signOffState !== undefined)
      this.signOffState = options.signOffState;
    if (options.waitingNote !== undefined)
      this.waitingNote = options.waitingNote;
    if (options.waitingOwner !== undefined)
      this.waitingOwner = options.waitingOwner;
    if (options.templateKey !== undefined)
      this.templateKey = options.templateKey;
    if (options.templateItemKey !== undefined)
      this.templateItemKey = options.templateItemKey;
    if (options.lastActorKind !== undefined)
      this.lastActorKind = options.lastActorKind;
    if (options.lastActorId !== undefined)
      this.lastActorId = options.lastActorId;
  }
}
