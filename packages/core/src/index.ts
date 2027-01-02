export {
  type GeneratedExpression,
  GeneratedFieldError,
  rejectGeneratedInput,
} from './generated-fields.js';

/**
 * @smrt/core - Core AI agent framework with standardized collections and code generators
 *
 * This package provides the foundational framework for building vertical AI agents.
 * It provides core abstractions and integrates with other HAVE SDK packages
 * (ai, files, sql) to provide a unified interface.
 *
 * Key components:
 * - SmrtClass: Foundation class providing access to database, filesystem, and AI
 * - SmrtObject: Persistent object with unique identifiers and database storage
 * - SmrtCollection: Collection interface for managing sets of SmrtObjects
 *
 * Generators:
 * - APIGenerator: Generate REST APIs for SMRT objects
 * - CLI: local `smrt` binary transport lives in `@happyvertical/smrt-cli`
 *   (`packages/cli/src/cli-generator.ts`), not in this package.
 * - MCPGenerator: Create MCP servers for AI model integration
 */

import { createRequire } from 'node:module';

// Built-in signal adapters
export * from './adapters/index';
// Opt-in AI call transcripts (#4780), capture side. Browser-safe; keep this
// list identical in index.ts and browser.ts.
export {
  AI_CALL_ID_TAG,
  type AiTranscriptAppSettings,
  type AiTranscriptCaptureReason,
  type AiTranscriptContext,
  type AiTranscriptMessage,
  type AiTranscriptRedactionContext,
  type AiTranscriptRedactionValues,
  type AiTranscriptRedactor,
  aiTranscriptCaptureReason,
  aiTranscriptSampleRate,
  aiTranscriptsEnabled,
  type CaptureAiTranscriptCallOptions,
  captureAiTranscriptCall,
  DEFAULT_TRANSCRIPT_MAX_BYTES,
  DEFAULT_TRANSCRIPT_SAMPLE,
  type FittedAiTranscript,
  fitAiTranscript,
  getAiTranscriptAppSettings,
  getTranscriptRedactor,
  MIN_SENSITIVE_VALUE_LENGTH,
  maybeWithAiTranscripts,
  newAiCallId,
  noteAiTranscriptRun,
  observeAiTranscriptUsage,
  type ResolvedAiTranscriptConfig,
  redactAiTranscriptMessages,
  resolveAiTranscriptConfig,
  setAiTranscriptAppSettings,
  setTranscriptRedactor,
  unwrapAiTranscriptClient,
  withAiTranscripts,
} from './ai-transcripts';
export * from './audit.js';
export { withAuditContext } from './audit-context.js';
export {
  getBackgroundEligibleMethods,
  isBackgroundEligibleMethod,
} from './background-eligibility';
// App-side referential integrity applied by `SmrtObject.delete()` (#2371)
export {
  buildCascadePlan,
  type CascadePlan,
  type CascadePolymorphicReference,
  type CascadeReference,
  type CascadeRegistryView,
  type CascadeResult,
  cascadeReferencesTo,
  normalizeOnDelete,
  type OnDeleteAction,
  runCascadeDelete,
} from './cascade';
// Adapter-agnostic change feed — _smrt_changes log, cursor reads, retention,
// manual bump escape hatch (issue #1758)
export {
  type AppendChangeBatch,
  type AppendChangeInput,
  appendChange,
  appendChanges,
  bumpChangeFeed,
  CHANGE_FEED_INTERCEPTOR_NAME,
  CHANGE_FEED_TABLE,
  type ChangeFeedEntry,
  type ChangeFeedPage,
  type ChangeFeedRetention,
  type ChangeOperation,
  DEFAULT_CHANGES_LIMIT,
  drainChangeFeed,
  ensureChangeFeedTable,
  type GetChangesOptions,
  getChangesSince,
  getTableVersion,
  getTenantScopedChangesSince,
  MAX_CHANGES_LIMIT,
  pruneChangeFeed,
  registerChangeFeedWriter,
  resetChangeFeedWarnings,
  unregisterChangeFeedWriter,
} from './change-feed';
// Consumer-supplied change-feed table/row authorization seam (issue #3020).
// Optional and independent of tenant scoping: unset, both generated routes
// keep their pre-#3020 behavior (authenticated + tenant-scoped only).
export {
  type ChangeFeedEntryVisibility,
  type ChangeFeedEntryVisibilityRequest,
  type ChangeFeedReadAccess,
  type ChangeFeedTableAuthorizationRequest,
  type ChangeFeedTableAuthorizer,
  type ChangeFeedVisibilityCheck,
  type ChangeFeedVisibilityCheckRequest,
  type ChangeFeedVisibilityEntry,
  filterVisibleChangeFeedEntries,
  getAuthorizedChangesSince,
  getAuthorizedTenantScopedChangesSince,
  hasChangeFeedEntryVisibilityHook,
  hasChangeFeedTableAuthorizerHook,
  isChangeFeedDenyAll,
  isChangeFeedEntryVisible,
  registerChangeFeedVisibilityCheck,
  resolveAuthorizedChangeFeedTables,
  setChangeFeedAuthorizer,
  setChangeFeedEntryVisibility,
} from './change-feed-authz';
// Credential-bearing tables the feed must never disclose (issue #2937). The
// declaring API is `@smrt({ sensitive: true })`; these are exported so a
// deployment can assert what it classifies, and so tooling can explain why a
// table reports no changes.
export {
  CHANGE_FEED_CREDENTIAL_TABLES,
  declareChangeFeedSensitiveTable,
  getChangeFeedSensitiveTables,
  isChangeFeedSensitiveTable,
} from './change-feed-sensitivity';
// Live change-signal bus — the push spine for the generated `_events` SSE
// route (issue #1763). Coarse signals (no row payloads), in-process +
// cross-replica via the adapter notification capability. Publish/broadcast/
// ensure stay internal — only the subscribe + lifecycle surface is public.
export {
  CHANGE_SIGNAL_CHANNEL,
  type ChangeSignal,
  type ChangeSignalListener,
  resetChangeSignals,
  stopChangeSignalListeners,
  subscribeToChangeSignals,
} from './change-signals';
// R10: generated child accessors for @oneToMany relationships
export {
  applyOneToManyChildAccessors,
  childAccessorName,
} from './child-accessors';
// Core SMRT framework
export * from './class';
export * from './collection';
// Opt-in collection read cache (issue #1498)
export {
  broadcastCacheInvalidation,
  CACHE_INVALIDATION_CHANNEL,
  type CollectionCacheConfig,
  ensureCacheInvalidationListener,
  getCacheGeneration,
  hasCrossProcessCacheInterest,
  invalidateCollectionCache,
  resetCollectionCache,
  resolveDbCacheKey,
  stopCacheInvalidationListeners,
} from './collection-cache';
export * from './collection-read-plan';
export type {
  AiUsageConfig,
  GlobalSignalConfig,
  MetricsConfig,
  PubSubConfig,
} from './config';
// Global configuration (callable function)
export { config } from './config';
export {
  publishArtifactFiles,
  publishAtomicArtifact,
} from './consumer-plugin/artifact-publication.js';
// Which STI subtypes a create through a base may select on a transport.
export {
  assertCreateTargetSurface,
  type CreateSurface,
  CreateTargetError,
  isCreateOpenOnSurface,
} from './create-target';
// Canonical bounded query protocol — adapters supply their own authorization
// and execution, while this runtime normalizes the shared envelope (#2444).
export {
  canonicalizeDataQuery,
  createDataQueryFingerprint,
  DataQueryValidationError,
  DEFAULT_DATA_QUERY_PAGE_LIMIT,
  DEFAULT_DATA_QUERY_RESULT_BYTES,
  MAX_DATA_QUERY_CURSOR_LENGTH,
  MAX_DATA_QUERY_FACETS,
  MAX_DATA_QUERY_FIELD_VALUE_DESCRIPTION_LENGTH,
  MAX_DATA_QUERY_FIELD_VALUE_LABEL_LENGTH,
  MAX_DATA_QUERY_FIELD_VALUE_LENGTH,
  MAX_DATA_QUERY_FIELD_VALUES,
  MAX_DATA_QUERY_FILTER_DEPTH,
  MAX_DATA_QUERY_FILTERS,
  MAX_DATA_QUERY_IN_VALUES,
  MAX_DATA_QUERY_OFFSET,
  MAX_DATA_QUERY_PAGE_LIMIT,
  MAX_DATA_QUERY_REQUEST_BYTES,
  MAX_DATA_QUERY_RESULT_BYTES,
  MAX_DATA_QUERY_WARNINGS,
  normalizeDataQueryFieldValues,
  normalizeDataQueryRequest,
  normalizeDataQueryResult,
  normalizeDataQuerySchema,
} from './data-query';
// Database utilities
export {
  type DatabaseConfig,
  isDatabaseInterface,
  type ResolveDatabaseOptions,
  resolveDatabase,
} from './database';
// Driver-error classification for the persistence path (#2366)
export {
  classifyDatabaseError,
  classifyDialectMessage,
  type DatabaseErrorClassification,
  type DatabaseErrorKind,
  isAbortedTransactionError,
  isDeterministicDatabaseError,
  isNotNullViolationError,
  isTransientConnectionError,
  isTransientDatabaseError,
  isUniqueViolationError,
} from './db-errors';
export type {
  DecisionAnswer,
  DecisionClient,
  DecisionConfig,
  DecisionOptions,
  DecisionQuestion,
  DecisionRequest,
  DecisionResult,
  DecisionTrackBinding,
  DecisionTrackRequest,
  DecisionTrackResolver,
  DecisionValue,
  EvaluateOptions,
  EvaluationResult,
} from './decisions';
export {
  executeDecision,
  getDecisionTrackResolver,
  setDecisionTrackResolver,
} from './decisions';
export {
  applyPendingDecoratorRegistrations,
  type CompatibleMethodDecorator,
  type CompatibleMethodDecoratorContext,
  type CompatiblePropertyDecorator,
  type CompatiblePropertyDecoratorContext,
  type LegacyPropertyDecoratorTarget,
  registerCompatibleFieldDecorator,
  registerCompatibleMethodDecorator,
} from './decorators/compatibility';
// Property decorators for field definition
// Re-export decorator versions with priority over field helpers
export {
  type CrossPackageRefOptions,
  createGuardedJsonField,
  crossPackageRef,
  type FieldOptions,
  type FieldUIHints,
  field,
  foreignKey,
  type GuardedJsonField,
  type GuardedJsonOptions,
  guardedJsonArray,
  guardedJsonRecord,
  isJsonArray,
  isJsonRecord,
  type Meta,
  type MethodOptions,
  manyToMany,
  meta,
  method,
  type NumericFieldOptions,
  oneToMany,
  parseGuardedJson,
  REQUIRED_FOR_REASONS,
  type RelationshipFieldOptions,
  type RequiredForReason,
  serializeGuardedJson,
  type TextFieldOptions,
} from './decorators/index';
// Dispatch system (inter-agent communication)
export * from './dispatch/index';
export {
  isEffectivelySensitiveClass,
  isRuntimeModelClass,
} from './effective-sensitivity';
export {
  isDatabaseTransactionActive,
  isEmbeddedDatabase,
  isPostgresDatabase,
  usesEmbeddedRevisionFallback,
  usesPostgresDialect,
  withCallerOwnedDatabaseTransaction,
  withEmbeddedWriteQueue,
  withEmbeddedWriteTransaction,
} from './embedded-write-queue';
// Embeddings support (semantic search)
export * from './embeddings/index';
export * from './errors';
export * from './external-agent-usage.js';
// Filesystem boundary (keeps @happyvertical/files out of neutral bundles)
export {
  createFilesystemAdapter,
  type FilesystemAdapterFactory,
  registerFilesystemAdapterFactory,
} from './filesystem-loader';
// Generated SvelteKit route collection access (#3416)
export {
  createGeneratedCollectionAccess,
  type GeneratedCollectionAccess,
  type GeneratedCollectionRuntime,
} from './generated-collection-access';
// Code generators (tree-shakeable)
export * from './generators/index';
export { toProviderToolSchema } from './generators/provider-tool-schema.js';
export {
  clientKeyFor,
  createGuestCreateLimiter,
  defineGuestCreate,
  type ExecuteGuestCreateInput,
  executeGuestCreate,
  type GuestCreateAudit,
  GuestCreateBodyError,
  type GuestCreateConfig,
  type GuestCreateDb,
  type GuestCreateLimiter,
  type GuestCreateLimiterOptions,
  type GuestCreateResult,
  guestRowDefaults,
  normalizeClientIdentity,
  projectGuestBody,
  type ResolvedGuestCreateConfig,
} from './guest-create';
export {
  createGuestRequestPrincipal,
  GUEST_CALLER_KIND,
  GUEST_KIND_OPERATIONS,
  GUEST_MAX_LIST_LIMIT,
  type GuestPermissionKind,
  type GuestRequestPrincipal,
  type GuestRouteModel,
  guestOperationKind,
  guestPrincipalOf,
  isGuestAllowedOnRoute,
  isGuestLocals,
  isGuestOperationAllowed,
} from './guest-request';
export {
  createGuestRuntime,
  type GuestCreateAdmission,
  type GuestReadLimiterOptions,
  type GuestRuntime,
  type GuestRuntimeOptions,
  guestCreateAdmission,
  guestReadThrottle,
  type HandleGuestCreateInput,
  handleGuestCreate,
} from './guest-runtime';
export { type HierarchyView, SmrtHierarchical } from './hierarchical';
// Inference tiers and the binding resolver seam (#4750). Browser-safe; keep
// this list identical in index.ts and browser.ts.
export {
  assertInferenceConfig,
  assertInferenceTranscriptsConfig,
  builtInInferenceResolver,
  compareInferenceTiers,
  DEFAULT_INFERENCE_TIER,
  getInferenceConfig,
  getInferenceExecutor,
  getInferenceResolver,
  getInferenceTranscriptsConfig,
  INFERENCE_FUSION_MODES,
  INFERENCE_TARGET_SOURCES,
  INFERENCE_TARGET_UNBOUND,
  INFERENCE_TIERS,
  type InferenceAlias,
  InferenceBindingError,
  type InferenceCallOptions,
  type InferenceCandidate,
  type InferenceCapabilityFallbackOption,
  type InferenceConfig,
  type InferenceExecutionContext,
  type InferenceExecutor,
  type InferenceFusionDefinition,
  type InferenceFusionGate,
  type InferenceFusionLookup,
  type InferenceFusionMode,
  type InferenceFusionSeat,
  type InferenceFusionSource,
  type InferenceLatency,
  type InferenceModelClient,
  type InferenceModeRequest,
  type InferenceModeState,
  type InferenceRequest,
  type InferenceResolution,
  type InferenceResolutionSource,
  type InferenceResolver,
  type InferenceResolverContext,
  type InferenceRunCallShare,
  type InferenceRunHandle,
  type InferenceRunOpenInput,
  type InferenceRunOutcome,
  type InferenceRunRecord,
  type InferenceRunStatus,
  type InferenceTarget,
  type InferenceTargetKind,
  type InferenceTargetSource,
  type InferenceTier,
  type InferenceTierRequest,
  type InferenceTranscriptPromptConfig,
  type InferenceTranscriptsConfig,
  type InferenceUsageObservation,
  type InferenceUsageRecord,
  inferenceExecutorFor,
  inferenceModeForTarget,
  inferenceTargetKind,
  inferenceUsageTags,
  isInferenceTargetSource,
  isInferenceTier,
  isInferenceTierRequest,
  isReasoningEffort,
  lookupInferenceFusion,
  MIN_TRANSCRIPT_MAX_BYTES,
  mergeInferenceConfigs,
  REASONING_EFFORTS,
  type ReasoningEffort,
  type ResolveInferenceOptions,
  resolveAutoTier,
  resolveInference,
  resolveInferenceFromConfig,
  resolveInferenceMode,
  setInferenceExecutor,
  setInferenceResolver,
} from './inference';
// Inference mode and the typed AI-unavailable state (#4757). Browser-safe;
// keep this list identical in index.ts and browser.ts.
export {
  AI_UNAVAILABLE,
  INFERENCE_MODES,
  INFERENCE_UNAVAILABLE_REASONS,
  type InferenceEntitlementDetails,
  type InferenceMode,
  type InferenceStatus,
  type InferenceUnavailableDetails,
  InferenceUnavailableError,
  type InferenceUnavailableReason,
  inferenceUnavailableMessage,
  inferenceUnavailableStatus,
  isInferenceMode,
  isInferenceUnavailableError,
  isInferenceUnavailableReason,
} from './inference-availability';
export {
  ASSUMED_INFERENCE_CAPABILITIES,
  detectInferenceCapabilities,
  estimateInferenceTokens,
  INFERENCE_CAPABILITY_HEURISTICS,
  INFERENCE_CAPABILITY_SOURCES,
  INFERENCE_PRESET_CAPABILITIES,
  type InferenceCapabilities,
  type InferenceCapabilityEvidence,
  type InferenceCapabilityHeuristic,
  type InferenceCapabilityLayers,
  type InferenceCapabilitySource,
  type InferenceCapabilityTarget,
  inferenceCapabilitiesFromSdk,
  inferenceCapabilityHeuristic,
  inferencePresetFor,
  isInferenceCapabilities,
  parseInferenceTextVerdict,
  resolveInferenceCapabilities,
} from './inference-capabilities';
export {
  checkInferenceGate,
  enforceInferenceGate,
  getInferenceGate,
  INFERENCE_BLOCKED_OPERATION,
  type InferenceGate,
  type InferenceGateDecision,
  type InferenceGateRequest,
  inferenceBlockedUsageRecord,
  inferenceGateRequest,
  isHostedInferenceTarget,
  isInferenceGateRequired,
  requireInferenceGate,
  setInferenceGate,
} from './inference-gate';
export {
  INFERENCE_PRESET_IDS,
  INFERENCE_PRESETS,
  type InferencePresetId,
  isInferencePresetId,
  resolveInferencePreset,
} from './inference-presets';
export {
  configuredAiProvider,
  createInferenceStatusHandler,
  getInferenceStatus,
  type InferenceStatusEvent,
  type InferenceStatusHandlerOptions,
  type InferenceStatusOptions,
  inferenceStatusResponse,
  isInferenceAvailable,
} from './inference-status';
export {
  bindInferenceTarget,
  inferenceTargetIdentity,
  type ResolvedInferenceTarget,
  type ResolveInferenceTargetOptions,
  resolveInferenceTarget,
} from './inference-target';
// Global interceptors system (for tenancy, soft-delete, audit logging, etc.)
export * from './interceptors';
export {
  type JunctionAttachOptions,
  type JunctionFilterOptions,
  SmrtJunction,
  SmrtJunctionBase,
} from './junction';
export type {
  BuildDomainKnowledgeOptions,
  KnowledgeGraphEdge,
  KnowledgeGraphEdgeType,
  KnowledgeGraphFreshnessIssue,
  KnowledgeGraphInput,
  KnowledgeGraphObjectNode,
  KnowledgeGraphPackageNode,
  PackageJsonLike,
  ScopedPackageDirectory,
  SmrtKnowledgeGraph,
} from './knowledge';
// Build-time knowledge helpers stay synchronous without pulling
// `@happyvertical/smrt-scanner/knowledge` and `knowledge.js` into every
// runtime `import '@happyvertical/smrt-core'` (#5216).
export const MODULE_DOC_HASH_PREFIX = 'moduleDoc:';
export const AGENT_SURFACE_HASH_PREFIX = 'agentSurface:';
function loadKnowledgeModule(): typeof import('./knowledge') {
  return createRequire(import.meta.url)(
    '@happyvertical/smrt-core/knowledge',
  ) as typeof import('./knowledge');
}
export const buildDomainKnowledgeManifest: typeof import('./knowledge').buildDomainKnowledgeManifest =
  (...args) => loadKnowledgeModule().buildDomainKnowledgeManifest(...args);
