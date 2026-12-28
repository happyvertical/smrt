/**
 * SMRT Migrations Module
 *
 * Production-ready database migration system with:
 * - Migration tracking and checksums
 * - Transaction-wrapped execution
 * - PostgreSQL-specific handling (CONCURRENTLY, lock timeout)
 * - Drift detection
 * - Rollback support
 */

// Installs the tenant-type-agnostic change-feed helpers before a conversion.
export { ensurePostgresChangeFeedAppendFunction } from '../change-feed.js';
// An existing table the comparison could not read
export {
  TableSchemaUnreadableError,
  TableSpellingMismatchError,
  TemporaryTableShadowError,
} from '../schema/inspection.js';
export type {
  RetireConfirmation,
  RetireConfirmationSource,
} from '../schema/types.js';
// System-table tenant columns converted by `smrt db:migrate-uuid` (#3297)
export { SYSTEM_TABLE_TENANT_UUID_COLUMNS } from '../system/schema.js';
// Backfill tracking (data corrections, not schema migrations)
export {
  type BackfillOnceOptions,
  type BackfillOnceOutcome,
  runBackfillOnceInTransaction,
} from './backfill-once.js';
export {
  type BackfillRecord,
  BackfillTableUnavailableError,
  BackfillTracker,
  type BackfillTrackerOptions,
} from './backfill-tracker.js';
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
  resolveRetiredTables,
} from './build-schema.js';
export * from './change-kinds.js';
// Checksum utilities
export {
  checksumMatchesRecorded,
  computeChecksum,
  computeQuotedTextChecksum,
  normalizeSQL,
  normalizeSQLKeepingQuotedText,
  shortChecksum,
  verifyChecksum,
  verifyRecordedChecksum,
} from './checksum.js';
export {
  DeploymentPhaseTracker,
  type DeploymentReconciledContext,
  type DeploymentReconciliation,
  DeploymentStepError,
  type DeploymentStepKey,
  type DeploymentStepMode,
  type DeploymentStepOptions,
  type DeploymentStepRecord,
  type DeploymentStepStatus,
  type DeploymentStepTransaction,
  MAX_DEPLOYMENT_CHECKPOINT_BYTES,
} from './deployment-phase-tracker.js';
export type { DiffOptions } from './differ.js';
// Schema comparison
export {
  canonicalizeDefault,
  generateSchemaDiff,
  getSQLFromDiff,
  hasActionableChanges,
  isAdvisoryOnlyChange,
  isInfoOnlyChange,
  isManualOrAdvisoryChange,
  REQUIRED_COLUMN_NOT_ADDED,
  SchemaComparer,
  uniqueColumnIndexName,
} from './differ.js';
// One-time drop of the five orphaned framework-base tables (#2647)
export {
  type DropFrameworkBaseTablesOptions,
  type DropFrameworkBaseTablesResult,
  dropFrameworkBaseTables,
  FRAMEWORK_BASE_TABLE_NAMES,
  type FrameworkBaseTableName,
  type FrameworkBaseTableRefusal,
  type FrameworkBaseTableReport,
  type FrameworkBaseTablesPlan,
  type PlanFrameworkBaseTableDropOptions,
  planFrameworkBaseTableDrop,
} from './framework-base-tables.js';
export type {
  GeneratedMigration,
  GenerateMigrationOptions,
} from './generator.js';
// Migration file generation
export {
  createMigrationDefinition,
  generateMigrationSequence,
  generateMigrationTimestamp,
  MigrationGenerator,
} from './generator.js';
// Explicit int4 → int8 deployment widening (#2424)
export {
  buildIntegerWidthStatements,
  buildIntegerWidthTableStatements,
  collectIntegerWidthTargets,
  type IntegerWidthColumnReport,
  type IntegerWidthColumnState,
  type IntegerWidthOptions,
  type IntegerWidthPreflightResult,
  type IntegerWidthTableReport,
  type IntegerWidthTarget,
  type IntegerWidthWidenOptions,
  type IntegerWidthWidenResult,
  preflightIntegerWidthWidening,
  widenIntegerColumnsToBigInt,
} from './integer-width.js';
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
} from './migrate-record.js';
// Closed migration failure reasons (#5425): what `MigrationTracker` returns
// and throws for a failed statement, commit or rollback.
export {
  type FailurePhase,
  type GeneratedStatement,
  isMigrationStatementFailure,
  MigrationStatementFailure,
  type StatementKind,
} from './migration-failure.js';
// Cross-process serialization of db:migrate runs (#3634)
export {
  type AcquireMigrationLockOptions,
  acquireMigrationLock,
  DEFAULT_MIGRATION_LOCK_WAIT_TIMEOUT_MS,
  MIGRATION_ADVISORY_LOCK_KEYS,
  type MigrationLock,
  MigrationLockLostError,
  MigrationLockTimeoutError,
  MigrationLockUnsupportedError,
} from './migration-lock.js';
export * from './migration-run-decision.js';
// Money major-units → integer minor-units rescale (#2401)
export {
  buildMinorUnitsStatements,
  type MinorUnitsColumnReport,
  type MinorUnitsColumnState,
  type MinorUnitsOptions,
  MinorUnitsPreflightError,
  type MinorUnitsPreflightResult,
  type MinorUnitsProblemRow,
  type MinorUnitsRescaleOptions,
  type MinorUnitsRescaleResult,
  type MoneyColumnTarget,
  preflightMinorUnitsRescale,
  rescaleMoneyColumnsToMinorUnits,
} from './minor-units.js';
export {
  collectNullEqualIndexTargets,
  migrateNullEqualIndexes,
  type NullEqualIndexOptions,
  type NullEqualIndexPreflight,
  type NullEqualIndexReport,
  type NullEqualIndexTarget,
  nullEqualDuplicateDetector,
  nullEqualIndexStatements,
  preflightNullEqualIndexes,
} from './null-equal-indexes.js';
export {
  checkOldestSupportedRelease,
  checkUnrecordedDatabaseAge,
  compareReleases,
  OLDEST_SUPPORTED_RELEASE,
  OLDEST_SUPPORTED_SYSTEM_SCHEMA,
} from './oldest-supported.js';
// High-level schema orchestration over ObjectRegistry
export {
  assertMigrationAccepted,
  createRegisteredTables,
  getPendingSchemaStatements,
  type MigrateSmrtSchemasOptions,
  type MigrateSmrtSchemasResult,
  MigrationRefusedError,
  migrateSmrtSchemas,
  type PendingSchemaStatementsResult,
  type RelaxedColumn,
  unusedRetireConfirmations,
} from './orchestrate.js';
export {
  declarePermissionIndependentScan,
  type PermissionIndependentScanRunner,
  permissionIndependentScanFor,
} from './permission-independent-scan.js';
export {
  buildPostgresOAuthAuthorityEpochMigration,
  bumpPostgresOAuthAuthorityEpoch,
  type PostgresOAuthAuthorityDimension,
  type PostgresOAuthAuthorityEpochMigrationOptions,
  type PostgresOAuthAuthorityEpochSource,
  readPostgresOAuthAuthorityVersion,
} from './postgres-oauth-authority-epochs.js';
// Stored deprecated qualified names: doctor counts + opt-in backfill (#3338)
export {
  backfillLegacyQualifiedNames,
  collectLegacyQualifiedNameTargets,
  countLegacyQualifiedNameReferences,
  LEGACY_QUALIFIED_NAMES_BACKFILL_PREFIX,
  type LegacyQualifiedNameBackfillOptions,
  type LegacyQualifiedNameBackfillResult,
  type LegacyQualifiedNameOptions,
  type LegacyQualifiedNameReference,
  type LegacyQualifiedNameReport,
  type LegacyQualifiedNameTarget,
  legacyQualifiedNamesBackfillName,
} from './qualified-name-aliases.js';
// Declared table retirements (#5005). Planning is the differ's
// (`DiffOptions.retireDeclaredTables`); packages declare in package.json and
// register through their manifest (`ObjectRegistry.registerPackageManifest`,
// `ObjectRegistry.registerManifestRetiredTables`).
export {
  isRetiredTableRowsAppeared,
  RetiredTableRowsAppearedError,
} from './retire-guard.js';
export {
  isRetireTableConfirmed,
  RETIRE_POSTGRES_SCHEMA,
  type RetireDependent,
  type RetireTableConfirmations,
} from './retire-plan.js';
export {
  FRAMEWORK_PACKAGE_PREFIX,
  honouredRetiredTables,
  mergeRetiredTables,
  parseCarriedRetiredTable,
  RETIRED_TABLE_DEFINITION_SCRIPT,
  type RetiredTable,
  type RetiredTableColumn,
  type RetiredTableDeclaration,
  RetiredTableDeclarationError,
  type RetiredTableDefinition,
  readManifestRetiredTables,
  readRetiredTablesFromPackageJson,
} from './retired-tables.js';
export {
  declareRuntimeManagedDatabase,
  type RuntimeManagedDatabaseDeclaration,
  runtimeManagedDatabaseDeclaration,
} from './runtime-managed-database.js';
export {
  computeManifestSchemaFingerprint,
  computeSchemaFingerprint,
  manifestTableEntries,
  tryComputeManifestSchemaFingerprint,
} from './schema-fingerprint.js';
// SQLite table rebuild (type changes SQLite cannot ALTER in place)
export {
  type BuildSqliteRebuildStatementsInput,
  buildSqliteRebuildStatements,
  isSqliteRebuildPlaceholder,
  type PlanSqliteTableRebuildsOptions,
  planSqliteTableRebuilds,
  rewriteSqliteCreateTable,
  SQLITE_REBUILD_TABLE_PREFIX,
  type SqliteTableRebuildPlan,
  sqliteRebuildPlaceholderSql,
} from './sqlite-rebuild.js';
export {
  assertDatabaseMigratedForBuild,
  MIGRATION_WAIT_TIMEOUT_ENV,
  type MigrationWaitOptions,
  type StartupGuardOptions,
} from './startup-guard.js';
// Core classes
export {
  buildConcurrentIndexPlan,
  extractCreatedIndexName,
  MigrationTracker,
  parsePostgresTimeoutMs,
  planPostgresStatements,
} from './tracker.js';
// Types
export type {
  ApplyMigrationsOptions,
  ColumnDefinitionWithName,
  ColumnInfo,
  DatabaseEngine,
  DatabaseInterface,
  // Data migration types (for STI upgrades, etc.)
  DataMigration,
  DataMigrationResult,
  DataMigrationStatement,
  DriftReport,
  ForeignKeyInfo,
  IndexDefinition,
  IndexInfo,
  MigrationDefinition,
  MigrationMode,
  MigrationResult,
  // From schema types
  MigrationStatus,
  MigrationsConfig,
  // Migration-specific types
  MigrationTrackerOptions,
  ParsedMigrationFile,
  ParseMigrationOptions,
  RollbackOptions,
  SchemaChange,
  SchemaDiff,
  SchemaMigrationRecord,
  StiDiscriminatorMigration,
  TableSchemaInfo,
} from './types.js';
