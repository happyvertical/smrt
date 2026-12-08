/**
 * Shared types, constants and errors for `@happyvertical/smrt-roadmaps`.
 *
 * @packageDocumentation
 */

/**
 * Item progress. `not_applicable` counts as satisfied for dependants.
 * `proposed` is a suggestion awaiting acceptance: never ready, never blocking,
 * never counted as required.
 */
export const ROADMAP_ITEM_STATUSES = [
  'proposed',
  'not_started',
  'in_progress',
  'done',
  'not_applicable',
] as const;

/** One of {@link ROADMAP_ITEM_STATUSES}. */
export type RoadmapItemStatus = (typeof ROADMAP_ITEM_STATUSES)[number];

/** Who is acting: a person, or an agent (every non-person caller). */
export const ROADMAP_ACTOR_KINDS = ['agent', 'person'] as const;

/** One of {@link ROADMAP_ACTOR_KINDS}. */
export type RoadmapActorKind = (typeof ROADMAP_ACTOR_KINDS)[number];

/** Owner sign-off progress of an item that needs it. */
export const ROADMAP_SIGN_OFF_STATES = [
  'none',
  'requested',
  'confirmed',
] as const;

/** One of {@link ROADMAP_SIGN_OFF_STATES}. */
export type RoadmapSignOffState = (typeof ROADMAP_SIGN_OFF_STATES)[number];

/** Every action recorded in the change ledger. */
export const ROADMAP_CHANGE_ACTIONS = [
  'item_added',
  'item_accepted',
  'item_updated',
  'item_removed',
  'status_changed',
  'evidence_added',
  'sign_off_requested',
  'sign_off_confirmed',
  'blocker_added',
  'blocker_removed',
  'waiting_set',
  'waiting_cleared',
  'work_linked',
  'work_unlinked',
  'work_link_completed',
  'group_added',
  'group_removed',
  'group_renamed',
  'template_applied',
] as const;

/** One of {@link ROADMAP_CHANGE_ACTIONS}. */
export type RoadmapChangeAction = (typeof ROADMAP_CHANGE_ACTIONS)[number];

/** The subject a roadmap belongs to (any record, by qualified type and id). */
export interface RoadmapSubject {
  /** Qualified class name or any stable type string. */
  metaType: string;
  /** The subject's id. */
  metaId: string;
}

/** The acting principal of one service call. */
export interface RoadmapActor {
  /** Tenant every statement is scoped to. */
  tenantId: string;
  /** `person` only when the host proved a person; otherwise `agent`. */
  kind: RoadmapActorKind;
  /** Stable user, profile or agent id recorded on every change. */
  id: string;
}

/** Group keys seeded for every subject. */
export const DEFAULT_ROADMAP_GROUPS = [
  { key: 'product', name: 'Product' },
  { key: 'design', name: 'Design' },
  { key: 'legal', name: 'Legal' },
  { key: 'financial', name: 'Financial' },
  { key: 'support', name: 'Support' },
  { key: 'marketing', name: 'Marketing' },
  { key: 'operations', name: 'Operations' },
] as const;

/**
 * Where each of Work's eleven product-scorecard areas lands in the default
 * group set (happyvertical.com `packages/work` `SCORECARD_AREAS`). Plain
 * strings: this package does not depend on Work.
 */
export const WORK_SCORECARD_AREA_GROUPS = {
  identity_brand: 'design',
  accounts_handles: 'operations',
  website: 'marketing',
  marketing_assets: 'marketing',
  user_documentation: 'support',
  support: 'support',
  legal_trust: 'legal',
  commerce: 'financial',
  email: 'operations',
  quality_operations: 'operations',
  measurement: 'product',
} as const;

/** Stable machine codes of {@link RoadmapError}. */
export type RoadmapErrorCode =
  | 'ROADMAP_INVALID'
  | 'ROADMAP_NOT_FOUND'
  | 'ROADMAP_CONFLICT'
  | 'ROADMAP_CYCLE'
  | 'ROADMAP_FORBIDDEN'
  | 'ROADMAP_SIGN_OFF_REQUIRES_PERSON';

/** A refused roadmap operation, with an HTTP-like status for transports. */
export class RoadmapError extends Error {
  /** Stable machine code. */
  readonly code: RoadmapErrorCode;
  /** HTTP-like status the generated transports serialize. */
  readonly status: number;

  constructor(code: RoadmapErrorCode, message: string) {
    super(message);
    this.name = 'RoadmapError';
    this.code = code;
    this.status =
      code === 'ROADMAP_NOT_FOUND'
        ? 404
        : code === 'ROADMAP_INVALID'
          ? 400
          : code === 'ROADMAP_CONFLICT' || code === 'ROADMAP_CYCLE'
            ? 409
            : 403;
  }
}

/** Derived, never stored, readiness of one item. */
export interface RoadmapItemState {
  /** Item id. */
  itemId: string;
  /** Status is `done`. */
  done: boolean;
  /** Status is `not_applicable`. */
  notApplicable: boolean;
  /** Open, nothing blocking, nothing waiting on the owner. */
  ready: boolean;
  /** Open and at least one requirement is unsatisfied. */
  blocked: boolean;
  /** The first unsatisfied requirement (by sort order), or `null`. */
  blockedByItemId: string | null;
  /** Every unsatisfied direct requirement. */
  blockerItemIds: string[];
  /** Open and a free-text owner wait is recorded. */
  waitingOnOwner: boolean;
  /** Owner sign-off was requested and no person has confirmed it. */
  signOffPending: boolean;
}

/** One item as plain data, with its derived state. */
export interface RoadmapItemView {
  /** Item id. */
  id: string;
  /** Subject type. */
  metaType: string;
  /** Subject id. */
  metaId: string;
  /** The one group the item sits in. */
  groupKey: string;
  /** Short title. */
  title: string;
  /** Longer description. */
  summary: string;
  /** Stored progress. */
  status: RoadmapItemStatus;
  /** Position in the flat list. */
  sortOrder: number;
  /** Evidence and notes. */
  evidence: string;
  /** Other items are required for this one. */
  isMilestone: boolean;
  /** Only a person can complete it. */
  needsOwnerSignOff: boolean;
  /** Sign-off progress. */
  signOffState: RoadmapSignOffState;
  /** Free-text wait outside the roadmap. */
  waitingNote: string;
  /** Who the wait is on. */
  waitingOwner: string;
  /** Template that seeded the item. */
  templateKey: string | null;
  /** Item key inside the template. */
  templateItemKey: string | null;
  /** Kind of the last actor. */
  lastActorKind: RoadmapActorKind;
  /** Id of the last actor. */
  lastActorId: string;
  /** Direct requirement ids ("blocked by"). */
  requires: string[];
  /** Derived readiness. */
  state: RoadmapItemState;
}

/** Result of the "needed for" query. */
export interface RoadmapNeededFor {
  /** The item asked about. */
  item: RoadmapItemView;
  /** Every transitive requirement, once each, in dependency order. */
  requirements: RoadmapItemView[];
  /** Counts over the flattened requirements. */
  counts: { total: number; satisfied: number; open: number };
  /** True when every transitive requirement is satisfied. */
  go: boolean;
}

/** Items of one group with counts. */
export interface RoadmapGroupSummary {
  /** Group key. */
  key: string;
  /** Group name. */
  name: string;
  /** Group position. */
  sortOrder: number;
  /** Counts of the group's items by status. */
  counts: {
    total: number;
    done: number;
    open: number;
    notApplicable: number;
    proposed: number;
  };
  /** The group's items. */
  items: RoadmapItemView[];
}