export const buildKnowledgeGraph: typeof import('./knowledge').buildKnowledgeGraph =
  (...args) => loadKnowledgeModule().buildKnowledgeGraph(...args);
export const checkKnowledgeGraphFreshness: typeof import('./knowledge').checkKnowledgeGraphFreshness =
  (...args) => loadKnowledgeModule().checkKnowledgeGraphFreshness(...args);
export const discoverKnowledgeArtifactPaths: typeof import('./knowledge').discoverKnowledgeArtifactPaths =
  (...args) => loadKnowledgeModule().discoverKnowledgeArtifactPaths(...args);
export const discoverScopedPackageDirectories: typeof import('./knowledge').discoverScopedPackageDirectories =
  (...args) => loadKnowledgeModule().discoverScopedPackageDirectories(...args);
export const readAgentModuleDocs: typeof import('./knowledge').readAgentModuleDocs =
  (...args) => loadKnowledgeModule().readAgentModuleDocs(...args);
export const readPackageAgentDoc: typeof import('./knowledge').readPackageAgentDoc =
  (...args) => loadKnowledgeModule().readPackageAgentDoc(...args);
export const resolveAgentModuleDocPaths: typeof import('./knowledge').resolveAgentModuleDocPaths =
  (...args) => loadKnowledgeModule().resolveAgentModuleDocPaths(...args);
