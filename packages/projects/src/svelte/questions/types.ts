/**
 * Shapes the question screens take. Type-only imports from the questions
 * modules: nothing here pulls models or the service into a browser bundle.
 */
import type {
  ProjectContextReference,
  ProjectGovernanceOwner,
  ProjectQuestionMedia,
  ProjectQuestionOption,
  ProjectQuestionStatus,
} from '../../project-governance-types.js';
import type { ProjectQuestionOperationName } from '../../questions/operations.js';
import type {
  ProjectQuestionAnswerCommand,
  ProjectQuestionAskInput,
  ProjectQuestionHistoryEntry,
  ProjectQuestionListInput,
  ProjectQuestionRecord,
  ProjectQuestionTarget,
} from '../../questions/types.js';
import type {
  ProjectWaitingDetails,
  ProjectWaitingUrgency,
} from '../../questions/waiting-details.js';

export type {
  ProjectContextReference,
  ProjectGovernanceOwner,
  ProjectQuestionAnswerCommand,
  ProjectQuestionAskInput,
  ProjectQuestionHistoryEntry,
  ProjectQuestionListInput,
  ProjectQuestionMedia,
  ProjectQuestionOperationName,
  ProjectQuestionOption,
  ProjectQuestionRecord,
  ProjectQuestionStatus,
  ProjectQuestionTarget,
  ProjectWaitingDetails,
  ProjectWaitingUrgency,
};

/**
 * One method per registry operation, with the registry's input and result
 * shapes. A host may supply its own; `createProjectQuestionsRestClient` talks
 * to the REST adapter.
 */
export interface ProjectQuestionsClient {
  ask(
    input: ProjectQuestionAskInput,
  ): Promise<{ question: ProjectQuestionRecord; replay: boolean }>;
  get(input: {
    questionId: string;
  }): Promise<{ question: ProjectQuestionRecord }>;
  list(
    input?: ProjectQuestionListInput,
  ): Promise<{ items: ProjectQuestionRecord[]; total: number }>;
  count(input?: {
    target?: ProjectQuestionTarget;
    owner?: ProjectGovernanceOwner;
  }): Promise<{ questions: number; waiting: number }>;
  answer(
    input: ProjectQuestionAnswerCommand,
  ): Promise<{ question: ProjectQuestionRecord; replay: boolean }>;
  retryEffect(input: {
    questionId: string;
  }): Promise<{ question: ProjectQuestionRecord }>;
  dismiss(input: {
    questionId: string;
    expectedRevision: number;
    note: string;
  }): Promise<{ question: ProjectQuestionRecord }>;
  reopen(input: {
    questionId: string;
    expectedRevision: number;
    note?: string;
  }): Promise<{ question: ProjectQuestionRecord }>;
  assign(input: {
    questionId: string;
    expectedRevision: number;
    owner: ProjectGovernanceOwner | null;
    note?: string;
  }): Promise<{ question: ProjectQuestionRecord }>;
  history(input: {
    questionId: string;
  }): Promise<{ entries: ProjectQuestionHistoryEntry[] }>;
}

/** An owner the host allows a question to be assigned to. */
export interface ProjectQuestionOwnerChoice extends ProjectGovernanceOwner {
  label: string;
}

/** What the host knows that the question record does not. */
export interface ProjectQuestionsHost {
  client: ProjectQuestionsClient;
  /**
   * Turn a stored media reference into a URL this person may load. Without it,
   * or when it returns nothing, no media is requested.
   */
  resolveMediaUrl?: (
    media: ProjectQuestionMedia,
    question: ProjectQuestionRecord,
  ) => string | null | undefined | Promise<string | null | undefined>;
  /** Name (and optionally link) the record a question is about. */
  describeTarget?: (
    target: ProjectQuestionTarget,
  ) => { label: string; href?: string } | null | undefined;
  /** Name a person, agent or system. Default: its type. */
  describeActor?: (actor: ProjectGovernanceOwner) => string | null | undefined;
  /** Owners offered by the assign control; the control is hidden without any. */
  owners?: readonly ProjectQuestionOwnerChoice[];
  /**
   * Hide an action this person cannot take. Display only: the server decides.
   * Default: every action is offered.
   */
  can?: (
    operation: ProjectQuestionOperationName,
    question: ProjectQuestionRecord,
  ) => boolean;
  /**
   * `false` registers no WebMCP tools from these screens. Default: they are
   * registered while a screen is mounted.
   */
  agentTools?: boolean;
  /**
   * Asked before a WebMCP write runs. Default: a dialog on the page. Return
   * `true` without asking only where the agent runtime has already had the
   * person confirm this call.
   */
  confirmToolWrite?: (request: {
    operation: ProjectQuestionOperationName;
    input: Record<string, unknown>;
  }) => boolean | Promise<boolean>;
  /** Called after a successful write, e.g. to refresh navigation badges. */
  onchange?: (
    question: ProjectQuestionRecord,
    operation: ProjectQuestionOperationName,
  ) => void;
}
