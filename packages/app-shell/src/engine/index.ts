// The shared app engine: runs a person's own smrt app from a definition.
export { authorizeOp } from './authorize.ts';
export {
  type BusinessSettings,
  type BusinessSettingValues,
  getBusinessSettings,
} from './business-settings.ts';
export {
  type BatchBlocker,
  type BatchCheck,
  type BatchCommand,
  type BatchOverwrites,
  type BlockerCode,
  batchDigest,
  type ChangeEngine,
  type ChangeFence,
  type ChangePrincipal,
  createSqliteChangeEngine,
  findChainBlockers,
  type RebuildInput,
  type RebuildResult,
  SqliteChangeEngine,
  type UndoBatchInput,
} from './change-engine.ts';
export {
  type Command,
  type CommandType,
  type ExecuteOptions,
  isRiskyCommand,
  isRiskyTool,
  isStructuralCommand,
  type Plan,
  RISKY_COMMANDS,
  STRUCTURAL_COMMANDS,
  type Template,
} from './commands.ts';
export {
  LOAD_LIMITS,
  type LoadPreview,
  type LoadRecordsCommand,
} from './data-migrations.ts';
export {
  type AppDefinition,
  type AppExperience,
  type AppExperienceTask,
  builtInFields,
  coerceValue,
  convertValue,
  DEFAULT_APP_NAME,
  type DescribedModel,
  describeApp,
  displayAppName,
  EMPTY_APP,
  FIELD_NAME_PATTERN,
  FIELD_TYPES,
  type FieldDef,
  type FieldType,
  FORMAT,
  isValidFieldName,
  isValidModelName,
  type MethodDef,
  type MethodParamDef,
  type Migration,
  type ModelDef,
  productName,
  RECIPES,
  type Recipe,
  type RecipeModel,
  recipeModelFor,
  refuseChanges,
  routeFor,
  type SalePostingDef,
  type Step,
  snake,
  suggestFieldName,
  type TransactionBinding,
  tableFor,
  USER_PKG,
  validate,
  visible,
} from './definition.ts';
export type { DraftMarker } from './draft.ts';

import { removeDraftDirectory as removeDraftDirectoryOf } from './draft.ts';

/**
 * Delete a draft directory no host holds (SQLite). A PostgreSQL draft is
 * refused: its schema would be stranded; use `discardOrphanDraft`.
 */
export const discardDraftDirectory = (dir: string): void =>
  removeDraftDirectoryOf(dir);
export {
  AppLimitError,
  type AppLimitName,
  type AppLimits,
} from './app-limits.ts';
export {
  AppError,
  ApprovalRequiredError,
  ClaimLostError,
  EngineError,
  type EngineErrorCode,
  HostedWritesError,
  isUnknownOutcome,
  NoPrincipalError,
  PermissionDeniedError,
  StaleFenceError,
  StaleStoreError,
  WorkerCrashedError,
} from './errors.ts';
export type { ExtractModelCommand, ExtractPreview } from './extract-model.ts';
export { formulaWords } from './formula.ts';
export {
  AppHost,
  type ChangeResult,
  type CleanUpResult,
  discardOrphanDraft,
  type ExecuteResult,
  type ForkDraftOptions,
  type HostOptions,
  type LimitNotice,
  type LimitNoticeDetail,
  type MethodResult,
  type PublishOptions,
  type PublishPreview,
  type PublishResult,
  type PublishStage,
  type PublishVersionPreview,
  type RequestCapRefusal,
  type RequestCapReservation,
  type RestResult,
  type ToolResult,
  type VersionSummary,
} from './host.ts';
export type { ImportNames, RetainedImportPlan } from './import-names.ts';
export {
  createEngineImportTarget,
  EngineImportError,
  type EngineImportTarget,
  type ImportCommandHook,
  importFieldName,
  importModelName,
} from './import-target.ts';
export type { MergePreview, MergeRecordsCommand } from './merge-records.ts';
export { METHOD_CODE_DENIED, type MethodCodeGate } from './method-code.ts';
// Only engine code can act as the system: that mint is deliberately not exported.
export { appPermissionSlugs } from './permissions.ts';
export {
  assertAppUnclaimed,
  checkUserAppBundle,
  digestVersionHistory,
  discardUnfilledImport,
  type ExportUserAppOptions,
  exportUserApp,
  hasUserAppDatabase,
  type ImportUserAppOptions,
  type ImportUserAppResult,
  importUserApp,
  inspectUserApp,
  PORTABLE_USER_APP_FORMAT,
  type PortableUserApp,
  type PortableUserAppTable,
  readAppMetaValue,
  type UserAppInspection,
  type UserAppVerification,
  verifyUserApp,
} from './portable-export.ts';
export {
  DESKTOP_TENANT,
  type EnginePrincipal,
  enginePrincipal,
  isEnginePrincipal,
  OWNER_SLUG,
  type PrincipalKind,
} from './principal.ts';
export type {
  DefinitionDiff,
  DraftChain,
  FieldChange,
  ModelDiff,
  PublishMethod,
} from './publish.ts';
export { installRecipePackages } from './recipe-catalog.ts';
export type { AppReportResult, ReportDef, ReportOptions } from './reports.ts';
export type {
  PackageBatchResult,
  PackageOperationInfo,
  PackageOperationStep,
} from './worker-protocol.ts';
export { MAX_PACKAGE_BATCH } from './worker-protocol.ts';
export {
  bundledWorkerUrl,
  checkWorkerBundle,
  type SelectWorkerOptions,
  selectWorker,
  suppliedWorkerMode,
  type WorkerBundleCheck,
  type WorkerFallbackReason,
  type WorkerMode,
  type WorkerModeInfo,
  type WorkerSelection,
  type WorkerSelectionReason,
  wantsBundledWorker,
} from './worker-select.ts';