export const resolveFileKnowledgeConfig: typeof import('./knowledge').resolveFileKnowledgeConfig =
  (...args) => loadKnowledgeModule().resolveFileKnowledgeConfig(...args);
export const stableStringify: typeof import('./knowledge').stableStringify = (
  ...args
) => loadKnowledgeModule().stableStringify(...args);
// Lazy / execute-time config resolvers (for agent_config and similar
// snapshot-prone payloads — see issue #1161)
export type {
  ConfigResolutionContext,
  ConfigResolver,
  ConfigResolverContext,
  LazyConfigSentinel,
  ResolveLazyConfigOptions,
} from './lazy-config';
export {
  createConfigResolverContext,
  getClassConfigResolvers,
  getConfigResolver,
  isLazyConfigSentinel,
  listConfigResolvers,
  preferPersisted,
  registerConfigResolver,
  resetConfigResolvers,
  resolveLazyConfig,
  unregisterConfigResolver,
} from './lazy-config';
export {
  importOptionalDependency,
  registerOptionalDependency,
} from './lazy-external';
// Learning memory — confidence-scored, self-correcting recall/capture (#1886)
export {
  DEFAULT_LEARNING_CONFIG,
  type LearningEpisode,
  LearningMemory,
  type LearningMemoryConfig,
  type LearningMemoryOptions,
  type LearningMemoryRecord,
  type LearningOutcome,
  type LearningRecallOptions,
  type LearningSemanticSearch,
} from './learning/index';
// Static manifest (generated at build time)
export * from './manifest/index';
export {
  groupPackageSpecs,
  type PackageSpec,
  packageEntryManifestPath,
  parsePackageSpec,
} from './manifest/package-entry.js';
export {
  BUILD_MANIFEST_ENV,
  BUILD_SCHEMA_GLOBAL,
  BUILD_SCHEMA_MODULE,
  type BuildSchema,
  describeManifestSchema,
  generateBuildSchemaModule,
  noteAlternativeManifests,
  PROJECT_MANIFEST_PATHS,
  readBuildSchemaFile,
  readProjectBuildSchema,
  registerBuildSchema,
  registeredBuildSchema,
  resolveBuildSchema,
} from './migrations/build-schema.js';
export * from './migrations/change-kinds.js';
export type { DiffOptions } from './migrations/differ';
// Schema comparison and migration utilities
export {
  generateSchemaDiff,
  getSQLFromDiff,
  hasActionableChanges,
  isAdvisoryOnlyChange,
  isManualOrAdvisoryChange,
  SchemaComparer,
} from './migrations/differ';
export {
  type ConfirmedRecompute,
  type ConfirmedRetirement,
  type ConfirmedRetirementRecord,
  collectConfirmedRecomputes,
  collectMigrateRecordInput,
  confirmedRetirementsOf,
  type LastMigrateRecord,
  type MigrateRecord,
  type MigrateRecordInput,
  type MigrateRecordOptions,
  packagesSeenInput,
  readConfirmedRetirements,
  readLastMigrateRecord,
  readRecordedSystemSchema,
  recordSuccessfulMigrate,
  type UnloadedBuildPackage,
} from './migrations/migrate-record.js';
export * from './migrations/migration-run-decision.js';
export {
  checkOldestSupportedRelease,
  checkUnrecordedDatabaseAge,
  compareReleases,
  OLDEST_SUPPORTED_RELEASE,
  OLDEST_SUPPORTED_SYSTEM_SCHEMA,
} from './migrations/oldest-supported.js';
export {
  computeManifestSchemaFingerprint,
  computeSchemaFingerprint,
  manifestTableEntries,
  tryComputeManifestSchemaFingerprint,
} from './migrations/schema-fingerprint.js';
export {
  assertDatabaseMigratedForBuild,
  MIGRATION_WAIT_TIMEOUT_ENV,
  type MigrationWaitOptions,
  type StartupGuardOptions,
} from './migrations/startup-guard.js';
export * from './object';
export {
  type OperationPermissionAlias,
  resolveOperationPermissionAlias,
} from './operation-permission.js';
export { resolvePermissionCollection } from './permission-collection.js';
export {
  SmrtPolymorphicAssociation,
  type SmrtPolymorphicAssociationOptions,
} from './polymorphic-association';
export {
  applyPostgresPermissions,
  isRlsBypassingRole,
  type PostgresPermissionContract,
  type PostgresPermissionDiagnostic,
  type PostgresPermissionPlan,
  planPostgresPermissions,
  validatePostgresPermissionContract,
} from './postgres-permissions.js';
// Runtime PostgreSQL pool timeouts (#2377). Deliberately narrow: this is what
// another package needs to bound a pool it builds itself, and nothing more.
// The URL rewriter and the engine predicate stay internal, and the parser is
// public through `./migrations` as `parsePostgresTimeoutMs` — one name, one
// place.
export {
  applyPostgresRuntimeTimeouts,
  DEFAULT_POSTGRES_TIMEOUTS,
  POSTGRES_TIMEOUT_ENV_VARS,
  type PostgresTimeoutConfig,
  type ResolvedPostgresTimeouts,
  resolvePostgresTimeouts,
} from './postgres-timeouts';
// The public serialiser an object's class provides, for request-facing
// output; never an own property of the instance.
export {
  type PublicJSONProjection,
  publicSerializerOf,
  toPublicJSONProjection,
  toPublicJSONValue,
  toPublicResultValue,
} from './public-json';
// Which fields a caller may filter and sort a list by: the ones it may read.
export {
  assertQueryAccess,
  parseRestListWhere,
  QueryFieldError,
  type RequestQuery,
} from './query-access';
// Shared list query bounds for every generated read surface (#2367)
export {
  buildDefaultListOrderBy,
  DEFAULT_LIST_LIMIT,
  DEFAULT_LIST_ORDER_BY,
  type ListBoundOptions,
  MAX_LIST_LIMIT,
  QueryBoundsError,
  QueryOrderByError,
  resolveListLimit,
  resolveListOffset,
} from './query-bounds';
export {
  SmrtRecipe,
  type SmrtRecipeModel,
  type SmrtRecipeModelOptions,
  type SmrtRecipeNavEntry,
} from './recipe';
export {
  deriveRecipeDemo,
  effectiveRecipeDemo,
  hasBrowserOption,
  isMockableProvider,
  isServerProvider,
  MOCK_PROVIDER_OPTION,
  type PackageBrowserCapability,
  RECIPE_DEMO_MODES,
  type RecipeDemo,
  type RecipeDemoDerivation,
  type RecipeDemoMode,
} from './recipe-demo';
export {
  buildConnectSection,
  buildGlossary,
  type ConnectSection,
  type ConnectSurface,
  createRecipeHelp,
  extractFieldRefs,
  findField,
  type GlossaryEntry,
  type HelpBlock,
  type HelpField,
  type HelpModel,
  helpToMarkdown,
  type Inline,
  parseHelp,
  type RecipeHelp,
  type RenderedHelp,
  type RenderHelpOptions,
  renderHelp,
  resolveHelp,
  validateHelp,
} from './recipe-help';
export * from './registry';
export { smrt as smrtRegistry } from './registry';
// Generated-surface exposure a collection class takes from its model.
export {
  type CollectionWriteEscalation,
  type CrudVerb,
  exposedCrudVerbs,
  findCollectionWriteEscalations,
  inheritCollectionExposure,
  inheritedCollectionSurface,
} from './registry/collection-exposure';
export type { RuntimeRegistrationOverride } from './registry/runtime-overrides';
// Subclass models inherit their parent model's generated surface.
export {
  findSubclassExposureEscalations,
  inheritSubclassExposure,
  type SubclassExposureEscalation,
  surfaceOpensOperation,
} from './registry/subclass-exposure';
// Request tenancy (#5375): the one resolver and decision set every request
// path uses, the actor rule, and the policy source smrt-tenancy installs.
export {
  enterRequestTenancy,
  type LocalsPrincipal,
  principalFromLocals,
  type RequestActorInput,
  type RequestTenancyEntryInput,
  type RequestTenancyOperation,
  RequestTenantConflictError,
  resolveRequestActor,
  resolveTenancyForRequest,
  runInRequestTenancy,
  runToolInRequestTenancy,
  type SettledRequestPrincipal,
  tenancyReadScope,
} from './request-actor';
// A create that acts for a request replaces a stored row only for a caller who
// may also update it.
export {
  CreateConflictError,
  createForRequest,
  type MatchedRow,
  type MayReplaceRow,
  mayUpdateMatchedRow,
  writeForRequest,
} from './request-create';
// What an update body may set on a loaded object: declared fields and
// settable accessors. Every request-facing update path assigns through
// `applyUpdateInput`.
export {
  applyUpdateInput,
  assertCreateInput,
  assertUpdateInput,
  foreignRowModel,
  prepareWriteInput,
  updateInputRulesFor,
  writeReceipt,
} from './request-input';
// The principal of the current REST request (#5195): read-only, and
// `undefined` outside one.
export {
  getRequestPrincipal,
  RequestPrincipalScopeError,
} from './request-principal-scope';
export {
  boundMemberTenancy,
  boundTenancyCacheScoped,
  boundTenancyEtagDiscriminator,
  type CustomActionShape,
  cachePolicy,
  customActionScope,
  ensureRequestTenancyInterceptor,
  enterResolvedTenancy,
  etagDiscriminator,
  getResolvedTenancy,
  getTenantPolicySource,
  listMixedTenancyFamilies,
  type MemberTenancy,
  type MixedTenancyFamily,
  memberTenancyOf,
  type ReadDecision,
  type RequestActor,
  type RequestTenancy,
  type RequestTenancyContext,
  RequestTenancyError,
  type ResolveRequestTenancyInput,
  readScope,
  resolveRequestTenancy,
  resolveStrictModelKey,
  scopeActionOptions,
  scopedOptionProperties,
  servesTenantScopedRows,
  setTenantPolicySource,
  type TenancyRefusal,
  TenantPolicyChangedError,
  type TenantPolicyConfig,
  type TenantPolicyLookup,
  type TenantPolicySource,
  throwIfRefused,
  withResolvedTenancy,
  writeGate,
} from './request-tenancy';
// The tenant scope request-facing reads add when no interceptor narrows them,
// and the request tenant context hooks smrt-tenancy installs.
export {
  type EnterRequestTenantContext,
  enterRequestTenantContext,
  getRequestTenantContext,
  type RequestTenantContext,
  type RequestTenantContextHooks,
  setRequestTenantContextHooks,
} from './request-tenant-context';
// Revision compare-and-swap predicate helpers (#2620)
export {
  POSTGRES_REVISION_GUARD_EXPRESSION,
  postgresRevisionCandidates,
  postgresRevisionCondition,
} from './revision-guard';
export * from './run-once';
// Runtime utilities
export * from './runtime/index';
export * from './runtime-exposure.js';
export * from './runtime-model';
export { detectEngine, generateDDLForEngine } from './schema/ddl';
// Per-foreign-key orphan count report (#2753) — read-only, COUNT(*) probe of
// every manifest foreign key, reusing the same predicate the migration
// differ's orphan gate probes with.
export {
  type CollectForeignKeyOrphanCountsOptions,
  collectForeignKeyOrphanCounts,
  type ForeignKeyOrphanCount,
  type ForeignKeyOrphanCountReport,
  type ForeignKeyOrphanSkipped,
} from './schema/foreign-key-orphan-report';
export { planForeignKeyCreation } from './schema/foreign-key-planner';
// Live-schema parity check (#2368) — compares a live database to the shape
// the model layer assumes, including hand-DDL `_smrt_*` system tables.
export {
  type ConflictTargetInput,
  checkLiveSchemaParity,
  type ExpectedTableOrigin,
  type LiveParityFinding,
  type LiveParityFindingKind,
  type LiveParitySeverity,
  LiveSchemaParityError,
  type LiveSchemaParityOptions,
  type LiveSchemaParityReport,
} from './schema/live-parity';
export {
  getSystemTableShapes,
  SYSTEM_TABLE_NAMES,
  type SystemTableShape,
} from './schema/system-table-shapes';
// Schema types (for generated code from SchemaCodeGenerator)
export type { SchemaDefinition } from './schema/types';
// Viewer-scoped provenance references and checkpoint composition (#6562)
export {
  createScopedCheckpointState,
  deduplicateScopedReferences,
  isScopedCheckpointState,
  isScopedReference,
  normalizeScopedReference,
  type ReferenceViewer,
  resolveScopedReferencesForViewer,
  SCOPED_CHECKPOINT_STATE_VERSION,
  type ScopedCheckpointState,
  type ScopedReference,
  type ScopedReferenceDenialReason,
  type ScopedReferenceResolution,
  type ScopedReferenceResolver,
  type ScopedReferenceResolverInput,
  scopedReferenceIdentityKey,
} from './scoped-reference';
// Option keys that configure services rather than describe a row, and the
// request-body rule built on them.
export {
  isServiceOptionInput,
  isServiceOptionKey,
  SMRT_SERVICE_OPTION_KEYS,
  type SmrtServiceOptionKey,
} from './service-options';
// Universal signaling system
export * from './signals/index';
export {
  SQLITE_BUSY_TIMEOUT_MS,
  SQLITE_COLLECTION_BUSY_TIMEOUT_MS,
  setBusyTimeoutIfUnset,
} from './sqlite-lock-wait.js';
// Idempotent sync-apply batch write contract (#1759) — shared by the runtime
// REST generator and the generated SvelteKit sync route
export * from './sync/apply';
export {
  admitSyncRow,
  maySyncReadRow,
  type SyncRowAccess,
} from './sync/row-access';
export { setDatabaseSyncDeviceId } from './sync-device.js';
// System tables and types (note-taking, migrations, registry, signals)
export * from './system/index';
export type {
  DiscoveryStrategy,
  ForgetOptions,
  ForgetScopeOptions,
  NoteMetadata,
  NoteOptions,
  RecallAllOptions,
  RecallOptions,
  SystemTableConfig,
} from './system/types';
// Table existence verification cache (for test setup reset)
export { resetVerifiedTables } from './table-cache';
export {
  isTenantScopedModel,
  resolveAnonymousTenantReadScope,
  scopeTenantReadOptions,
} from './tenant-read-scope';
// Testing utilities (for test setup only; loaded lazily on call, #5216)
export type { TestDatabaseOptions } from './testing/database';
export const getTestDatabase: typeof import('./testing/database').getTestDatabase =
  async (options) =>
    (await import('./testing/database.js')).getTestDatabase(options);
