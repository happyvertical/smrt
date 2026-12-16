import './__smrt-register__.js';

export type {
  ReportAdapterDescriptor,
  ReportAdapterOptions,
  ReportBackgroundQueryOptions,
  ReportBackgroundQueryResult,
  ReportBackgroundQueryTask,
  ReportColumnCapability,
  ReportColumnDescriptor,
  ReportColumnKind,
  ReportColumnSensitivity,
  ReportDataQueryResult,
  ReportDataTableColumn,
  ReportDataTableColumnOverride,
  ReportDataTableColumnResponsive,
  ReportDataTableColumnRole,
  ReportDataTableDescriptor,
  ReportDataTableHeaderPathSegment,
  ReportDataTablePresentationOptions,
  ReportDataTableStructuralRow,
  ReportDataTableStructuralRowInput,
  ReportDataTableStructuralRowKind,
  ReportDataTableValueFormat,
  ReportDrilldownConstraint,
  ReportDrilldownDescriptor,
  ReportDrilldownFieldDescriptor,
  ReportDrilldownQuery,
  ReportFilterScope,
  ReportMaterializedReadLifecycle,
  ReportQueryExecutionDescriptor,
  ReportQueryExecutionMode,
  ReportQueryOptions,
  ReportRefreshActionDescriptor,
  ReportRefreshDescriptor,
} from './adapter.js';
export {
  buildReportAdapterDescriptor,
  buildReportDrilldownQuery,
  queryReportMaterializedRows,
  reportMaterializedRowKey,
  splitReportFilterScopes,
} from './adapter.js';
export {
  bucketExpr,
  buildAggregate,
} from './aggregate.js';
export {
  buildReportDefinition,
  compileReportDefinition,
  compileReportSpec,
  getReportGroupingColumns,
} from './compiler.js';
export type {
  AggregateDecoratorOptions,
  AggregateMeasureOptions,
} from './decorators.js';
export {
  aggregate,
  avg,
  count,
  day,
  getRuntimeReportOptions,
  groupBy,
  hour,
  max,
  min,
  minute,
  month,
  quarter,
  report,
  sum,
  week,
  year,
} from './decorators.js';
export type {
  AppliedReportRefresh,
  ApplyReportRefreshOptions,
  PreviewReportRefreshOptions,
  ReportLifecycleOptions,
  ReportLifecycleRun,
  ReportLifecycleSnapshot,
  ReportLifecycleState,
  ReportRefreshActionContext,
  ReportRefreshActionHost,
  ReportRefreshJobHandle,
  ReportRefreshOutcome,
  ReportRefreshPreview,
} from './lifecycle.js';
export {
  applyReportRefresh,
  getReportLifecycle,
  previewReportRefresh,
  reportRefreshOutcome,
} from './lifecycle.js';
export {
  assertMaterializedReportRead,
  findMaterializedReportHost,
  type MaterializedReportCellRequest,
  type MaterializedReportDrilldownContributor,
  type MaterializedReportDrilldownPresentation,
  type MaterializedReportDrilldownValues,
  type MaterializedReportDrilldownWarning,
  type MaterializedReportHost,
  type MaterializedReportHostContext,
} from './materialized-host.js';
export { runtimeReportsRecipeSurface } from './recipe-surface.js';
export { MaterializedReportsRecipe, RuntimeReportsRecipe } from './recipes.js';
export {
  refreshReport,
  reportRowIdentity,
} from './refresh.js';
export { SmrtReport, SmrtReportCollection } from './report.js';
export type {
  CompiledRuntimeReport,
  RunRuntimeReportOptions,
  RuntimeReportColumn,
  RuntimeReportColumnType,
  RuntimeReportCompileContext,
  RuntimeReportResult,
  RuntimeReportSourceDefinition,
  RuntimeReportSourceDescription,
} from './runtime-compiler.js';
export {
  compileRuntimeReportSpec,
  describeRuntimeReportSource,
  runRuntimeReport,
} from './runtime-compiler.js';
export type {
  RunRuntimeReportInMemoryOptions,
  RuntimeReportMemoryField,
  RuntimeReportMemoryRow,
  RuntimeReportMemorySource,
} from './runtime-memory.js';
export {
  describeRuntimeReportMemorySource,
  runRuntimeReportInMemory,
} from './runtime-memory.js';
export type {
  RuntimeReportDimensionHints,
  RuntimeReportDimensionKind,
} from './runtime-plan.js';
export type {
  RuntimeReportStatus,
  RuntimeReportStoreOptions,
  SaveRuntimeReportOptions,
} from './runtime-report.js';
export {
  archiveRuntimeReport,
  getRuntimeReport,
  listRuntimeReports,
  RuntimeReport,
  RuntimeReportCollection,
  runStoredRuntimeReport,
  saveRuntimeReport,
} from './runtime-report.js';
export type {
  RuntimeReportAwaitingConfirmation,
  RuntimeReportPrincipal,
  RuntimeReportServerOptions,
  RuntimeReportServerSource,
} from './runtime-server.js';
export {
  archiveRuntimeReportForPrincipal,
  createRuntimeReportConfirmHandler,
  getRuntimeReportServerOptions,
  loadRuntimeReportChart,
  RuntimeReportHttpError,
  runRuntimeReportForPrincipal,
} from './runtime-server.js';
export type {
  RuntimeReportBucket,
  RuntimeReportChart,
  RuntimeReportChartType,
  RuntimeReportDimension,
  RuntimeReportErrorCode,
  RuntimeReportFilter,
  RuntimeReportFilterOp,
  RuntimeReportHaving,
  RuntimeReportHavingOp,
  RuntimeReportMeasure,
  RuntimeReportMeasureFn,
  RuntimeReportScalar,
  RuntimeReportSort,
  RuntimeReportSpec,
} from './runtime-spec.js';
export {
  parseRuntimeReportSpec,
  RUNTIME_REPORT_BUCKETS,
  RUNTIME_REPORT_CHART_TYPES,
  RUNTIME_REPORT_FILTER_OPS,
  RUNTIME_REPORT_HAVING_OPS,
  RUNTIME_REPORT_LIMITS,
  RUNTIME_REPORT_MEASURE_FNS,
  RUNTIME_REPORT_SPEC_VERSION,
  RuntimeReportError,
  runtimeReportSpecDigest,
  serializeRuntimeReportSpec,
} from './runtime-spec.js';
export { runtimeReportSpecHash } from './runtime-spec-hash.js';
export type {
  RuntimeReportTimeIntent,
  RuntimeReportTimeRange,
} from './runtime-time.js';
export {
  parseRuntimeReportTime,
  resolveRuntimeReportTimeRange,
  runtimeReportBucketForSpan,
} from './runtime-time.js';
export type {
  EnqueueReportRefreshOptions,
  EnsureReportSchedulesOptions,
  ReportExecutionPrincipalReference,
  ReportRefreshExecutionAuditEvent,
  ReportRefreshExecutionAuthority,
  ReportRefreshExecutionAuthorityContext,
  ReportRefreshExecutionAuthorityHost,
  ReportRefreshInterceptorOptions,
  ReportRefreshJobArgs,
  ReportScheduleInfo,
  ReportScheduleRunnerConfig,
  ReportScheduleRunnerEvents,
} from './scheduler.js';
export {
  enqueueReportRefresh,
  ensureReportRefreshSchedules,
  ReportScheduleRunner,
  registerReportRefreshExecutionAuthorityHost,
  registerReportRefreshInterceptor,
  registerReportRefreshJobIntegritySigner,
  SmrtPrincipalReportRefreshTask,
  SmrtReportRefreshTask,
} from './scheduler.js';
export {
  assertReportTablesReady,
  REPORT_LOCKS_TABLE,
  REPORT_REFRESH_TASKS_TABLE,
  REPORT_RUNS_TABLE,
  REPORT_RUNTIME_TABLES,
  REPORT_SCHEDULER_TABLES,
  REPORT_SCHEDULES_TABLE,
  REPORT_WATERMARKS_TABLE,
  SmrtReportLock,
  SmrtReportLockCollection,
  SmrtReportRun,
  SmrtReportRunCollection,
  SmrtReportSchedule,
  SmrtReportScheduleCollection,
  SmrtReportWatermark,
  SmrtReportWatermarkCollection,
  scopeKeyForTenant,
} from './state.js';
export type {
  AggregateBuildResult,
  AggregateSelectExpr,
  AggregateSpec,
  ReportAggregateFieldMetadata,
  ReportAggregateFn,
  ReportBucketFieldMetadata,
  ReportDefinition,
  ReportFieldDefinition,
  ReportFieldMetadata,
  ReportGroupFieldMetadata,
  ReportJoinDefinition,
  ReportJoinOptions,
  ReportOperand,
  ReportOptions,
  ReportRefreshConfig,
  ReportRefreshMode,
  ReportRefreshOptions,
  ReportRefreshResult,
  ReportRefreshTrigger,
  ReportRelatedFieldPolicy,
  ReportSource,
  ReportTimeBucketUnit,
} from './types.js';
export type {
  AppliedReportExport,
  ReportBackgroundExportTask,
  ReportExportActionContext,
  ReportExportActionHost,
  ReportExportArtifact,
  ReportExportFormat,
  ReportExportLimits,
  ReportExportPreview,
  ReportExportProgress,
  ReportExportReadPlan,
  ReportExportRequest,
  ReportExportSnapshot,
  ReportExportSnapshotBinding,
  ReportExportSnapshotContext,
  ReportSavedView,
  ReportSavedViewColumn,
  ReportSavedViewDisplay,
  ReportSavedViewGrouping,
  ReportSavedViewPinnedSide,
} from './views.js';
export {
  applyReportExport,
  createReportExportPageRequest,
  createReportExportRequest,
  createReportExportSnapshot,
  migrateReportSavedView,
  normalizeReportSavedView,
  previewReportExport,
  ReportSurfaceValidationError,
  reportDefinitionFingerprint,
  restoreReportSavedView,
  validateReportExportArtifact,
  validateReportExportExecution,
  validateReportExportRequest,
  verifyReportExportSnapshot,
} from './views.js';
