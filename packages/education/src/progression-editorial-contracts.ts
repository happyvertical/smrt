import type { DatabaseInterface } from '@happyvertical/sql';

export interface ProgressionEditorialActor {
  actorUserId: string;
  tenantId: string;
}

export const PROGRESSION_EDITORIAL_ACTIONS = [
  'education.progression.read',
  'education.progression.author',
  'education.progression.mapping.read',
  'education.progression.mapping.author',
  'education.progression.mapping.review',
] as const;
export type ProgressionEditorialAction =
  (typeof PROGRESSION_EDITORIAL_ACTIONS)[number];

export type ProgressionEditorialAuthorizer = (
  request: ProgressionEditorialActor &
    Partial<Omit<ProgressionMappingSelector, 'progressionKey'>> & {
      executor: DatabaseInterface;
      action: ProgressionEditorialAction;
      progressionKey: string;
    },
) => boolean | Promise<boolean>;

export interface ProgressionStage {
  stageKey: string;
  title: string;
}

export interface ProgressionSkill {
  skillKey: string;
  skillRevision: string;
  title: string;
  stageKeys: readonly string[];
  prerequisiteSkillKeys: readonly string[];
}

export interface ProgressionLesson {
  lessonKey: string;
  title: string;
  skillKeys: readonly string[];
}

export interface ProgressionSkillRef {
  skillKey: string;
  skillRevision: string;
  stageKey: string;
}

export interface ProgressionItemRef {
  itemKey: string;
  itemRevision: number;
}

/** A host-owned item revision with a stable identifier for its task/answer evidence. */
export interface ProgressionItem extends ProgressionItemRef {
  evidenceKey: string;
  skillRefs?: readonly ProgressionSkillRef[];
}

export interface ProgressionEditionRef {
  editionKey: string;
  editionRevision: number;
}

export interface ProgressionEdition extends ProgressionEditionRef {
  itemRefs: readonly ProgressionItemRef[];
}

export interface ProgressionSelector {
  progressionKey: string;
  revision: number;
}

export interface ProgressionContent {
  title: string;
  stages: readonly ProgressionStage[];
  skills: readonly ProgressionSkill[];
  lessons?: readonly ProgressionLesson[];
  items?: readonly ProgressionItem[];
  editions?: readonly ProgressionEdition[];
}

export interface AppendProgressionInput extends ProgressionContent {
  progressionKey: string;
  /** Null creates a new progression; otherwise the current head must match this revision. */
  expectedRevision: number | null;
}

export interface ProgressionView
  extends ProgressionSelector,
    Required<ProgressionContent> {
  authorUserId: string;
  recordedAt: string;
}

export const PROGRESSION_MAPPING_COVERAGES = [
  'direct',
  'partial',
  'conditional',
  'absent',
] as const;
export type ProgressionMappingCoverage =
  (typeof PROGRESSION_MAPPING_COVERAGES)[number];

export interface ProgressionMappingOutcome {
  outcomeKey: string;
  title: string;
  localAddition?: boolean;
}

export interface ProgressionMappingDecision {
  stageKey: string;
  skillKey: string;
  /** Null explicitly records no outcome; only allowed for absent coverage. */
  outcomeKey: string | null;
  coverage: ProgressionMappingCoverage;
  note?: string;
}

export interface ProgressionMappingIdentity extends ProgressionSelector {
  jurisdiction: string;
  source: string;
  /** Supply both edition fields to scope the mapping to an exact edition. */
  editionKey?: string;
  editionRevision?: number;
  /** Opaque bounded label for an exact period. The service does no period inference. */
  effectivePeriod: string;
}

export interface ProgressionMappingSelector extends ProgressionMappingIdentity {
  mappingRevision?: number;
}

export interface ProgressionMappingContent {
  sourceUrl?: string;
  reviewStatus: 'draft' | 'reviewed';
  /** Calendar date in YYYY-MM-DD form. Required exactly when reviewed. */
  reviewedOn?: string;
  outcomes: readonly ProgressionMappingOutcome[];
  decisions: readonly ProgressionMappingDecision[];
  lessonOrder?: readonly string[];
  orderRationale?: string;
}

export interface AppendProgressionMappingInput
  extends ProgressionMappingIdentity,
    ProgressionMappingContent {
  /** Null creates a mapping; otherwise the latest editorial mapping revision must match. */
  expectedRevision: number | null;
}

export interface ProgressionMappingView
  extends ProgressionMappingIdentity,
    ProgressionMappingContent {
  mappingRevision: number;
  authorUserId: string;
  recordedAt: string;
}

export class ProgressionEditorialAuthorizationError extends Error {
  constructor() {
    super('Progression editorial access denied');
    this.name = 'ProgressionEditorialAuthorizationError';
  }
}

export class ProgressionEditorialValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProgressionEditorialValidationError';
  }
}

export class ProgressionEditorialConflictError extends Error {
  constructor() {
    super(
      'Progression editorial head changed; read the latest revision and retry',
    );
    this.name = 'ProgressionEditorialConflictError';
  }
}