// Identifier arguments of generated tools are checked before use.
export {
  identifierArgument,
  requireIdentifierArgument,
  ToolArgumentError,
} from './tool-arguments';
// AI function calling tools
export * from './tools/index';
export {
  AiPromptKeyRequiredError,
  createTrackedAiClient,
  type TrackedAiClient,
  type TrackedAiClientBinding,
  type TrackedAiClientOptions,
  type TrackedAiRun,
  type TrackedPromptCall,
} from './tracked-ai-client';
// Presentation metadata helpers (#3599): widget hints, display label, selector lookup
export * from './ui-metadata.js';
export {
  type AsyncContext,
  createAsyncContext,
} from './utils/async-context.js';
// IN-list chunking contract for loaders that build IN lists from data-sized
// arrays (#2367); exported so owning packages chunk at the same bound (#3047).
export { chunkArray, IN_LIST_CHUNK_SIZE } from './utils/chunk';
// Display-safe database connection strings (#3527): every banner, log and
// error that names a database URL renders it through these.
export {
  isSensitiveConnectionParam,
  redactDatabaseUrl,
  redactDatabaseUrlsInText,
} from './utils/database-url';
// JSON utilities with optional SIMD acceleration
export {
  clone,
  getAdapterInfo,
  isValid,
  type JSONAdapter,
  type ParseError,
  parse,
  type Result,
  type StringifyError,
  safeParse,
  safeStringify,
  stringify,
} from './utils/json';
// The field-name -> column-name rule `SchemaGenerator` uses, for adapters that
// read `ObjectRegistry.getSchema()` column metadata by field id.
export { toSnakeCase } from './utils/naming';
// Qualified name utilities
export {
  assertScopedPackageName,
  createQualifiedName,
  getClassName,
  getPackageFromQualifiedName,
  isFromPackage,
  isQualifiedName,
  isScopedPackageName,
  isType,
  type ParsedQualifiedName,
  parseQualifiedName,
  qualifiedNamesEqual,
} from './utils/qualified-names';
// How `where` keys resolve to columns, shared by the collection and by anything
// that inspects a filter before it runs (interceptors, generated routes).
export {
  applyWhereScope,
  assertGetFilter,
  effectiveWhereOperator,
  mergeOwnedWhere,
  normalizeWhereKey,
  type ResolvedWhereKey,
  resolveWhereKey,
  WhereClauseError,
  whereColumnName,
} from './where-keys';
export {
  assignUpdateInput,
  classifyUpdateKey,
  FIELD_NOT_WRITABLE_CODE,
  FieldNotWritableError,
  isServerManagedWriteKey,
  isWriteInputError,
  notWritableFieldOf,
  resolveUpdateInput,
  resolveWriteBody,
  SERVER_MANAGED_WRITE_KEYS,
  STRUCTURAL_UPDATE_RULES,
  sameStoredValue,
  type UpdateInputRules,
  type UpdateKeyKind,
  type WriteBodyPolicy,
  WriteInputError,
} from './write-input';
// Preserve the synchronous build API without importing the Vite/scanner graph
// into every Node runtime. Node >=26 supports synchronous require(ESM).
export const smrtPlugin: typeof import('./vite-plugin/index').smrtPlugin = (
  ...args
) => {
  const { smrtPlugin: createPlugin } = createRequire(import.meta.url)(
    '@happyvertical/smrt-core/vite-plugin',
  ) as typeof import('./vite-plugin/index');
  return createPlugin(...args);
};
export type {
  NamedQuery,
  NamedQueryDefinition,
  NamedQueryOverride,
  NamedQueryRow,
  ResolvedNamedQuery,
} from './named-query.js';

export { defineNamedQuery } from './named-query.js';
export {
  createPageRead,
  pageTableExists,
  withoutPageReadScope,
  withPageReadScope,
} from './page-read.js';
