/**
 * @happyvertical/smrt-types - Shared type definitions for the SMRT SDK
 *
 * This package provides shared TypeScript type definitions and interfaces
 * used across multiple SMRT SDK packages to prevent circular dependencies.
 */

// Module standardization types
export type {
  AiTokenUsage,
  AiUsageGroupBy,
  AiUsageHandler,
  AiUsageListOptions,
  AiUsageSnapshot,
  AiUsageStats,
  AiUsageSummaryOptions,
  SmrtAiUsageEvent,
  SmrtAiUsageRecord,
} from './ai-usage.js';
// One capability classification contract shared by every WebMCP declaration
// site — model tools, view intents (#2588), and playbook steps (#2589) (#2587)
export type {
  CapabilityClassification,
  CapabilityDeclaration,
  CapabilityEffect,
} from './capability.js';
// Cookbook v1 document contract (parser: smrt-core/cookbook)
export type {
  Cookbook,
  CookbookCustomList,
  CookbookExposureSurface,
  CookbookFieldVisibility,
  CookbookLayout,
  CookbookLayoutItem,
  CookbookLayoutPanel,
  CookbookLayoutSection,
  CookbookLink,
  CookbookModelField,
  CookbookModels,
  CookbookOverviewOverride,
  CookbookOverviewWidget,
  CookbookPolicyRow,
  CookbookTheme,
} from './cookbook.js';
// Cross-package identity & tenancy data contracts (zero-runtime structural
// interfaces; runtime classes live in smrt-users / smrt-profiles)
export type {
  DataQueryAllowedValue,
  DataQueryCondition,
  DataQueryConsistency,
  DataQueryConsistencyMode,
  DataQueryCursorPage,
  DataQueryFacetRequest,
  DataQueryFacetResult,
  DataQueryFacetValue,
  DataQueryFieldDescriptor,
  DataQueryFieldId,
  DataQueryFilter,
  DataQueryFilterOperator,
  DataQueryFreshness,
  DataQueryNullCondition,
  DataQueryNullOperator,
  DataQueryOffsetPage,
  DataQueryPage,
  DataQueryRequest,
  DataQueryResult,
  DataQueryRow,
  DataQueryScalar,
  DataQuerySchema,
  DataQuerySort,
  DataQuerySortDirection,
  DataQueryTotal,
  DataQueryValueCondition,
  DataQueryValueOperator,
} from './data-query.js';
export type {
  DataSurfaceActionDescriptor,
  DataSurfaceActionRequest,
  DataSurfaceActionResult,
  DataSurfaceActionRowOutcome,
  DataSurfaceActionWireRequest,
  DataSurfaceColumnCapability,
  DataSurfaceColumnDescriptor,
  DataSurfaceColumnOperators,
  DataSurfaceColumnRole,
  DataSurfaceColumnVisibility,
  DataSurfaceCommandExecution,
  DataSurfaceCommandFailureReason,
  DataSurfaceCommandResult,
  DataSurfaceDescriptor,
  DataSurfaceIdentity,
  DataSurfaceJsonObject,
  DataSurfaceJsonPrimitive,
  DataSurfaceJsonValue,
  DataSurfaceKind,
  DataSurfaceLimits,
  DataSurfaceQueryCapabilities,
  DataSurfaceQueryMode,
  DataSurfaceQueryRequest,
  DataSurfaceQueryResult,
  DataSurfaceRegistration,
  DataSurfaceRegistry,
  DataSurfaceRegistryEvent,
  DataSurfaceRowId,
  DataSurfaceSelectionReference,
  DataSurfaceSelectionScope,
  DataSurfaceSensitivity,
  DataSurfaceSnapshot,
  DataSurfaceSnapshotState,
  DataSurfaceSubject,
  DataSurfaceValidationReason,
  DataSurfaceValidationResult,
  DataSurfaceVisibleCommand,
  DataSurfaceVisibleControl,
} from './data-surface.js';
export type { ExternalProjectRef } from './external-project-ref.js';
export type {
  Membership,
  Role,
  SmrtEntityFields,
  Tenant,
  User,
} from './identity.js';
export type {
  DomainKnowledgeAgentSurface,
  DomainKnowledgeAgentSurfaceDiagnostic,
  DomainKnowledgeConfig,
  DomainKnowledgeField,
  DomainKnowledgeFieldConstraints,
  DomainKnowledgeFreshnessResult,
  DomainKnowledgeManifest,
  DomainKnowledgeMethodSignature,
  DomainKnowledgeModuleDoc,
  DomainKnowledgeObject,
  DomainKnowledgePlaybook,
  DomainKnowledgePlaybookStep,
  DomainKnowledgeSurface,
  DomainKnowledgeSurfaceKind,
  DomainKnowledgeTenant,
  DomainKnowledgeViewIntent,
  DomainKnowledgeWithheldSurface,
} from './knowledge.js';
// Backup and phone access of an app on its owner's computer: what the screens
// and the services exchange
export type {
  BackupProblem,
  BackupRefusalCode,
  BackupSchedule,
  BackupState,
  BackupTargetId,
  FoundBackups,
  PhoneAccessProblem,
  PhoneAccessRefusalCode,
  PhoneAccessRelayStatus,
  PhoneAccessState,
  RestoreResult,
  ServiceAccountView,
} from './local-services.js';
export type {
  ModuleComponentType,
  ModuleUIBaseProps,
  ModuleUIRegistryInterface,
  ModuleUISlot,
  SmrtModuleMeta,
} from './module.js';
export type {
  SmrtDescriptorDockTool,
  SmrtDescriptorExtension,
  SmrtDescriptorPage,
  SmrtDescriptorPermission,
  SmrtDescriptorPreset,
  SmrtDescriptorToolSuggestion,
  SmrtExportRef,
  SmrtMountValue,
  SmrtPackageDescriptor,
} from './package-descriptor.js';
export type {
  PackageBrowserCapability,
  RecipeBindingSlot,
  RecipeDefinition,
  RecipeDemo,
  RecipeDemoMode,
  RecipeDemoSeed,
  RecipeExportRef,
  RecipeExposure,
  RecipeExposureNarrowing,
  RecipeFieldOptions,
  RecipeFieldVisibility,
  RecipeGroup,
  RecipeHelp,
  RecipeInterfaceOffer,
  RecipeModelOptions,
  RecipeNavBadge,
  RecipeNavEntry,
  RecipeProvider,
  RecipeRelationshipEvent,
  RecipeRelationships,
  RecipeRelationshipTrigger,
  RecipeRuntime,
  RecipeSection,
  RecipeShellSlot,
  RecipeSurface,
  RecipeSurfaceLoadContext,
} from './recipe.js';
export type {
  RecipeWidgetData,
  RecipeWidgetOption,
  RecipeWidgetOptionChoice,
  RecipeWidgetOptionType,
  RecipeWidgetSurface,
} from './recipe-widget.js';
export type {
  SmrtRouteDefinition,
  SmrtRouteLoadKind,
  SmrtRouteModule,
  SmrtRouteNavigationItem,
  SmrtRouteNavigationMeta,
} from './routes.js';
export type { Signal, SignalAdapter, SignalType } from './signals.js';

// User status enums (browser-safe, no server dependencies)
export {
  AccessRequestStatus,
  MembershipStatus,
  OverrideEffect,
  SessionStatus,
  TenantPermissionEffect,
  TenantStatus,
  UserStatus,
} from './user.js';
