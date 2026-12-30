import type {
  ActivityAnswer,
  ActivityDefinition,
  ActivityEvaluation,
} from './activity.js';
import { CourseAuthoringError } from './course-authoring-contracts.js';
import type {
  GuardianWorksheetBundle,
  LearnerWorksheetBundle,
  QuestionAssistance,
  QuestionCompletionMode,
} from './question-contracts.js';

/**
 * The learner's answer to one question. Only these members are accepted so a
 * response can never smuggle other data; `choiceIds` must name the revision's
 * choices and `parts` keys its subparts.
 */
export interface QuestionResponseContent {
  /** Structured state submitted through Check or a guardian correction. */
  activity?: ActivityAnswer;
  text?: string;
  numeric?: number;
  choiceIds?: string[];
  parts?: Record<
    string,
    { text?: string; numeric?: number; choiceIds?: string[] }
  >;
}

/** An earned practice target in the learner's assigned edition. */
export interface PreparedActivityReference {
  lessonId: string;
  lessonRevisionId: string;
  questionRevisionId: string;
  worksheetVersionId: string;
}

/** One currently assigned opportunity, linked to its original Check receipt. */
export interface PreparedActivityAssignment extends PreparedActivityReference {
  sourceResponseId: string;
  position: 'sameLesson' | 'laterLesson';
}

/** The two practice opportunities earned by seeing a worked solution. */
export interface PreparedActivityFollowUps {
  sameLesson: PreparedActivityReference;
  laterLesson: PreparedActivityReference;
}

/** Safe to render only after checking the source response and target scope. */
export interface PreparedActivityView extends PreparedActivityReference {
  prompt: string;
  definition: ActivityDefinition;
}

export type ActivityCheckAssistance =
  | { type: 'hint'; index: number; text: string }
  | {
      type: 'solution';
      text: string;
      followUps?: PreparedActivityFollowUps;
    };

/** Immutable public snapshot with the outcome and any help shown on this Check. */
export interface ActivityCheckReceipt {
  prompt: string;
  definition: ActivityDefinition;
  outcome: ActivityEvaluation;
  reviewFlagged: boolean;
  /** The source Check that earned this optional practice attempt. */
  practiceSourceResponseId?: string;
  assistanceShown?: ActivityCheckAssistance;
}

/** Data-only view of one append-only response row. It carries no key or rubric. */
export interface QuestionResponseView {
  id: string;
  learnerId: string;
  enrollmentId: string;
  lessonRevisionId: string | null;
  questionRevisionId: string;
  worksheetVersionId: string;
  /** Groups one attempt and its corrections. */
  episodeId: string;
  attemptNumber: number;
  /** The response this row corrects, or null for a new attempt. */
  previousResponseId: string | null;
  completionMode: QuestionCompletionMode;
  assistance: QuestionAssistance;
  response: QuestionResponseContent;
  activityCheck?: ActivityCheckReceipt;
  actorUserId: string;
  /** True when the author is not the learner (a guardian correction). */
  byGuardian: boolean;
  recordedAt: string;
}

/** Learner reads get the keyless bundle; guardians get the keyed one. */
export interface LessonQuestionResponses {
  worksheet: LearnerWorksheetBundle | GuardianWorksheetBundle;
  responses: QuestionResponseView[];
  preparedActivities?: PreparedActivityAssignment[];
}

/** The effective lesson assignments with structured response history. */
export interface ActivityResponseLessonPage {
  lessons: Array<{ enrollmentId: string; lessonId: string }>;
  nextCursor: string | null;
}

export class QuestionResponseValidationError extends CourseAuthoringError {
  constructor(message: string) {
    super('question-response-invalid', message);
  }
}
/** The question revision is not in the enrollment's effective lesson set. */
export class QuestionResponseScopeError extends CourseAuthoringError {
  constructor() {
    super(
      'question-response-out-of-scope',
      'The question revision is not part of this enrollment effective lesson.',
    );
  }
}
export class QuestionResponseNotFoundError extends CourseAuthoringError {
  constructor() {
    super('question-response-not-found', 'The response was not found.');
  }
}
