import type { ExternalProjectRef } from '@happyvertical/smrt-types';
import type { ProjectQuestionEffectStatus } from '../models/ProjectQuestionEffect.js';
import type {
  ProjectContextReference,
  ProjectGovernanceActor,
  ProjectGovernanceOwner,
  ProjectGovernanceVisibility,
  ProjectQuestionMedia,
  ProjectQuestionOption,
  ProjectQuestionStatus,
} from '../project-governance-types.js';
import type { ProjectQuestionAssetResolver } from './media.js';
import type {
  ProjectWaitingDetails,
  ProjectWaitingSpend,
  ProjectWaitingUrgency,
} from './waiting-details.js';

/** The host record a question is about. */
export interface ProjectQuestionTarget {
  /** Qualified SMRT class name, e.g. `@scope/app:Asset`. */
  type: string;
  id: string;
}

/** Trusted identity, built by the host from its session or credential. */
export interface ProjectQuestionContext {
  tenantId: string;
  actor: Pick<ProjectGovernanceActor, 'type' | 'id'>;
}

export type ProjectQuestionAction =
  | 'ask'
  | 'list'
  | 'read'
  | 'history'
  | 'answer'
  | 'dismiss'
  | 'supersede'
  | 'reopen'
  | 'assign'
  | 'retry-effect';

/** Facts about an existing question that authorization may depend on. */
export interface ProjectQuestionSubject {
  id: string;
  target: ProjectQuestionTarget;
  status: ProjectQuestionStatus;
  visibility: ProjectGovernanceVisibility;
  owner: ProjectGovernanceOwner | null;
  askedBy: ProjectGovernanceOwner | null;
  /** True when the question has a waiting record. */
  waiting: boolean;
}

export interface ProjectQuestionAuthorizationRequest
  extends ProjectQuestionContext {
  action: ProjectQuestionAction;
  /** Set for `ask`. */
  target?: ProjectQuestionTarget;
  /** Set for every action on an existing question. */
  question?: ProjectQuestionSubject;
  /** `answer` and `retry-effect`: the chosen option, for effect permissions. */
  selectedOptionId?: string;
  /** `ask` and `assign`: the proposed owner (null clears it). */
  owner?: ProjectGovernanceOwner | null;
  /** `ask`: the visibility the question will have. */
  visibility?: ProjectGovernanceVisibility;
  /** `ask`: the question will go on the waiting list. */
  waiting?: boolean;
  /** `ask`: the spend the waiting item requests, if any. */
  spend?: ProjectWaitingSpend | null;
  /** `ask`: proposed cross-product correlation metadata. */
  externalProjectRef?: ExternalProjectRef;
}

/**
 * What `list`/`count` may see: a question matches when its target is in
 * `targets` or its owner is `owner`, and its visibility is in `visibility`.
 * With only `visibility`, every target of those visibilities matches. An empty
 * scope, or an empty `targets`/`visibility` list with nothing else, sees
 * nothing.
 */
export interface ProjectQuestionListScope {
  targets?: readonly ProjectQuestionTarget[];
  owner?: ProjectGovernanceOwner;
  /** Narrows whatever the rest of the scope allows. */
  visibility?: readonly ProjectGovernanceVisibility[];
}

/**
 * Host authorization. Only `true` allows an action. For `list`, a
 * {@link ProjectQuestionListScope} narrows the result instead; anything else
 * denies.
 */
export type ProjectQuestionAuthorizer = (
  request: ProjectQuestionAuthorizationRequest,
) =>
  | boolean
  | ProjectQuestionListScope
  | Promise<boolean | ProjectQuestionListScope>;

export interface ProjectQuestionEffectRequest {
  /** Stable across retries: use it as the effect's idempotency key. */
  effectId: string;
  tenantId: string;
  question: ProjectQuestionSubject;
  selectedOptionId: string;
  answer: string;
  answerMedia: ProjectQuestionMedia | null;
  /** Who answered; the effect must be allowed for this identity. */
  answeredBy: ProjectGovernanceOwner;
  /** Who is running it now (differs from `answeredBy` on a retry). */
  runBy: ProjectGovernanceOwner;
  attempt: number;
  /** An earlier answer to this question already completed an effect. */
  previouslyApplied: boolean;
}

