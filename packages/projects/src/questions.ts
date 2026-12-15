/**
 * `@happyvertical/smrt-projects/questions`: questions, decisions and the
 * waiting list without the rest of the package. Importing it registers only
 * these tables; listing it in `consumer.packages` migrates only these.
 *
 * Do not import the package root or a barrel from this module graph.
 *
 * @packageDocumentation
 */
import './questions/register.js';

export { ProjectDecisionCollection } from './collections/ProjectDecisions.js';
export { ProjectGovernanceEventCollection } from './collections/ProjectGovernanceEvents.js';
export { ProjectQuestionEffectCollection } from './collections/ProjectQuestionEffects.js';
export { ProjectQuestionCollection } from './collections/ProjectQuestions.js';
export { ProjectWaitingItemCollection } from './collections/ProjectWaitingItems.js';
export { ProjectDecision } from './models/ProjectDecision.js';
export { ProjectGovernanceEvent } from './models/ProjectGovernanceEvent.js';
export { ProjectQuestion } from './models/ProjectQuestion.js';
export {
  ProjectQuestionEffect,
  type ProjectQuestionEffectStatus,
} from './models/ProjectQuestionEffect.js';
export { ProjectWaitingItem } from './models/ProjectWaitingItem.js';
export * from './project-governance-types.js';
export {
  createProjectQuestionsAttentionSource,
  type ProjectQuestionsAttentionProject,
  type ProjectQuestionsAttentionRow,
  type ProjectQuestionsAttentionScope,
  type ProjectQuestionsAttentionSource,
  type ProjectQuestionsAttentionSourceOptions,
} from './questions/attention.js';
export {
  parseProjectQuestionCommand,
  projectQuestionCliUsage,
  runProjectQuestionCommand,
} from './questions/cli.js';
export {
  inferProjectQuestionMediaKind,
  type ProjectQuestionAsset,
  type ProjectQuestionAssetResolver,
} from './questions/media.js';
export {
  PROJECT_QUESTION_OPERATIONS,
  type ProjectQuestionJsonSchema,
  type ProjectQuestionOperation,
  type ProjectQuestionOperationName,
  validateProjectQuestionInput,
} from './questions/operations.js';
export {
  type ProjectQuestionErrorCode,
  ProjectQuestionNotFoundError,
  ProjectQuestionsService,
  projectQuestionErrorCode,
} from './questions/service.js';
export {
  createProjectQuestionSurface,
  describeProjectQuestionError,
  matchProjectQuestionRoute,
  type ProjectQuestionHostTool,
  type ProjectQuestionSurface,
  type ProjectQuestionSurfaceCall,
  ProjectQuestionSurfaceError,
  type ProjectQuestionSurfaceErrorCode,
  type ProjectQuestionSurfaceOptions,
} from './questions/surface.js';
export type * from './questions/types.js';
export * from './questions/waiting-details.js';
export {
  ProjectGovernanceAuthorizationError,
  ProjectGovernanceConflictError,
  ProjectGovernanceService,
  type ProjectQuestionAnswerRequest,
  type ProjectQuestionWriteHook,
} from './services/project-governance-service.js';
