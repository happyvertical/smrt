/**
 * @happyvertical/smrt-projects
 *
 * Provider-agnostic project management models for the SMRT framework.
 *
 * This package provides SMRT-wrapped models for Issues, PullRequests, Repositories,
 * and Projects. It uses @happyvertical/repos and @happyvertical/projects SDK packages
 * for provider-agnostic operations (GitHub, GitLab, etc.).
 *
 * @example
 * ```typescript
 * import {
 *   Repository,
 *   RepositoryCollection,
 *   Issue,
 *   IssueCollection
 * } from '@happyvertical/smrt-projects';
 *
 * // Create a collection
 * const repos = await RepositoryCollection.create({
 *   persistence: { type: 'sql', url: 'projects.db' }
 * });
 *
 * // Get or create a repository
 * const repo = await repos.getOrCreate('happyvertical', 'smrt', {
 *   providerType: 'github',
 *   tokenConfigKey: 'GITHUB_TOKEN'
 * });
 *
 * // Sync repository data
 * await repo.sync();
 *
 * // Discover issues
 * const issues = await repo.getIssues({ state: 'open' });
 *
 * // Incorporate feedback into an issue (Living Spec)
 * const result = await issue.incorporateFeedback({
 *   prompt: 'Synthesize the feedback',
 *   apply: true
 * });
 * ```
 *
 * @packageDocumentation
 */

// Self-register this package's manifest before any @smrt() decorator fires
// downstream. Must come first so the side effect runs ahead of the class
// module loads below. See __smrt-register__.ts for issue #1132 context.
import './__smrt-register__.js';