/**
 * Performs what an answer means. Resolve for done, throw for failed. Called
 * only for an authored option, never for free text or `other`.
 */
export type ProjectQuestionAnswerEffect = (
  request: ProjectQuestionEffectRequest,
) => Promise<void>;

export interface ProjectQuestionsServiceOptions {
  /** Without it every operation is refused. */
  authorize?: ProjectQuestionAuthorizer;
  onAnswer?: ProjectQuestionAnswerEffect;
  /** Without it media references are refused. */
  resolveAsset?: ProjectQuestionAssetResolver;
  /** How long a running effect is considered live. Default 5 minutes. */
  effectLeaseMs?: number;
}

export interface ProjectQuestionOptionInput
  extends Omit<ProjectQuestionOption, 'media'> {
  media?: { assetId: string; label?: string };
}

export interface ProjectQuestionAskInput {
  target: ProjectQuestionTarget;
  prompt: string;
  /** Immutable cross-product correlation metadata. */
  externalProjectRef?: ExternalProjectRef;
  options?: ProjectQuestionOptionInput[];
  owner?: ProjectGovernanceOwner | null;
  visibility?: ProjectGovernanceVisibility;
  contextReferences?: ProjectContextReference[];
  /** Puts the question on the waiting list. */
  waiting?: {
    urgency?: ProjectWaitingUrgency;
    brief: string;
    recommendation: string;
    link?: string;
    spend?: ProjectWaitingDetails['spend'];
  };
  /** Makes a repeated ask return the first question. */
  requestKey?: string;
}

/** Stable automation identity for one execution attempt or state visit. */
export interface ProjectQuestionAttempt {
  cause: string;
  attempt: string;
}

export interface ProjectQuestionAnswerCommand {
  questionId: string;
  expectedRevision: number;
  /** Optional when an option or media supplies the text. */
  answer?: string;
  selectedOptionId?: string;
  mediaAssetId?: string;
  note?: string;
  /** Makes a repeated answer a replay instead of a conflict. */
  requestKey?: string;
}

export interface ProjectQuestionEffectState {
  id: string;
  status: ProjectQuestionEffectStatus;
  /** A runner holds it right now (still `pending`). */
  running: boolean;
  attempts: number;
  selectedOptionId: string;
  lastError: string;
  completedAt: string | null;
}

/** Plain, serializable shape every surface returns. */
export interface ProjectQuestionRecord {
  id: string;
  target: ProjectQuestionTarget;
  prompt: string;
  externalProjectRef?: ExternalProjectRef;
  status: ProjectQuestionStatus;
  revision: number;
  /** Includes the implicit `other` entry when there are choices. */
  options: ProjectQuestionOption[];
  selectedOptionId: string;
  answer: string;
  answerMedia: ProjectQuestionMedia | null;
  owner: ProjectGovernanceOwner | null;
  askedBy: ProjectGovernanceOwner | null;
  visibility: ProjectGovernanceVisibility;
  contextReferences: ProjectContextReference[];
  askedAt: string | null;
  answeredAt: string | null;
  waiting: ProjectWaitingDetails | null;
  /** Effect of the current answer; null when absent, omitted if read-back failed. */
  effect?: ProjectQuestionEffectState | null;
}

export interface ProjectQuestionListInput {
  /** `pending` (default) is open or deferred. */
  status?: ProjectQuestionStatus | 'pending' | 'all';
  target?: ProjectQuestionTarget;
  owner?: ProjectGovernanceOwner;
  /** Only questions with a waiting record. */
  waitingOnly?: boolean;
  /** Default 50, at most 200. */
  limit?: number;
  offset?: number;
}

export interface ProjectQuestionHistoryEntry {
  action: string;
  actor: ProjectGovernanceOwner;
  fromStatus: string;
  toStatus: string;
  revision: number;
  note: string;
  value: string;
  selectedOptionId: string;
  media: ProjectQuestionMedia | null;
  fromOwner: ProjectGovernanceOwner | null;
  toOwner: ProjectGovernanceOwner | null;
  at: string | null;
}
