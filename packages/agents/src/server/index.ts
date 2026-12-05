/**
 * Server-side utilities for SMRT agents
 *
 * This module provides functions for server-side agent operations:
 * - Manifest loading and registration (replacing manual per-package imports)
 * - Agent serialization for client transport
 * - Config loading from the database
 *
 * @example
 * ```typescript
 * import {
 *   loadManifestsFromConfig,
 *   serializeResolvedAgent,
 *   loadSlotConfigs,
 * } from '@happyvertical/smrt-agents/server';
 *
 * // One-call manifest setup (replaces manual per-package registration)
 * loadManifestsFromConfig();
 *
 * // Serialize resolved agents for the UI
 * const serialized = resolved.map(serializeResolvedAgent);
 *
 * // Load slot configs from database
 * const configs = await loadSlotConfigs(agents, { db: dbConfig });
 * ```
 *
 * @module @happyvertical/smrt-agents/server
 */

export type { DataSurfaceActionRowOutcome } from '@happyvertical/smrt-types';
export type {
  AgentActionContext,
  AgentActionHandler,
  AgentActionMap,
} from './action-types.js';
export {
  type AgentAPIRouteInfo,
  buildRouteMap,
  type ResolvedAPIRoute,
  resolveAPIRoute,
} from './api-routes.js';
export { loadSlotConfigs } from './config-loader.js';
export {
  createDataSurfaceActionAdapter,
  type DataSurfaceActionAdapter,
  type DataSurfaceActionAdapterOptions,
  type DataSurfaceActionContext as DataSurfaceServerActionContext,
  type DataSurfaceActionEligibility,
  type DataSurfaceActionExecution,
  type DataSurfaceActionPayloadValidation,
  type DataSurfaceActionStateStore,
  type DataSurfaceActionVisibilityContext,
  type DataSurfaceBackgroundActionEnvelope,
  type DataSurfaceBackgroundActionJob,
  type DataSurfaceBackgroundQueue,
  type DataSurfaceConfirmationPolicy,
  type DataSurfaceDeferredPrincipalReference,
  type DataSurfaceIdempotencyRecord,
  type DataSurfaceIdempotencyRecoveryEvidence,
  type DataSurfaceIdempotencyReservation,
  type DataSurfacePreviewTokenRecord,
  type DataSurfaceServerActionDefinition,
  type DataSurfaceServerActionRequest,
  InMemoryDataSurfaceActionStateStore,
  isBoundedDataSurfaceJsonValue,
  type ResolvedDataSurfaceActions,
  type ResolvedDataSurfaceSelection,
  visibleDataSurfaceDescriptor,
} from './data-surface-actions.js';
export {
  type AnswerExternalCodingAgentRequest,
  type AppendExternalCodingAgentActivity,
  EXTERNAL_CODING_AGENT_ACTIVITY_MAX_BYTES,
  EXTERNAL_CODING_AGENT_RUN_TYPE,
  type ExternalCodingAgentActivity,
  type ExternalCodingAgentActivityPage,
  type ExternalCodingAgentActivityType,
  type ExternalCodingAgentAnswer,
  type ExternalCodingAgentAttemptTarget,
  type ExternalCodingAgentAuthorization,
  type ExternalCodingAgentLiveness,
  type ExternalCodingAgentLivenessState,
  type ExternalCodingAgentOutcome,
  type ExternalCodingAgentOutcomeKind,
  ExternalCodingAgentRunError,
  ExternalCodingAgentRuns,
  type ExternalCodingAgentRunsOptions,
  type OpenExternalCodingAgentSession,
  type ReadExternalCodingAgentActivity,
  type ReportExternalCodingAgentOutcome,
  type StartExternalCodingAgentAttempt,
  type StreamExternalCodingAgentActivity,
} from './external-coding-agent-runs.js';
export type {
  DataSurfaceActionJobArgs,
  JobsDataSurfaceBackgroundQueueOptions,
} from './jobs-data-surface-action-queue.js';
export {
  createJobsDataSurfaceBackgroundQueue,
  registerDataSurfaceBackgroundActionHandler,
  SmrtDataSurfaceActionTask,
} from './jobs-data-surface-action-queue.js';
export {
  extractAgentManifest,
  extractAgentPackagesFromConfig,
  loadManifestsFromConfig,
  loadManifestsFromPackages,
  type PackageManifest,
} from './manifest-utils.js';
export {
  type SerializedAgent,
  serializeResolvedAgent,
} from './serialization.js';
export {
  createSqlDataSurfaceActionStateStore,
  DataSurfaceActionIdempotencyState,
  DataSurfaceActionStateCorruptionError,
  DataSurfaceActionTokenState,
  type DataSurfaceIdempotencyRecoveryRequest,
  SqlDataSurfaceActionStateStore,
  type SqlDataSurfaceActionStateStoreOptions,
} from './sql-data-surface-action-state.js';
export {
  createDataSurfaceActionRouteHandlers,
  type DataSurfaceBulkSelectionResolver,
  type DataSurfaceRouteHandlerOptions,
  type DataSurfaceRouteHandlers,
  type DataSurfaceRoutePrincipalResolver,
  resolveBulkExplicitIds,
} from './sveltekit-data-surface-routes.js';