import { v8BodyProblem } from './method-executor.ts';
import { SandboxError } from './method-writes.ts';

export {
  type BreakerOptions,
  type BreakerState,
  CircuitBreaker,
} from './method-breaker.ts';
export {
  defaultMethodExecutor,
  inProcessMethodExecutor,
  METHOD_RUNNER_NOT_CONFIGURED,
  METHOD_RUNNER_UNAVAILABLE,
  type MethodExecutor,
  type MethodExecutorKind,
  MethodRunnerBusyError,
  type MethodRunRequest,
  methodRunnerNotConfigured,
  methodRunnerUnavailable,
  refusedMethodExecutor,
  v8BodyProblem,
} from './method-executor.ts';
export {
  type MethodLease,
  type MethodSlotOptions,
  MethodSlots,
} from './method-slots.ts';
export {
  type MethodOutput,
  parseMethodReply,
  SANDBOX_LIMITS,
  SandboxError,
  type SandboxLimits,
  validateWrites,
  type WritableModel,
  type Write,
} from './method-writes.ts';
export {
  parsePrivateKeys,
  type RemoteExecutorMetrics,
  RemoteMethodExecutor,
  type RemoteMethodExecutorOptions,
} from './remote-method-executor.ts';
export type { MethodInput } from './sandbox.ts';

// The sandbox itself (QuickJS) loads on first call, so importing the engine
// never loads it: a host that runs no method code does not carry it. Same
// signatures as `./sandbox.ts`; these two keep the desktop's V8 body check.
export const checkSyntax = async (code: string) =>
  v8BodyProblem(code) ?? (await import('./sandbox.ts')).checkSyntax(code);
export const runMethod = async (
  ...a: Parameters<typeof import('./sandbox.ts').runMethod>
) => {
  const parse = v8BodyProblem(a[0]);
  if (parse) throw new SandboxError(`method does not parse: ${parse}`);
  return (await import('./sandbox.ts')).runMethod(...a);
};
export {
  type DowngradeToSqliteOptions,
  type DowngradeToSqliteResult,
  downgradeUserAppToSqlite,
  isMigratedToPostgres,
  MIGRATION_COMPLETION_KEY,
  type MigrateToPostgresOptions,
  type MigrateToPostgresResult,
  migrateUserAppToPostgres,
  POSTGRES_MIGRATION_MARKER,
  type PostgresMigrationMarker,
  readPostgresMigrationMarker,
} from './sqlite-to-postgres.ts';
export {
  MemoryVersionStore,
  type VersionMigration,
  type VersionRecord,
  type VersionStore,
} from './store.ts';
export {
  ENGINE_COMMAND_TYPES,
  ENGINE_TOOLS,
  isEngineTool,
} from './tool-definitions.ts';
export {
  applyWorkbookPackagePlan,
  importWorkbookPackages,
  reviewWorkbookPackageImport,
  type WorkbookPackageReceipt,
  WorkbookPackageRefusal,
  type WorkbookPackageRunner,
  workbookPackageSteps,
} from './workbook-package-apply.ts';
export {
  planWorkbookPackageImport,
  validateWorkbookPackageMapping,
  WORKBOOK_PACKAGE_LIMITS,
  type WorkbookPackageBinding,
  WorkbookPackageError,
  type WorkbookPackageMapping,
  type WorkbookPackagePlan,
  type WorkbookPackageReview,
  type WorkbookPackageRun,
  type WorkbookPackageStep,
  type WorkbookPackageTable,
} from './workbook-package-plan.ts';
export {
  DEFAULT_WORKER_LIMITS,
  HOSTED_YOUNG_MB,
  type WorkerLimits,
} from './worker-handle.ts';