export {
  WorkItemAssignment,
  WorkItemAssignmentCollection,
  WorkItemClaim,
  WorkItemClaimCollection,
} from './claims/models.js';
export {
  assertWorkItemClaimAllowsMove,
  claimAttribution,
  readLiveWorkItemClaim,
  WORK_ITEM_CLAIM_ATTRIBUTION_LIMITS,
  type WorkItemAssignmentTarget,
  type WorkItemClaimActor,
  type WorkItemClaimAttribution,
  WorkItemClaimError,
  type WorkItemClaimFence,
  type WorkItemClaimOperation,
  type WorkItemClaimsOptions,
  WorkItemClaimsService,
} from './claims/service.js';
// Export collections
export { CommentCollection } from './collections/Comments';
export { DevelopmentRequestHistoryCollection } from './collections/DevelopmentRequestHistories';
export { DevelopmentRequestCollection } from './collections/DevelopmentRequests';
export { IssueCollection } from './collections/Issues';
export { ProjectBoardCollection } from './collections/ProjectBoards.js';
export { ProjectDecisionCollection } from './collections/ProjectDecisions';
export { ProjectGovernanceEventCollection } from './collections/ProjectGovernanceEvents';
export { ProjectIntegrationAuditCollection } from './collections/ProjectIntegrationAudits';
export { ProjectIntegrationCollection } from './collections/ProjectIntegrations';
export { ProjectQuestionEffectCollection } from './collections/ProjectQuestionEffects.js';
export { ProjectQuestionCollection } from './collections/ProjectQuestions';
export { ProjectRepositoryCollection } from './collections/ProjectRepositories';
export { ProjectSpecificationCollection } from './collections/ProjectSpecifications.js';
export { ProjectCollection } from './collections/Projects';
export { ProjectTaskOutcomeCollection } from './collections/ProjectTaskOutcomes.js';
export { ProjectWaitingItemCollection } from './collections/ProjectWaitingItems.js';
export { PullRequestCollection } from './collections/PullRequests';
export { RepositoryCollection } from './collections/Repositories';
export { WorkItemCollection } from './collections/WorkItems';
export { ManagedProjectClient } from './managed-client';
// Major-units → integer minor-units migration (#2401)
export {
  migrateProjectsMoneyToMinorUnits,
  PROJECTS_MONEY_COLUMNS,
  PROJECTS_MONEY_MINOR_UNITS_BACKFILL,
  preflightProjectsMoneyMinorUnits,
} from './migrations/moneyMinorUnits.js';
export {
  migrateProjectBoards,
  PROJECT_BOARDS_BACKFILL,
} from './migrations/projectBoards.js';
export {
  type MigrateWorkItemsOptions,
  migrateWorkItems,
  WORK_ITEMS_BACKFILL,
  type WorkItemsBackfillResult,
} from './migrations/workItems';
// Export models
export { Comment, type CommentOptions } from './models/Comment';
export {
  DevelopmentRequest,
  type DevelopmentRequestOptions,
} from './models/DevelopmentRequest';
export {
  DevelopmentRequestHistory,
  type DevelopmentRequestHistoryOptions,
} from './models/DevelopmentRequestHistory';
export * from './models/delivery-control-plane.js';
export {
  Issue,
  type IssueLabelVocabulary,
  type IssueLabelVocabularyEntry,
  type IssueLabelVocabularyResolver,
  type IssueOptions,
} from './models/Issue';
export { Label, type LabelOptions } from './models/Label';
export { Project, type ProjectOptions } from './models/Project';
export {
  ProjectBoard,
  type ProjectBoardOptions,
} from './models/ProjectBoard.js';
export {
  ProjectDecision,
  type ProjectDecisionOptions,
} from './models/ProjectDecision';
export {
  ProjectGovernanceEvent,
  type ProjectGovernanceEventOptions,
} from './models/ProjectGovernanceEvent';
export {
  ProjectIntegration,
  type ProjectIntegrationOptions,
} from './models/ProjectIntegration';
export {
  ProjectIntegrationAudit,
  type ProjectIntegrationAuditOptions,
} from './models/ProjectIntegrationAudit';
export {
  ProjectQuestion,
  type ProjectQuestionOptions,
} from './models/ProjectQuestion';
export {
  ProjectQuestionEffect,
  type ProjectQuestionEffectOptions,
  type ProjectQuestionEffectStatus,
} from './models/ProjectQuestionEffect.js';
export {
  ProjectRepository,
  type ProjectRepositoryOptions,
} from './models/ProjectRepository';
export {
  ProjectSpecification,
  type ProjectSpecificationOptions,
} from './models/ProjectSpecification.js';
export {
  PROJECT_TASK_OUTCOME_STATES,
  type ProjectAttemptLifecycleState,
  type ProjectExecutionEffectiveState,
  type ProjectExecutionLink,
  ProjectTaskOutcome,
  type ProjectTaskOutcomeOptions,
  type ProjectTaskOutcomeState,
} from './models/ProjectTaskOutcome.js';
export {
  ProjectWaitingItem,
  type ProjectWaitingItemOptions,
} from './models/ProjectWaitingItem.js';
export { PullRequest, type PullRequestOptions } from './models/PullRequest';
export {
  Repository,
  type RepositoryOptions,
  type RepositoryRemoteCreateOperation,
  RepositoryRemoteCreateReconciliationError,
} from './models/Repository';
// The generated manifest imports this abstract superclass during registration.
export { RepositoryDiscussion } from './models/RepositoryDiscussion';
export * from './models/service-evidence.js';
export { WorkItem, type WorkItemOptions } from './models/WorkItem';
export * from './models/WorkItemEvent';
export { WorkItemKeySettings } from './models/WorkItemKeySettings.js';
export * from './models/WorkItemOrigin';
export { WorkItemRequest } from './models/WorkItemRequest.js';
export * from './models/WorkItemWatch';
export type { ProjectBoardMoveIntent } from './project-board-types.js';
export type {
  ProjectContextReference,
  ProjectContextReferenceKind,
  ProjectDecisionCreateInput,
  ProjectDecisionOption,
  ProjectDecisionStatus,
  ProjectGovernanceAction,
  ProjectGovernanceActor,
  ProjectGovernanceActorType,
  ProjectGovernanceOwner,
  ProjectGovernanceRecordKind,
  ProjectGovernanceScope,
  ProjectGovernanceVisibility,
  ProjectQuestionAnswerSelection,
  ProjectQuestionCreateInput,
  ProjectQuestionMedia,
  ProjectQuestionMediaKind,
  ProjectQuestionOption,
  ProjectQuestionStatus,
} from './project-governance-types.js';
export { PROJECT_QUESTION_OTHER_OPTION_ID } from './project-governance-types.js';
export { withProjectTypeRegistry } from './project-type-scope.js';
export {
  createDefaultProjectTypeRegistry,
  createProjectTypeRegistry,
  JOB_PROJECT_TYPE,
  PROJECT_QUESTIONS_RECIPE_ID,
  type ProjectCapability,
  type ProjectCapabilityOperation,
  type ProjectCapabilityOverrides,
  type ProjectRecipeMount,
  type ProjectTab,
  type ProjectType,
  type ProjectTypeAccess,
  type ProjectTypeConfiguration,
  type ProjectTypeDeclarations,
  type ProjectTypePermit,
  type ProjectTypeRegistry,
  type ProjectTypeSelection,
  type ResolvedProjectType,
} from './project-types.js';
export { issueIncorporateFeedbackPrompt } from './prompts';
export {
  createProjectQuestionsAttentionSource,
  type ProjectQuestionsAttentionProject,
  type ProjectQuestionsAttentionRow,
  type ProjectQuestionsAttentionScope,
  type ProjectQuestionsAttentionSource,
  type ProjectQuestionsAttentionSourceOptions,
} from './questions/attention.js';
export {
  inferProjectQuestionMediaKind,
  type ProjectQuestionAsset,
  type ProjectQuestionAssetResolver,
} from './questions/media.js';
export {
  type ProjectQuestionErrorCode,
  ProjectQuestionNotFoundError,
  ProjectQuestionsService,
  projectQuestionErrorCode,
} from './questions/service.js';
export type * from './questions/types.js';
export * from './questions/waiting-details.js';
export { ProjectTrackerRecipe } from './recipes';
export {
  type RepositoryClientScope,
  withRepositoryClient,
} from './repository-client-scope';
export * from './services/index.js';
export {
  ParticipantDevelopmentRequestConflictError,
  type ParticipantDevelopmentRequestIdentity,
  type ParticipantDevelopmentRequestInput,
  ParticipantDevelopmentRequestService,
  ParticipantDevelopmentRequestStateError,
  ParticipantDevelopmentRequestUnavailableError,
  type ParticipantDevelopmentRequestUpdateInput,
} from './services/participant-development-request-service.js';
export * from './services/project-specification-service.js';
// Export types
export type {
  AssistanceClassification,
  // From SDK repos
  Branch,
  CreateIssueInput,
  CreatePRInput,
  DeliveryEventType,
  DevelopmentRequestEvidence,
  DevelopmentRequestOrigin,
  DevelopmentRequestStatus,
  DevelopmentRequestTransitionInput,
  DevelopmentRequestType,
  DevelopmentRequestVisibility,
  DevelopmentTriageDecision,
  // SMRT-specific
  IncorporateFeedbackOptions,
  IncorporateFeedbackResult,
  // From SDK projects
  IProject,
  IRepository,
  ItemFilters,
  ManagedAssistanceRequestInput,
  ManagedDevelopmentRequestCreateInput,
  MergeMethod,
  ProjectConfig,
  ProjectField,
  ProjectFieldOption,
  ProjectIntegrationAuditAction,
  ProjectIntegrationCapability,
  ProjectIntegrationStatus,
  ProjectItem,
  ProjectKind,
  ProjectLifecycleState,
  ProjectProviderType,
  ProjectRepositoryRole,
  ProjectStatus,
  RepositoryCiState,
  RepositoryConfig,
  RepositoryProviderType,
  SDKComment,
  SDKIssue,
  SDKLabel,
  SDKProject,
  SDKPullRequest,
  SDKRepository,
  SearchFilters,
  ServiceEvidence,
  ServiceParticipantKind,
  ServiceTimeEntrySource,
  ServiceTimeEntryStatus,
  SyncOptions,
  SyncStatus,
  UpdateIssueInput,
  User,
} from './types';
export {
  PROJECT_KINDS,
  PROJECT_LIFECYCLE_STATES,
  PROJECT_REPOSITORY_ROLES,
} from './types';
// Export UI metadata
export { PROJECTS_MODULE_META, PROJECTS_UI_SLOTS } from './ui';
export {
  createWorkItemSurface,
  type WorkItemSurfaceOptions,
} from './work-item-surface/surface.js';
export * from './work-items/attention.js';
export {
  type AssignWorkItemInput,
  type ChangeWorkItemStateInput,
  type CommentOnWorkItemInput,
  type UpdateWorkItemInput,
  WorkItemCommandError,
  type WorkItemCommandOperation,
  type WorkItemCommandOptions,
  type WorkItemCommandResult,
  WorkItemCommandService,
} from './work-items/commands.js';
export {
  type CreateWorkItemInput,
  type WorkItemCreateOptions,
  WorkItemCreateService,
} from './work-items/create.js';
export * from './work-items/external.js';
export {
  WorkItemKeyPrefixError,
  type WorkItemKeySettingsOptions,
  WorkItemKeySettingsService,
} from './work-items/key-settings.js';
export * from './work-items/queue.js';
export {
  WorkItemAccessDenied,
  type WorkItemCaller,
  WorkItemRequestConflict,
} from './work-items/requests.js';
export * from './workflows/index.js';
