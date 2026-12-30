/**
 * Utility CLI Commands
 *
 * Commands for introspection, testing, and project management
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkUnrecordedDatabaseAge,
  collectConfirmedRecomputes,
  collectMigrateRecordInput,
  confirmedRetirementsOf,
  ensureDeferredSystemTableCompatibility,
  ensureSystemTables,
  generateDDLForEngine,
  isQualifiedName,
  migratePostgresSystemTimestamps,
  ObjectRegistry,
  packagesSeenInput,
  planForeignKeyCreation,
  planPostgresSystemTimestampMigrations,
  readLastMigrateRecord,
  readRecordedSystemSchema,
  recordSuccessfulMigrate,
  SchemaComparer,
} from '@happyvertical/smrt-core';
import {
  type MigrationDefinition,
  type MigrationResult,
  unusedRetireConfirmations,
} from '@happyvertical/smrt-core/migrations';
import { renderForeignKeyAddStatements } from '@happyvertical/smrt-core/schema';
import type { DomainKnowledgeManifest } from '@happyvertical/smrt-types';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { CLICommand } from '../cli-generator.js';
import { autoDiscoverAndLoad } from '../discovery/index.js';
import { aiCompareCommand, promptsHistoryCommand } from './ai-compare.js';
import { aiTranscriptCommand } from './ai-transcript.js';
import { aiUsageCommand } from './ai-usage.js';
import {
  RESET_RECIPE,
  scanProjectForUnlayeredResets,
} from './cascade-layers-reset-scan.mjs';
import { configExportCommand } from './config-export.js';
import {
  closeDatabaseConnection,
  formatDatabaseDisplayUrl,
  quoteIdentifier,
  redactDatabaseUrlsInText,
} from './db-command-utils.js';
import { dbDiffCommand } from './db-diff.js';
import { dbDropFrameworkBaseTablesCommand } from './db-drop-framework-base-tables.js';
import { dbGenerateCommand } from './db-generate.js';
import { dbHistoryCommand } from './db-history.js';
import { dbMaterializeTenantHierarchyCommand } from './db-materialize-tenant-hierarchy.js';
import {
  getSyntheticMigrationNameForAction,
  type MigrationAction,
  orphanCountSql,
  partitionSchemaChanges,
  planOrphanDispositions,
  printSchemaAdvisories,
  type SchemaChangeLike,
  shouldApplySchemaMigrations,
  shouldFailDbMigrate,
} from './db-migrate-actions.js';
import { dbMigrateAgentScheduleSlugsCommand } from './db-migrate-agent-schedule-slugs.js';
import {
  mayPrintErrorText,
  migrateFailureText,
} from './db-migrate-failure-output.js';
import { dbMigrateInt8Command } from './db-migrate-int8.js';
import { dbMigrateLedgerAccountsCommand } from './db-migrate-ledger-accounts.js';
import { dbMigrateNullEqualIndexesCommand } from './db-migrate-null-equal-indexes.js';
import { dbMigrateUuidCommand } from './db-migrate-uuid.js';
import { dbOrphansCommand } from './db-orphans.js';
import {
  formatParityReport,
  runLiveSchemaParity,
  selectFindings,
} from './db-parity.js';
import {
  dbPermissionsCommand,
  formatPermissionsOutcome,
  outputPermissionsOutcome,
  runPostgresPermissions,
} from './db-permissions.js';
import { dbPruneCommand } from './db-prune.js';
import {
  dbMigrateQualifiedNamesCommand,
  formatLegacyQualifiedNameReport,
  runLegacyQualifiedNameReport,
} from './db-qualified-names.js';
import { dbRollbackCommand } from './db-rollback.js';
import { dbStatusCommand } from './db-status.js';
import { dbUpgradeCommerceMoneyCommand } from './db-upgrade-commerce-money.js';
import { deployCommands } from './deploy.js';
import { devKnowledgeCommands } from './dev-knowledge.js';
import { devRuntimeCommands } from './dev-runtime.js';
import { exportCommand } from './export.js';
import { inferenceHostedCommand } from './inference-hosted.js';
import {
  mcpAppsCommands,
  validateMcpAppsPackage,
} from './mcp-apps-packaging.js';
import { onboardCommands } from './onboard.js';
import { packageManagerCommands } from './package-manager.js';
import { resolvePostgresTimestampMigration } from './postgres-timestamp-migration.js';
import {
  runRuntimeCheckSafely,
  runtimeCheckCommand,
} from './runtime-check-command.js';
import {
  assertNoUnsupportedMigrationFiles,
  assertSchemaContract,
  evaluateSchemaContract,
  SchemaContractError,
  UnsupportedFileMigrationsError,
  UnsupportedMigrationModeError,
} from './schema-contract.js';
import {
  repairStiDiscriminatorRows,
  resolveStiDiscriminatorUpgrade,
  type StiDiscriminatorRepairConflict,
} from './sti-upgrade.js';
import { usersExpireUnhashedSessionsCommand } from './users-expire-unhashed-sessions.js';
import { usersGrantInstallationOwnerCommand } from './users-grant-installation-owner.js';
import { usersProvisionOwnerCommand } from './users-provision-owner.js';

/**
 * Fallbacks for `migrations.postgres.lockTimeout` / `.statementTimeout`.
 *
 * These mirror `DEFAULT_CLI_CONFIG.migrations.postgres` ('30s' / '60s') so a
 * project that never wrote a `migrations` block still gets a bounded
 * PostgreSQL migration rather than an unbounded lock wait (issue #2362).
 */
const DEFAULT_MIGRATION_LOCK_TIMEOUT_MS = 30_000;
const DEFAULT_MIGRATION_STATEMENT_TIMEOUT_MS = 60_000;

function formatSchemaCommandFailureHeader(
  error: unknown,
  fallback: string,
): string {
  if (error instanceof SchemaContractError) {
    return '\n❌ Schema contract failed:';
  }

  if (error instanceof UnsupportedFileMigrationsError) {
    return '\n❌ File-backed migrations are not supported:';
  }

  if (error instanceof UnsupportedMigrationModeError) {
    return '\n❌ Unsupported SMRT migration mode:';
  }

  return fallback;
}

interface SchemaMigrationLogInfo {
  successMessage: string;
  skippedMessage?: string;
}

function migrationErrorMessage(error: MigrationResult['error']): string {
  if (!error) {
    return 'migration failed';
  }

  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function migrationResultFailure(
  results: MigrationResult[],
): MigrationResult | undefined {
  return (
    results.find((result) => !result.success && !result.rolled_back) ??
    results.find((result) => !result.success)
  );
}

/**
 * Whether a successful tracker result actually ran its statements. The
 * tracker's own `applied`/`skipped` flags decide; a sub-millisecond apply
 * reports `execution_time_ms: 0` with `applied: true`, so the duration is
 * only a fallback for a result that carries neither flag (#5005: a fast
 * PGlite DROP TABLE was reported as "already applied").
 */
export function migrationResultRan(result: MigrationResult): boolean {
  if (result.skipped === true || result.applied === false) return false;
  if (result.applied === true) return true;
  return result.execution_time_ms !== 0;
}

/**
 * A failed tracker result as an error `db:migrate` can print: the result's
 * own text only when it may be printed (see `migrateFailureText`), and then
 * the original as `cause`; a database failure is rendered closed and the
 * original is not kept.
 */
function migrationResultError(result: MigrationResult): Error {
  // Tracker string results are its own fixed checksum/retry refusals. Driver
  // failures are always closed Error objects at the tracker boundary.
  if (
    result.error === undefined ||
    typeof result.error === 'string' ||
    mayPrintErrorText(result.error)
  )
    return new Error(`${result.name}: ${migrationErrorMessage(result.error)}`, {
      cause: result.error instanceof Error ? result.error : undefined,
    });
  return new Error(
    `${result.name}: ${migrateFailureText(`migration ${result.name}`, result.error)}`,
  );
}

type DDLPreviewEngine = 'sqlite' | 'duckdb' | 'json' | 'postgres';

export function resolveVitestEntrypoint(fromDir = process.cwd()): string {
  const requireFromDir = createRequire(resolve(fromDir, 'package.json'));
  const vitestPackageJson = requireFromDir.resolve('vitest/package.json');
  return join(dirname(vitestPackageJson), 'vitest.mjs');
}

function resolveDDLPreviewEngine(dbType: string): DDLPreviewEngine {
  switch (dbType) {
    case 'json':
      return 'json';
    case 'duckdb':
      return 'duckdb';
    case 'postgres':
    case 'postgresql':
    case 'pg':
      return 'postgres';
    default:
      return 'sqlite';
  }
}

/**
 * Run an orphan-count `SELECT COUNT(*)` (from `orphanCountSql()`) and read
 * back the count. Adapters disagree on the query-result envelope (some
 * return `{ rows }`, some a bare array), so normalize both the same way the
 * rest of the migration path does.
 *
 * Deliberately NOT best-effort: `--null-orphans` fails closed (#2748 review)
 * — if the probe itself cannot run (bad SQL shape, a permissions error, an
 * adapter that doesn't support the query), that is exactly the "unexpected
 * shape" case the flag must report and withhold on, not silently treat as
 * "zero orphans" and proceed to mutate data anyway. Callers that want the
 * disposition to abort on a probe failure should let this throw and catch
 * it themselves; there is no built-in fallback to 0.
 */
async function countOrphanRows(
  db: DatabaseInterface,
  countSql: string,
): Promise<number> {
  const result = await db.query(countSql);
  const rows = Array.isArray(result)
    ? result
    : ((result as { rows?: unknown[] })?.rows ?? []);
  const raw = (rows[0] as { orphan_count?: unknown } | undefined)?.orphan_count;
  const count = Number(raw);
  if (!Number.isFinite(count)) {
    throw new Error(
      `orphan-count probe returned a non-numeric count: ${JSON.stringify(raw)}`,
    );
  }
  return count;
}

/**
 * Run the framework's deferred system-table compatibility pass after
 * `db:migrate` has created the tables it reshapes (issue #2376).
 *
 * `_smrt_jobs` and `_smrt_job_events` are dual-owned — created here from the
 * jobs manifest, then given their compatibility columns and indexes by
 * `@happyvertical/smrt-core`. On a fresh install the framework bootstrap runs
 * before those tables exist, so without this call the pass would first become
 * reachable at the next process start.
 *
 * Best-effort: the pass is idempotent and re-runs on the next boot, so a
 * failure here must not fail an otherwise-successful migration.
 */
async function settleDeferredCompatibilityAfterMigrate(
  db: DatabaseInterface,
  dbType: string,
  { verbose }: { verbose: boolean },
): Promise<void> {
  // Framework `_smrt_*` tables otherwise appear only when a model first
  // initializes against this database, so a freshly migrated one failed
  // `db:status --parity` with every system table missing (#3297). Its own
  // best-effort step, so a bootstrap failure never skips the pass below.
  try {
    await ensureSystemTables(db, dbType);
  } catch (error) {
    console.warn(
      `⚠️  System-table bootstrap did not complete: ${redactDatabaseUrlsInText(
        migrateFailureText('the system-table bootstrap', error, {
          closeAll: true,
        }),
      )}`,
    );
    console.warn('   It will be retried the next time the framework starts.\n');
  }
  try {
    const { settled } = await ensureDeferredSystemTableCompatibility(
      db,
      dbType,
    );
    if (verbose) {
      console.log(
        settled
          ? 'Deferred system-table compatibility settled (_smrt_jobs, _smrt_job_events)\n'
          : 'Deferred system-table compatibility pending (jobs tables not present)\n',
      );
    }
  } catch (error) {
    console.warn(
      `⚠️  Deferred system-table compatibility did not complete: ${redactDatabaseUrlsInText(
        migrateFailureText('the deferred compatibility pass', error, {
          closeAll: true,
        }),
      )}`,
    );
    console.warn('   It will be retried the next time the framework starts.\n');
  }
}

function formatStiConflictIdentity(
  conflict: StiDiscriminatorRepairConflict,
): string {
  const entries = Object.entries(conflict.conflictIdentity);
  const identity =
    entries.length > 0
      ? entries
          .map(([column, value]) => `${column}=${JSON.stringify(value)}`)
          .join(', ')
      : 'no non-_meta_type conflict columns';
  const ids =
    conflict.legacyId || conflict.qualifiedId
      ? ` (legacy id: ${conflict.legacyId ?? 'unknown'}, qualified id: ${conflict.qualifiedId ?? 'unknown'})`
      : '';

  return `${identity}${ids}`;
}

/**
 * Parsed option bags for the utility command handlers. The CLI parser produces
 * `Record<string, unknown>` (see `ParsedArgs.options`); these interfaces narrow
 * the specific options each command reads without claiming `any`.
 */
interface IntrospectOptions {
  verbose?: boolean;
}

interface TestOptions {
  output?: string;
  'manifest-only'?: boolean;
  /** Compatibility for callers invoking the command handler directly. */
  manifestOnly?: boolean;
}

interface DbSetupOptions {
  drop?: boolean;
  'dry-run'?: boolean;
  verbose?: boolean;
}

interface DbClearCacheOptions {
  verbose?: boolean;
}

interface DbValidateOptions {
  data?: string;
  quick?: boolean;
  json?: boolean;
  verbose?: boolean;
  fix?: boolean;
}

interface DbMigrateOptions {
  'dry-run'?: boolean;
  'postgres-safe'?: boolean;
  'postgres-timestamp-legacy-timezone'?: string;
  'empty-text-as-null'?: boolean;
  force?: boolean;
  'force-migration'?: string | readonly string[];
  'confirm-removed-package'?: string | readonly string[];
  'confirm-recompute'?: string | readonly string[];
  'confirm-retire-table'?: string | readonly string[];
  'repair-data'?: boolean;
  'upgrade-sti'?: boolean;
  'drop-indexes'?: boolean;
  'drop-legacy-natural-key'?: boolean;
  'drop-columns'?: boolean;
  'relax-columns'?: boolean;
  'apply-unblocked'?: boolean;
  'null-orphans'?: boolean;
  verbose?: boolean;
}

interface DoctorOptions {
  fix?: boolean;
  db?: boolean;
  ai?: boolean;
  packages?: boolean;
  check?: boolean;
  json?: boolean;
  probe?: boolean;
  verbose?: boolean;
  'update-permission-baseline'?: boolean;
  'generation-snapshot'?: string;
  'generation-snapshot-sha256'?: string;
  'generation-snapshot-provenance'?: string;
  'generation-snapshot-source-root'?: string;
}

export interface ForceMigrationSelection {
  force: boolean;
  forceMigrations?: readonly string[];
}

/**
 * Require the explicit provenance confirmation before the schema comparer may
 * reinterpret legacy PostgreSQL timestamp-without-time-zone values as UTC
 * instants. Omitting the option intentionally leaves the type drift manual.
 */
export { resolvePostgresTimestampMigration } from './postgres-timestamp-migration.js';

/**
 * Normalize exact migration selectors from the public single/repeated CLI
 * forms. List and wildcard syntax are deliberately rejected: every selected
 * migration must be named by its own exact flag.
 */
export function resolveForceMigrationSelection(
  force: boolean | undefined,
  value: unknown,
): ForceMigrationSelection {
  const globalForce = Boolean(force);

  if (value === undefined) {
    return { force: globalForce };
  }

  const rawValues = Array.isArray(value) ? value : [value];
  const forceMigrations: string[] = [];
  const seen = new Set<string>();

  for (const rawValue of rawValues) {
    if (typeof rawValue !== 'string') {
      throw new Error(
        '--force-migration requires an exact generated migration ID',
      );
    }

    const migrationId = rawValue.trim();
    if (migrationId.length === 0) {
      throw new Error('--force-migration cannot be empty');
    }
    if (migrationId.includes(',')) {
      throw new Error(
        'Comma-separated --force-migration lists are not supported; repeat the flag for each exact ID',
      );
    }
    if (/\s/u.test(migrationId)) {
      throw new Error(
        `Invalid --force-migration ID "${migrationId}": exact IDs cannot contain whitespace`,
      );
    }
    if (/[*?[\]{}]/u.test(migrationId)) {
      throw new Error(
        `Invalid --force-migration ID "${migrationId}": wildcard selectors are not supported`,
      );
    }
    if (migrationId.startsWith('-')) {
      throw new Error(
        `Invalid --force-migration ID "${migrationId}": expected an exact generated migration ID`,
      );
    }

    if (!seen.has(migrationId)) {
      seen.add(migrationId);
      forceMigrations.push(migrationId);
    }
  }

  if (forceMigrations.length === 0) {
    throw new Error('--force-migration requires at least one exact ID');
  }
  if (globalForce) {
    throw new Error(
      'Do not combine --force with --force-migration; choose global forcing or exact migration IDs',
    );
  }

  return { force: false, forceMigrations };
}

export function assertForceMigrationTargetsExist(
  forceMigrations: readonly string[] | undefined,
  generatedMigrationIds: Iterable<string>,
): void {
  if (!forceMigrations?.length) {
    return;
  }

  const generated = new Set(generatedMigrationIds);
  const unknown = forceMigrations.filter(
    (migrationId) => !generated.has(migrationId),
  );
  if (unknown.length > 0) {
    throw new Error(
      `--force-migration target${unknown.length === 1 ? '' : 's'} not found in the current generated migration batch: ${unknown.join(', ')}`,
    );
  }
}

/**
 * Subset of `package.json` fields the doctor command inspects when assessing
 * project health and publish surface.
 */
interface DoctorPackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  private?: boolean;
  main?: unknown;
  module?: unknown;
  svelte?: unknown;
  types?: unknown;
  exports?: unknown;
}

/** Outcome of the doctor's decorator-transform check. */
export interface DecoratorSupportAssessment {
  status: 'ok' | 'warning' | 'error';
  message: string;
}

/**
 * Match an actual `oxc: { … decorator: … }` configuration block.
 *
 * Deliberately stricter than "the words `oxc` and `decorator` both appear":
 * a stray mention in a comment or an unrelated import would otherwise mark the
 * transform configured on a Vite 8 project that throws
 * `SyntaxError: Invalid or unexpected token` on its first SSR request — the
 * exact failure this check exists to catch. The lazy body stops at the first
 * `decorator:` key after the `oxc` object opens.
 *
 * A config that assembles `oxc` indirectly (a spread, or an imported base
 * config) is reported as unconfigured. That direction is the safe one: the
 * recommendation names the exact key to add, whereas the opposite error is
 * silent until runtime.
 */
const OXC_DECORATOR_BLOCK_RE = /\boxc\s*:\s*\{[\s\S]*?\bdecorator\s*:/;

/**
 * Detect whether `vite.config` uses the `@happyvertical/smrt-core/vite` `smrt()`
 * preset or `@happyvertical/smrt-template-sveltekit/host/generate`
 * `cookbookHostVite()`, both of which inject `smrtPlugin` and `oxc.decorator`
 * unless explicitly disabled with `decorators: false` (#6625).
 */
export function hasSmrtVitePreset(viteConfigContent: string | null): {
  preset: boolean;
  decoratorsDisabled: boolean;
} {
  if (!viteConfigContent) return { preset: false, decoratorsDisabled: false };
  const importsCorePreset =
    /@happyvertical\/smrt-core\/vite(?:-preset)?['"]/.test(viteConfigContent) &&
    /\bsmrt\s*\(/.test(viteConfigContent);
  const importsCookbookPreset =
    /@happyvertical\/smrt-template-sveltekit\/host\/generate['"]/.test(
      viteConfigContent,
    ) && /\bcookbookHostVite\s*\(/.test(viteConfigContent);
  const preset = importsCorePreset || importsCookbookPreset;
  const decoratorsDisabled = /\bdecorators\s*:\s*false\b/.test(
    viteConfigContent,
  );
  return { preset, decoratorsDisabled };
}

/**
 * Read the declared Vite major version from a project's package.json.
 *
 * Returns `null` when Vite is absent or the range is not a simple one whose
 * major can be read off the front (`workspace:*`, `*`, a git URL, …); callers
 * treat that as "unknown major" and accept either decorator recipe.
 */
export function resolveDeclaredViteMajor(
  packageJson: DoctorPackageJson,
): number | null {
  const range =
    packageJson.devDependencies?.vite ?? packageJson.dependencies?.vite;
  if (typeof range !== 'string') return null;

  const match = range.match(/(\d+)\s*\./);
  if (!match) return null;

  const major = Number.parseInt(match[1], 10);
  return Number.isFinite(major) ? major : null;
}

/**
 * Assess whether a project's decorator transform is actually configured.
 *
 * The doctor used to require `experimentalDecorators` in tsconfig.json
 * unconditionally, which contradicts the framework's own Vite 8 guidance: the
 * oxc transform does not honor tsconfig `experimentalDecorators` (nor the
 * pre-Vite-8 `esbuild.tsconfigRaw` recipe), so a correctly configured Vite 8
 * project — decorators declared under `oxc.decorator` — was reported broken,
 * and a Vite 8 project relying on tsconfig alone was reported healthy right up
 * until the first SSR request threw `SyntaxError: Invalid or unexpected token`.
 *
 * The check now follows the documented recipe per Vite major:
 * - Vite 8+: `oxc.decorator` in vite.config is the only working configuration.
 * - Vite <8 (or no declared Vite): tsconfig `experimentalDecorators` is the
 *   legacy recipe and remains valid.
 */
export function assessDecoratorSupport(input: {
  viteMajor: number | null;
  viteConfigContent: string | null;
  tsconfigContent: string | null;
}): DecoratorSupportAssessment {
  const { viteMajor, viteConfigContent, tsconfigContent } = input;

  const hasOxcDecorator =
    viteConfigContent !== null &&
    OXC_DECORATOR_BLOCK_RE.test(viteConfigContent);
  const presetInfo = hasSmrtVitePreset(viteConfigContent);
  const hasPresetDecorator =
    presetInfo.preset && !presetInfo.decoratorsDisabled;
  const hasTsconfigDecorators = tsconfigContent?.includes(
    'experimentalDecorators',
  );
  const isVite8Plus = viteMajor !== null && viteMajor >= 8;

  if (hasOxcDecorator) {
    return {
      status: 'ok',
      message: 'oxc.decorator configured in vite.config',
    };
  }

  if (hasPresetDecorator) {
    return {
      status: 'ok',
      message: 'oxc.decorator supplied by smrt() Vite preset',
    };
  }

  if (isVite8Plus) {
    return {
      status: 'error',
      message: hasTsconfigDecorators
        ? 'Vite 8 ignores tsconfig experimentalDecorators - add oxc: { decorator: { legacy: true, emitDecoratorMetadata: true } } to vite.config'
        : 'Add oxc: { decorator: { legacy: true, emitDecoratorMetadata: true } } to vite.config (required for @smrt() under Vite 8+)',
    };
  }

  if (hasTsconfigDecorators) {
    return {
      status: 'ok',
      message: 'experimentalDecorators enabled in tsconfig.json',
    };
  }

  if (viteConfigContent === null && tsconfigContent === null) {
    return {
      status: 'warning',
      message:
        'No vite.config or tsconfig.json found - configure the decorator transform wherever this project compiles @smrt() classes',
    };
  }

  return {
    status: 'error',
    message:
      'No decorator transform configured - add oxc: { decorator: { legacy: true, emitDecoratorMetadata: true } } to vite.config (Vite 8+), or "experimentalDecorators": true to tsconfig.json (vite<8)',
  };
}

// ---------------------------------------------------------------------------
// Agent-addressable surface (#2591)
// ---------------------------------------------------------------------------

/** One agent-addressable entry, whatever declared it. */
export interface AgentSurfaceEntry {
  kind: 'model tool' | 'view intent' | 'playbook';
  /** The name an agent addresses this entry by. */
  name: string;
  detail: string;
}

/** What `smrt doctor` reports about an application's agent surface. */
export interface AgentSurfaceReport {
  /** Artifact the surface was read from, relative to the project root. */
  source?: string;
  modelTools: AgentSurfaceEntry[];
  intents: AgentSurfaceEntry[];
  playbooks: AgentSurfaceEntry[];
  /** Declarations the scanner recognized but could not emit. */
  notStatic: Array<{ sourceFile: string; message: string }>;
  /**
   * Emitted intents whose derived WebMCP tool name something else also claims
   * (#2725).
   *
   * Kept apart from {@link AgentSurfaceReport.notStatic} because the whole
   * point of this report is which operations are present, and these ARE
   * present — they appear in `intents` above. Listing them as "not statically
   * emittable" would contradict the lines directly above them.
   *
   * "Also claimed", not "already taken": a build cannot see the provider's
   * WebMCP `namespace`, and one dissolves a generated-tool collision entirely.
   * Each message states that condition; this header must not assert past it.
   *
   * Deliberately NOT restated in `packages/cli/AGENTS.md`: that chain sits 44
   * bytes under the 32 KB cap `pnpm check:agents-chain` enforces, so any
   * paragraph there fails the build. `packages/scanner/AGENTS.md` carries the
   * rule for this diagnostic, and this comment carries it for the renderer.
   */
  toolNameCollisions: Array<{ sourceFile: string; message: string }>;
}

/**
 * Artifacts the surface is read from, in preference order.
 *
 * A dev/build working copy first, then a library build's output. Both are
 * BUILD artifacts — the whole point of the report is that "what can an agent do
 * in this app" is answerable without mounting a route or starting a server
 * (#2591). Nothing here loads application code.
 */
const AGENT_SURFACE_ARTIFACTS = [
  '.smrt/smrt-knowledge.json',
  'dist/smrt-knowledge.json',
] as const;

/**
 * Whether a parsed artifact has the shape this report reads.
 *
 * Deliberately checks the exact fields the report touches — the schema marker,
 * `surfaces`, and, when present, each `agentSurface` list — rather than trusting
 * the type assertion. Everything here comes off disk and may predate the
 * current schema or have been written by something else entirely.
 */
function isReadableKnowledgeArtifact(
  value: unknown,
): value is DomainKnowledgeManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== 1) return false;
  if (!Array.isArray(record.surfaces)) return false;

  const surface = record.agentSurface;
  if (surface === undefined) return true;
  if (!surface || typeof surface !== 'object' || Array.isArray(surface)) {
    return false;
  }
  const agentSurface = surface as Record<string, unknown>;
  return (
    Array.isArray(agentSurface.intents) &&
    Array.isArray(agentSurface.playbooks) &&
    Array.isArray(agentSurface.diagnostics)
  );
}

/**
 * Read the complete agent-addressable surface from build artifacts alone.
 *
 * Model tools come from the artifact's emitted `mcp` surfaces, which is where
 * core has always recorded them; intents and playbooks come from the emitted
 * agent surface. They are reported together because an agent does not
 * experience them as three mechanisms — it experiences one list of things it
 * can do.
 *
 * @param cwd - Project root to read artifacts from.
 * @returns The report, or `undefined` when no artifact exists yet.
 */
export async function readAgentSurfaceReport(
  cwd: string,
): Promise<AgentSurfaceReport | undefined> {
  const { existsSync, readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');

  for (const candidate of AGENT_SURFACE_ARTIFACTS) {
    const artifactPath = resolve(cwd, candidate);
    if (!existsSync(artifactPath)) continue;

    // Parsing is not validating. `{}` parses fine and would render as a
    // healthy zero-operation surface while ALSO suppressing the fallback to a
    // good `dist/` artifact, and `{ "surfaces": {} }` would throw at `.filter`
    // and abort the whole doctor run. Doctor is a diagnostic: a malformed
    // artifact must be stepped over, never mistaken for an empty one.
    // The projection sits INSIDE the try on purpose. Shape-checking the top
    // level is not enough — a member like `intents: [{}]` passes it and then
    // throws on `intent.capability.effect`. Doctor is a diagnostic tool; a
    // malformed artifact must cost it this candidate, never the whole run.
    try {
      const parsed: unknown = JSON.parse(readFileSync(artifactPath, 'utf-8'));
      if (!isReadableKnowledgeArtifact(parsed)) continue;
      const artifact: DomainKnowledgeManifest = parsed;
      const surface = artifact.agentSurface;

      return {
        source: candidate,
        modelTools: (artifact.surfaces ?? [])
          .filter((entry) => entry.kind === 'mcp')
          .map((entry) => ({
            kind: 'model tool' as const,
            name: String(entry.name),
            detail: `${entry.objectName ?? '?'}.${entry.operation}`,
          }))
          .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
        intents: (surface?.intents ?? []).map((intent) => ({
          kind: 'view intent' as const,
          name: String(intent.id),
          detail: `${intent.capability.effect} · ${intent.planes.join('+')} · ${intent.sourceFile}`,
        })),
        playbooks: (surface?.playbooks ?? []).map((playbook) => ({
          kind: 'playbook' as const,
          name: String(playbook.key),
          detail: `${playbook.steps.length} step(s) · ${playbook.planes.join('+')} · ${playbook.sourceFile}`,
        })),
        notStatic: (surface?.diagnostics ?? [])
          .filter((diagnostic) => diagnostic.code !== 'tool-name-collision')
          .map(describeAgentSurfaceDiagnostic),
        toolNameCollisions: (surface?.diagnostics ?? [])
          .filter((diagnostic) => diagnostic.code === 'tool-name-collision')
          .map(describeAgentSurfaceDiagnostic),
      };
    } catch {}
  }

  return undefined;
}

/** Where a diagnostic points, and what it says, in one printable pair. */
function describeAgentSurfaceDiagnostic(diagnostic: {
  sourceFile: string;
  message: string;
  line?: number;
}): { sourceFile: string; message: string } {
  return {
    sourceFile: diagnostic.line
      ? `${diagnostic.sourceFile}:${diagnostic.line}`
      : String(diagnostic.sourceFile),
    message: String(diagnostic.message),
  };
}

/** Render the surface report as the lines `smrt doctor` prints. */
export function renderAgentSurfaceReport(
  report: AgentSurfaceReport | undefined,
): string[] {
  if (!report) {
    return [
      '  ⚠️  No knowledge artifact found — run a build to emit the agent surface',
    ];
  }

  const lines = [`  Source: ${report.source}`];
  const section = (label: string, entries: AgentSurfaceEntry[]): void => {
    lines.push(`  ${label}: ${entries.length}`);
    for (const entry of entries) {
      lines.push(`    - ${entry.name} (${entry.detail})`);
    }
  };

  section('Generated model tools', report.modelTools);
  section('Declared view intents', report.intents);
  section('Registered playbooks', report.playbooks);

  if (report.notStatic.length > 0) {
    lines.push(`  ⚠️  Not statically emittable: ${report.notStatic.length}`);
    for (const entry of report.notStatic) {
      lines.push(`    - ${entry.sourceFile}: ${entry.message}`);
    }
  }

  if (report.toolNameCollisions.length > 0) {
    lines.push(
      `  ⚠️  Tool name also claimed: ${report.toolNameCollisions.length}`,
    );
    for (const entry of report.toolNameCollisions) {
      lines.push(`    - ${entry.sourceFile}: ${entry.message}`);
    }
  }

  return lines;
}

/**
 * Utility commands for CLI
 */
export const utilityCommands: Record<string, CLICommand> = {
  ...mcpAppsCommands,
  app: {
    name: 'app',
    description:
      'Application operations: install, setup, recover, start, stop, doctor, open, backup, export, import, migrate, worker, dev, build (`smrt app help`)',
    args: ['[operation]', '[args...]'],
    // `main()` dispatches `smrt app …` before this registry is consulted;
    // this entry keeps the group discoverable in `smrt --help` and handles a
    // programmatic invocation through the generic handler.
    handler: async (args) => {
      const { runAppCommand } = await import('../app/cli.js');
      const code = await runAppCommand(args);
      if (code !== 0) process.exitCode = code;
    },
  },
  introspect: {
    name: 'introspect',
    description: 'Analyze project and discover SMRT objects',
    aliases: ['inspect', 'info'],
    args: [],
    options: {
      verbose: {
        type: 'boolean',
        description: 'Show detailed information',
        default: false,
      },
    },
    handler: async (_args: string[], options: IntrospectOptions) => {
      console.log('\n🔍 Introspecting SMRT project...\n');

      // Auto-discover manifests
      const { discovered, totalObjects } = await autoDiscoverAndLoad();

      if (discovered.length === 0) {
        console.log('⚠️  No SMRT manifests found in project or node_modules');
        console.log('\nTo generate a manifest:');
        console.log('  1. Build your project with SMRT objects');
        console.log('  2. Or run: smrt test (generates test manifest)');
        return;
      }

      console.log(`📦 Discovered ${discovered.length} manifest(s):\n`);

      for (const manifest of discovered) {
        const source =
          manifest.source === 'project' ? '📁 Project' : '📦 Package';
        const name = manifest.packageName ? ` (${manifest.packageName})` : '';
        console.log(`${source}${name}`);
        console.log(`  Path: ${manifest.path}`);
        console.log(`  Objects: ${manifest.objectCount}`);
        console.log();
      }

      console.log(`✨ Total objects discovered: ${totalObjects}\n`);

      if (options.verbose) {
        // Show registered objects
        const registeredClasses = ObjectRegistry.getAllClasses();
        if (registeredClasses.size > 0) {
          console.log('📋 Registered Objects:\n');
          for (const [_key, metadata] of registeredClasses) {
            // Issue #951: Use simple name, not qualified map key
            console.log(`  ${metadata.name || _key}`);
            if (metadata.fields) {
              const fieldNames = Object.keys(metadata.fields);
              console.log(`    Fields: ${fieldNames.join(', ')}`);
            }
            console.log();
          }
        }
      }

      console.log('💡 Next steps:');
      console.log('  - Run: smrt objects (list all objects)');
      console.log('  - Run: smrt schema <object> (view object schema)');
      console.log('  - Run: smrt generate-mcp (generate MCP server)');
      console.log();
    },
  },

  test: {
    name: 'test',
    description:
      '[DEPRECATED] Generate test manifest and run tests - use pnpm exec vitest instead',
    args: ['[pattern...]'],
    options: {
      'manifest-only': {
        type: 'boolean',
        description: "Only generate manifest, don't run tests",
        default: false,
      },
      output: {
        type: 'string',
        description: 'Output directory for test manifest',
        default: 'src/manifest',
      },
    },
    handler: async (args: string[], options: TestOptions) => {
      // Show deprecation warning
      console.log(`
╔═══════════════════════════════════════════════════════════════════════╗
║  ⚠️  DEPRECATED: 'smrt test' is deprecated                            ║
╠═══════════════════════════════════════════════════════════════════════╣
║  The vitest plugin now generates manifests automatically.             ║
║                                                                       ║
║  Instead, just run:                                                   ║
║    pnpm exec vitest                                                   ║
║    pnpm exec vitest run                                               ║
║    pnpm test                                                          ║
║                                                                       ║
║  Make sure vitest.config.ts includes:                                 ║
║    import { smrtVitestPlugin } from '@happyvertical/smrt-vitest';     ║
║    plugins: [smrtVitestPlugin()]                                      ║
╚═══════════════════════════════════════════════════════════════════════╝
      `);

      let testExitCode = 0;
      console.log('🧪 Generating test manifest...\n');

      try {
        // Import ManifestBuilder (uses OXC scanner internally)
        const { ManifestBuilder } = await import(
          '@happyvertical/smrt-core/manifest'
        );

        // Discover base classes from external SMRT packages
        const { discoverBaseClasses } = await import(
          '@happyvertical/smrt-core/manifest/discover-base-classes'
        );

        const baseClasses = await discoverBaseClasses();

        console.log(
          `[smrt test] Discovered ${baseClasses.length} base classes (including ${baseClasses.length - 3} from external packages)`,
        );

        // Generate test manifest using ManifestBuilder with OXC scanner
        const builder = new ManifestBuilder();
        const manifest = await builder.generate({
          // File discovery
          include: ['src/**/*.ts'],
          exclude: ['src/**/*.d.ts', 'node_modules/**', 'dist/**', 'build/**'],

          // Scanner configuration
          baseClasses,
          followImports: true,
          loadViteConfig: true,
          discoverExternalPackages: true,
          includeExternalBaseClasses: true,
          includePrivateMethods: false,
          includeStaticMethods: true,

          // Output configuration: only the test manifest. `.smrt/manifest.json`
          // belongs to the production build; a test-inclusive scan there
          // surfaced inline fixtures to every production reader (#2760).
          outputMode: 'explicit',
          outputDir: options.output || 'src/manifest',
          outputName: 'test-manifest.json',
          generateTypeStub: true,
          stubName: 'test-manifest-stub.ts',

          // Metadata
          injectPackageInfo: true,
          moduleType: 'smrt',
        });

        console.log(
          `[MANIFEST] Generated manifest with ${Object.keys(manifest.objects).length} objects`,
        );
        console.log(
          `[MANIFEST] Objects:`,
          Object.keys(manifest.objects).join(', '),
        );

        // Write the requested output directory (the only test manifest).
        const outputDir = resolve(
          process.cwd(),
          options.output || 'src/manifest',
        );
        mkdirSync(outputDir, { recursive: true });

        // ManifestBuilder already published the JSON manifest here.
        const jsonPath = resolve(outputDir, 'test-manifest.json');

        // Write TypeScript stub
        const tsContent = `/**
 * Test manifest stub
 * This file is generated by \`smrt test\`
 *
 * DO NOT EDIT MANUALLY - This file is automatically generated
 */

import type { SmartObjectManifest } from '@happyvertical/smrt-core/scanner';

export const testManifest: SmartObjectManifest = ${JSON.stringify(manifest, null, 2)} as const;

export default testManifest;
`;
        const tsPath = resolve(outputDir, 'test-manifest-stub.ts');
        writeFileSync(tsPath, tsContent);

        const objectCount = Object.keys(manifest.objects).length;
        console.log(
          `✅ Generated test manifest with ${objectCount} test object(s)`,
        );
        console.log(`   JSON:    ${jsonPath}`);
        console.log(`   TS:      ${tsPath}\n`);

        // Run tests if requested
        if (!(options['manifest-only'] ?? options.manifestOnly)) {
          console.log('🧪 Running tests...\n');

          const { spawn } = await import('node:child_process');

          // Only a missing vitest is skipped; a failed run fails the command.
          let vitestEntrypoint: string | undefined;
          try {
            vitestEntrypoint = resolveVitestEntrypoint();
          } catch {
            console.log('⚠️  Vitest not found, skipping test execution');
            console.log('   Install with: npm install -D vitest');
          }

          if (vitestEntrypoint) {
            // Run vitest with forwarded arguments (file patterns)
            const vitestArgs = [vitestEntrypoint, 'run', ...args];
            // The test run's manifest is this file, never `.smrt/manifest.json`
            // (#4128): register it so the run's workers read it first.
            const { registerActiveTestManifestPath } = await import(
              '@happyvertical/smrt-core/manifest'
            );
            registerActiveTestManifestPath(process.cwd(), jsonPath);
            const proc = spawn(process.execPath, vitestArgs, {
              stdio: 'inherit',
            });

            testExitCode = await new Promise<number>((resolve) => {
              // No code: the run was killed by a signal.
              proc.on('close', (code) => resolve(code ?? 1));
              proc.on('error', (error) => {
                console.error(`❌ Failed to run vitest: ${error.message}`);
                resolve(1);
              });
            });
          }
        }

        console.log('\n💡 Next steps:');
        console.log('  - Run: smrt introspect (view discovered objects)');
        console.log();
      } catch (error) {
        console.error('❌ Failed to generate test manifest:');
        if (error instanceof Error) {
          console.error(`   ${error.message}`);
          if (error.stack) {
            console.error('\nStack trace:');
            console.error(error.stack);
          }
        } else {
          console.error(error);
        }
        process.exit(1);
      }
      if (testExitCode !== 0) process.exit(testExitCode);
    },
  },

  'db:setup': {
    name: 'db:setup',
    description:
      '[DEPRECATED] Use db:migrate instead. Initialize database schema for all registered SMRT objects',
    aliases: ['db-setup', 'setup-db'],
    args: [],
    options: {
      drop: {
        type: 'boolean',
        description: 'Drop existing tables before creating (destructive)',
        default: false,
      },
      'dry-run': {
        type: 'boolean',
        description: 'Show SQL DDL without executing',
        default: false,
      },
      verbose: {
        type: 'boolean',
        description: 'Show detailed output',
        default: false,
      },
    },
    handler: async (_args: string[], options: DbSetupOptions) => {
      console.warn(
        '\n⚠️  db:setup is deprecated. Use "smrt db:migrate" instead.\n' +
          '   db:migrate now creates new tables automatically.\n' +
          '   db:setup will be removed in a future version.\n',
      );
      console.log('🔍 Discovering SMRT objects...\n');

      let db: DatabaseInterface | undefined;

      try {
        // 1. Load CLI config
        const { getPackageConfig } = await import('@happyvertical/smrt-config');
        const { DEFAULT_CLI_CONFIG } = await import('../config.js');
        const config = getPackageConfig('cli', DEFAULT_CLI_CONFIG);

        // 2. Validate database configuration
        if (!config.database?.url || config.database.url === ':memory:') {
          console.error('❌ Database configuration required for db:setup');
          console.error('\nPlease configure database in smrt.config.js:');
          console.error('\n  export default {');
          console.error('    packages: {');
          console.error('      cli: {');
          console.error('        database: {');
          console.error("          type: 'sqlite',");
          console.error("          url: './dev.db'");
          console.error('        }');
          console.error('      }');
          console.error('    }');
          console.error('  }\n');
          process.exit(1);
        }

        const dbUrl = config.database.url;
        const dbType = config.database.type || 'sqlite';

        await assertNoUnsupportedMigrationFiles(config);

        if (options.verbose) {
          console.log(`Database type: ${dbType}`);
          console.log(
            `Database URL:  ${formatDatabaseDisplayUrl(dbType, dbUrl)}\n`,
          );
        }

        // 3. Auto-discover and load manifests
        const { discovered, totalObjects } = await autoDiscoverAndLoad();

        if (discovered.length === 0) {
          console.error('❌ No SMRT manifests found');
          console.error('\nTo generate a manifest:');
          console.error('  1. Build your project with SMRT objects');
          console.error('  2. Or run: smrt test (generates test manifest)\n');
          process.exit(1);
        }

        console.log(
          `✓ Found ${totalObjects} object(s) in ${discovered.length} manifest(s)\n`,
        );

        assertSchemaContract(
          await evaluateSchemaContract({
            discovered,
            schemaContract: config.schemaContract,
          }),
        );

        // 4. Get initialization order (topological sort respecting FK dependencies)
        const initOrder = ObjectRegistry.getInitializationOrder();
        const engine = resolveDDLPreviewEngine(dbType);
        const schemas = Object.values(
          ObjectRegistry.getAllSchemasAsDefinitions(),
        );
        const preflightTables = new Set(
          schemas.map((schema) => schema.tableName),
        );
        const missingPreflightTables = [
          ...new Set(
            initOrder.flatMap((className) => {
              const tableName = ObjectRegistry.getTableName(className);
              return tableName && !preflightTables.has(tableName)
                ? [tableName]
                : [];
            }),
          ),
        ].sort();
        if (missingPreflightTables.length > 0) {
          throw new Error(
            `Cannot safely preflight database setup because structured schema definitions are missing for: ${missingPreflightTables.join(', ')}. Rebuild the package manifests before running db:setup.`,
          );
        }
        // Preflight the complete graph before connecting, prompting for a
        // destructive drop, or otherwise mutating the database. This keeps
        // execution fail-closed on the same unsupported engine shapes that
        // dry-run reports.
        const plan = planForeignKeyCreation(schemas, engine);

        if (options.verbose) {
          console.log('📋 Initialization order (respecting dependencies):');
          for (let i = 0; i < initOrder.length; i++) {
            const className = initOrder[i];
            const inheritanceChain =
              ObjectRegistry.getInheritanceChain(className);
            const chain =
              inheritanceChain.length > 1
                ? ` → ${inheritanceChain.slice(0, -1).join(' → ')}`
                : '';
            console.log(`  ${i + 1}. ${className}${chain}`);
          }
          console.log();
        }

        // 5. Dry-run mode: Show SQL without executing
        if (options['dry-run']) {
          console.log('📋 SQL Preview (not executed):\n');

          for (const schema of plan.schemas) {
            const ddl = generateDDLForEngine(schema, engine);
            console.log(`-- Table: ${schema.tableName}`);
            console.log(ddl.createTable);
            for (const statement of [...ddl.indexes, ...ddl.triggers]) {
              console.log(statement);
            }
            console.log();
          }
          if (plan.deferredStatements.length > 0) {
            console.log('-- Deferred foreign-key constraints');
            for (const statement of plan.deferredStatements) {
              console.log(statement);
            }
            console.log();
          }

          console.log('✅ Dry-run complete (no changes made)\n');
          return;
        }

        // 6. Create database connection
        console.log('🗄️  Connecting to database...\n');

        const { getDatabase } = await import('@happyvertical/sql');
        db = await getDatabase({ type: dbType, url: dbUrl });

        console.log(
          `✓ Connected to ${formatDatabaseDisplayUrl(dbType, dbUrl)}\n`,
        );

        // 7. Drop tables if requested
        if (options.drop) {
          console.log(
            '⚠️  WARNING: --drop will DELETE ALL DATA in existing tables',
          );

          // In non-interactive mode, fail fast
          if (!config.interactive) {
            console.error('❌ Cannot use --drop in non-interactive mode');
            console.error(
              '   Set interactive: true in config or run without --drop\n',
            );
            process.exitCode = 1;
            return;
          }

          // Prompt for confirmation
          const readline = await import('node:readline/promises');
          const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
          });

          const answer = await rl.question('Continue? (y/N): ');
          rl.close();

          if (answer.toLowerCase() !== 'y' && answer.toLowerCase() !== 'yes') {
            console.log('\n❌ Cancelled by user\n');
            return;
          }

          console.log('\n🗑️  Dropping existing tables...\n');

          // Drop in reverse order (children before parents)
          const dropOrder = [...initOrder].reverse();
          const dropEngine = resolveDDLPreviewEngine(dbType);

          if (dropEngine === 'sqlite') {
            await db.query('PRAGMA foreign_keys = OFF');
          }
          try {
            for (const className of dropOrder) {
              const tableName = ObjectRegistry.getTableName(className);
              if (!tableName) continue;

              try {
                const cascade = dropEngine === 'postgres' ? ' CASCADE' : '';
                await db.query(
                  `DROP TABLE IF EXISTS ${quoteIdentifier(tableName)}${cascade}`,
                );
                console.log(`  ✓ Dropped ${tableName}`);
              } catch (error) {
                if (options.verbose) {
                  console.log(
                    `  ⚠️  Could not drop ${tableName}: ${redactDatabaseUrlsInText(String(error))}`,
                  );
                }
                throw new Error(
                  `Refusing to continue after failing to drop ${tableName}; dependency or foreign-key constraints may still be active.`,
                  { cause: error },
                );
              }
            }
          } finally {
            if (dropEngine === 'sqlite') {
              await db.query('PRAGMA foreign_keys = ON');
            }
          }

          console.log();
        }

        // 8. Create tables
        console.log('🔨 Creating tables...\n');

        const { createSchemaManager } = await import(
          '@happyvertical/smrt-core/schema'
        );

        const schemaManager = createSchemaManager(db, {
          engine,
          skipTriggers:
            typeof (db as { exportTable?: unknown }).exportTable === 'function',
        });
        try {
          // Execute the exact preflighted schema set as one dependency-aware
          // unit. Rebuilding schemas per class after --drop could otherwise
          // discover an unsupported shape only after destructive mutation.
          await schemaManager.ensureTables(schemas);
        } catch (error) {
          console.error(
            `  ✗ Schema creation failed: ${redactDatabaseUrlsInText(String(error))}`,
          );
          if (options.verbose && error instanceof Error && error.stack) {
            console.error(`\n${redactDatabaseUrlsInText(error.stack)}\n`);
          }
          throw new Error(
            'Refusing to report database setup success after schema creation failed.',
            { cause: error },
          );
        }

        let tablesCreated = 0;
        let tablesSkipped = 0;

        for (const className of initOrder) {
          const tableStrategy = ObjectRegistry.getTableStrategy(className);
          const stiBase = ObjectRegistry.getSTIBase(className);
          // R5-canon: qualified-to-qualified STI-child detection.
          const registered = ObjectRegistry.getClass(className);
          const qualifiedClassName =
            registered?.qualifiedName ?? registered?.name ?? className;

          // Skip STI children (schema already created by base class)
          if (
            tableStrategy === 'sti' &&
            stiBase &&
            stiBase !== qualifiedClassName &&
            stiBase !== className
          ) {
            tablesSkipped++;
            if (options.verbose) {
              console.log(`  ⊙ ${className} (shares table with ${stiBase})`);
            }
            continue;
          }

          const tableName = ObjectRegistry.getTableName(className);
          const fields = ObjectRegistry.getFields(className);
          const fieldCount = fields?.size || 0;

          console.log(`  ✓ ${tableName} (${fieldCount} columns)`);
          tablesCreated++;
        }

        // 9. Report summary
        console.log();
        if (tablesSkipped > 0) {
          console.log(
            `  (${tablesSkipped} STI child class(es) share parent tables)`,
          );
          console.log();
        }
        console.log(`✅ Successfully initialized ${tablesCreated} table(s)\n`);

        console.log('💡 Next steps:');
        console.log('  - Your SMRT objects are ready to use!');
        console.log('  - Run: smrt introspect (view discovered objects)');
        console.log();
      } catch (error) {
        console.error(
          formatSchemaCommandFailureHeader(
            error,
            '\n❌ Database setup failed:',
          ),
        );
        if (error instanceof Error) {
          console.error(`   ${redactDatabaseUrlsInText(error.message)}`);
          if (options.verbose && error.stack) {
            console.error('\nStack trace:');
            console.error(redactDatabaseUrlsInText(error.stack));
          }
        } else {
          console.error(redactDatabaseUrlsInText(String(error)));
        }
        process.exitCode = 1;
        return;
      } finally {
        await closeDatabaseConnection(db);
      }
    },
  },

  'db:clear-cache': {
    name: 'db:clear-cache',
    description:
      'Clear cached database connections (useful when JSON files change)',
    aliases: ['clear-cache'],
    args: [],
    options: {
      verbose: {
        type: 'boolean',
        description: 'Show detailed output',
        default: false,
      },
    },
    handler: async (_args: string[], options: DbClearCacheOptions) => {
      try {
        const { clearConnectionCache } = await import('@happyvertical/sql');
        clearConnectionCache();

        console.log('\n✅ Database connection cache cleared');
        console.log(
          '   Next database operation will create fresh connections\n',
        );

        if (options.verbose) {
          console.log('💡 This is useful when:');
          console.log('   - JSON data files have been modified');
          console.log('   - Schema has changed and you need fresh connections');
          console.log('   - Debugging connection/schema issues\n');
        }
      } catch (error) {
        console.error('❌ Failed to clear cache:');
        if (error instanceof Error) {
          console.error(`   ${redactDatabaseUrlsInText(error.message)}`);
        }
        process.exit(1);
      }
    },
  },

  'db:validate': {
    name: 'db:validate',
    description:
      'Validate JSON database integrity or configured PostgreSQL permissions',
    aliases: ['json:validate', 'validate-db'],
    args: [],
    options: {
      data: {
        type: 'string',
        description: 'Path to data directory (auto-detected if not provided)',
        short: 'd',
      },
      quick: {
        type: 'boolean',
        description:
          'Quick validation (structure and types only, skip FK checks)',
        default: false,
        short: 'q',
      },
      json: {
        type: 'boolean',
        description: 'Output results as JSON (for CI integration)',
        default: false,
      },
      verbose: {
        type: 'boolean',
        description: 'Show detailed validation information',
        default: false,
        short: 'v',
      },
      fix: {
        type: 'boolean',
        description:
          'Attempt to fix correctable issues (e.g., missing defaults)',
        default: false,
        short: 'f',
      },
    },
    handler: async (_args: string[], options: DbValidateOptions) => {
      const startTime = Date.now();
      // An explicit JSON data directory always retains the JSON validation path.
      const { getPackageConfig } = await import('@happyvertical/smrt-config');
      const { DEFAULT_CLI_CONFIG } = await import('../config.js');
      const config = getPackageConfig('cli', DEFAULT_CLI_CONFIG);
      if (!options.data && config.database?.type === 'postgres') {
        const permissions = await runPostgresPermissions({}, true);
        if (!permissions.skipped) {
          outputPermissionsOutcome(permissions, options.json);
          return;
        }
      }

      try {
        const {
          resolveDataPath,
          discoverJsonFiles,
          JsonDatabaseValidator,
          displayValidationResults,
        } = await import('./json-validator.js');

        // 1. Resolve data path
        const dataPath = await resolveDataPath(options.data);

        if (!dataPath) {
          console.error('\n❌ Could not find data directory');
          console.error('\nPlease specify the data path:');
          console.error('  smrt db:validate --data ./data');
          console.error('\nOr configure it in smrt.config.js:');
          console.error('  database: { type: "json", url: "./data" }');
          process.exit(1);
        }

        if (!options.json) {
          console.log('\n🔍 Validating JSON database...\n');
          console.log(`  Data path: ${dataPath}`);
        }

        // 2. Auto-discover manifests
        const { discovered, totalObjects } = await autoDiscoverAndLoad();

        if (discovered.length === 0 && !options.json) {
          console.log('\n⚠️  No SMRT manifests found - generating...');

          // Generate manifest on the fly using ManifestBuilder (with OXC scanner)
          try {
            const { ManifestBuilder } = await import(
              '@happyvertical/smrt-core/manifest'
            );
            const { discoverBaseClasses } = await import(
              '@happyvertical/smrt-core/manifest/discover-base-classes'
            );

            const baseClasses = await discoverBaseClasses();
            const builder = new ManifestBuilder();

            await builder.generate({
              include: ['src/**/*.ts'],
              // A production manifest never describes inline test fixtures
              // (#2760).
              exclude: [
                'src/**/*.d.ts',
                '**/*.test.ts',
                '**/*.spec.ts',
                'node_modules/**',
                'dist/**',
              ],
              baseClasses,
              followImports: true,
              discoverExternalPackages: true,
              includePrivateMethods: false,
              includeStaticMethods: true,
              outputDir: 'src/manifest',
              outputName: 'manifest.json',
              injectPackageInfo: true,
            });

            console.log('  ✓ Generated manifest from source files');
          } catch (err) {
            if (!options.json) {
              console.warn('  ⚠️  Could not generate manifest:', err);
            }
          }
        } else if (!options.json) {
          console.log(`  Manifest: ${totalObjects} object(s) discovered`);
        }

        // 3. Discover JSON files
        const jsonFiles = await discoverJsonFiles(dataPath);

        if (jsonFiles.length === 0) {
          if (options.json) {
            console.log(
              JSON.stringify(
                {
                  timestamp: new Date().toISOString(),
                  dataPath,
                  manifestPath: null,
                  duration: Date.now() - startTime,
                  totalFiles: 0,
                  totalRecords: 0,
                  validRecords: 0,
                  invalidRecords: 0,
                  issues: { errors: 0, warnings: 1, info: 0 },
                  objectResults: [],
                },
                null,
                2,
              ),
            );
          } else {
            console.log('\n⚠️  No JSON data files found in', dataPath);
            console.log(
              '   Looking for: *.json (excluding schema/config files)\n',
            );
          }
          return;
        }

        if (!options.json) {
          console.log(`  Files: ${jsonFiles.length} JSON file(s)\n`);
        }

        // 4. Create validator and run
        const validator = new JsonDatabaseValidator({
          dataPath,
          quickMode: options.quick || false,
          verbose: options.verbose || false,
        });

        const results = await validator.validate(jsonFiles);

        // 5. Apply fixes if requested
        if (options.fix && results.fixableIssues.length > 0) {
          const fixedCount = await validator.applyFixes(results.fixableIssues);
          if (!options.json && fixedCount > 0) {
            console.log(`  🔧 Fixed ${fixedCount} issue(s)\n`);
          }
        }

        // 6. Generate and display summary
        const manifestPath = discovered.length > 0 ? discovered[0].path : null;
        const summary = validator.generateSummary(
          results,
          Date.now() - startTime,
          manifestPath,
        );

        if (options.json) {
          console.log(JSON.stringify(summary, null, 2));
        } else {
          displayValidationResults(summary, options.verbose || false);
        }

        // 7. Exit with appropriate code
        if (summary.issues.errors > 0) {
          process.exit(1);
        }
      } catch (error) {
        if (options.json) {
          console.log(
            JSON.stringify(
              {
                timestamp: new Date().toISOString(),
                error: redactDatabaseUrlsInText(
                  error instanceof Error ? error.message : String(error),
                ),
                duration: Date.now() - startTime,
              },
              null,
              2,
            ),
          );
        } else {
          console.error('\n❌ Validation failed:');
          if (error instanceof Error) {
            console.error(`   ${redactDatabaseUrlsInText(error.message)}`);
            if (options.verbose && error.stack) {
              console.error('\nStack trace:');
              console.error(redactDatabaseUrlsInText(error.stack));
            }
          } else {
            console.error(redactDatabaseUrlsInText(String(error)));
          }
        }
        process.exit(1);
      }
    },
  },

  'db:migrate': {
    name: 'db:migrate',
    description:
      'Synchronize database schema with registered SMRT objects (add missing columns/indexes)',
    aliases: ['migrate', 'db-migrate'],
    args: [],
    options: {
      'dry-run': {
        type: 'boolean',
        description: 'Show SQL changes without executing',
        default: false,
      },
      'postgres-safe': {
        type: 'boolean',
        description:
          'PostgreSQL concurrent-index mode: commit non-index DDL atomically, then build each index with CREATE INDEX CONCURRENTLY outside that transaction. Trades batch atomicity for availability; lock_timeout/statement_timeout apply either way.',
        default: false,
      },
      'postgres-timestamp-legacy-timezone': {
        type: 'string',
        description:
          'Confirm that legacy PostgreSQL timestamp-without-time-zone values are UTC wall times before converting them to timestamptz. Exact value required: UTC; omitted by default.',
      },
      'empty-text-as-null': {
        type: 'boolean',
        description:
          'Store empty or whitespace-only text as NULL when converging a nullable legacy text column to a typed column (timestamp, JSON, integer). Any other value that does not convert still blocks, and NOT NULL columns are never changed. Off by default.',
        default: false,
      },
      force: {
        type: 'boolean',
        description:
          'Force re-apply even if already applied (skip checksum validation)',
        default: false,
      },
      'confirm-removed-package': {
        type: 'string',
        description:
          'Confirm one missing package was removed on purpose. Repeat for each package.',
        multiple: true,
      },
      'confirm-recompute': {
        type: 'string',
        description:
          'Make one ordinary column calculated although stored values differ from the expression, as <table>.<column>: the stored values are replaced by the calculated ones, and the run records it. Without it the conversion applies only when no stored value changes, and stops otherwise, naming the count and example rows. Repeat for each column.',
        multiple: true,
      },
      'confirm-retire-table': {
        type: 'string',
        description:
          'Retire one declared table although the live table is not the one any release its declaration lists describes. Exact table name, no patterns; repeat for each table. Lifts only that stop: rows, dependents and declarations still stop.',
        multiple: true,
      },
      'force-migration': {
        type: 'string',
        description:
          'Force one generated migration by exact ID; repeat for multiple IDs while all other guards remain enabled',
        multiple: true,
      },
      'repair-data': {
        type: 'boolean',
        description:
          'Apply safe data repairs after schema migrations (currently legacy STI discriminator rows)',
        default: false,
      },
      'upgrade-sti': {
        type: 'boolean',
        description: '[Deprecated] Use --repair-data instead',
        default: false,
      },
      'drop-indexes': {
        type: 'boolean',
        description:
          'Drop orphan indexes (in DB but not in manifest, excluding *_pkey/*_key implicit-from-constraint indexes). Off by default.',
        default: false,
      },
      'drop-legacy-natural-key': {
        type: 'boolean',
        description:
          'Drop the legacy global (slug, context) unique index a tenant-led natural key superseded on a table that is tenant-owned by its tenantId field. Off by default: db:migrate builds the tenant-led index beside it so code still on the previous release keeps upserting. Pass this once every instance runs the release that upserts on the tenant-led key.',
        default: false,
      },
      'drop-columns': {
        type: 'boolean',
        description:
          'DESTRUCTIVE: drop orphan columns (in DB but not in manifest). Off by default; orphans are always reported.',
        default: false,
      },
      'relax-columns': {
        type: 'boolean',
        description:
          'Apply constraint relaxations the manifest implies: DROP DEFAULT on live columns stricter than the manifest, and DROP NOT NULL on orphan NOT NULL columns. Off by default, except that every engine always drops NOT NULL from a column the manifest declares nullable; every relaxation is reported.',
        default: false,
      },
      'apply-unblocked': {
        type: 'boolean',
        description:
          'Removed: migrate is all or nothing now; partial apply is gone.',
      },
      'null-orphans': {
        type: 'boolean',
        description:
          'For a foreign key blocked only by orphan child rows: null the orphaned references when the child column is nullable, then add the foreign key. Refuses with the existing manual-repair message when the child column is NOT NULL. Never deletes rows. Off by default.',
        default: false,
      },
      verbose: {
        type: 'boolean',
        description: 'Show detailed output',
        default: false,
        short: 'v',
      },
    },
    handler: async (_args: string[], options: DbMigrateOptions) => {
      // Kept declared so this parser reaches the custom removal message.
      if (options['apply-unblocked'] !== undefined) {
        console.error(
          '--apply-unblocked was removed: migrate is all or nothing now; partial apply is gone. See packages/cli/agents/db-migrate-all-or-nothing.md',
        );
        process.exitCode = 1;
        return;
      }
      console.log('\n🔄 Migrating database schema...\n');

      let db: DatabaseInterface | undefined;
      let migrationLock:
        | { assertHeld(): Promise<void>; release(): Promise<void> }
        | undefined;
      // The operation a database failure is reported against: fixed text,
      // the only description such a failure prints.
      let operation = 'db:migrate';

      try {
        const forceSelection = resolveForceMigrationSelection(
          options.force,
          options['force-migration'],
        );
        const postgresTimestampMigration = resolvePostgresTimestampMigration(
          options['postgres-timestamp-legacy-timezone'],
        );
        const isDryRun = options['dry-run'] ?? false;

        // 1. Load CLI config
        const { getPackageConfig } = await import('@happyvertical/smrt-config');
        const { DEFAULT_CLI_CONFIG } = await import('../config.js');
        const config = getPackageConfig('cli', DEFAULT_CLI_CONFIG);

        // 2. Validate database configuration
        if (!config.database?.url || config.database.url === ':memory:') {
          console.error('❌ Database configuration required for db:migrate');
          console.error('\nPlease configure database in smrt.config.js:');
          console.error('\n  export default {');
          console.error('    packages: {');
          console.error('      cli: {');
          console.error('        database: {');
          console.error("          type: 'sqlite',");
          console.error("          url: './dev.db'");
          console.error('        }');
          console.error('      }');
          console.error('    }');
          console.error('  }\n');
          process.exit(1);
        }

        const dbUrl = config.database.url;
        const dbType = config.database.type || 'sqlite';

        await assertNoUnsupportedMigrationFiles(config);

        if (options.verbose) {
          console.log(`Database type: ${dbType}`);
          console.log(
            `Database URL:  ${formatDatabaseDisplayUrl(dbType, dbUrl)}\n`,
          );
        }

        // 3. Check for JSON adapter (limited support)
        // Note: JSON adapter type may not be in strict config types but could be used
        if ((dbType as string) === 'json') {
          console.log('⚠️  JSON adapter has limited migration support');
          console.log(
            '   JSON databases infer schema from data, not DDL statements.',
          );
          console.log(
            '   New columns will be available automatically when data is written.\n',
          );
          console.log('💡 To sync schema, consider:');
          console.log('   - Re-exporting data with updated schema');
          console.log('   - Using smrt db:validate --fix to check integrity\n');
          return;
        }

        // 4. Auto-discover and load manifests
        const { discovered, totalObjects } = await autoDiscoverAndLoad();

        if (discovered.length === 0) {
          console.error('❌ No SMRT manifests found');
          console.error('\nTo generate a manifest:');
          console.error('  1. Build your project with SMRT objects');
          console.error('  2. Or run: smrt test (generates test manifest)\n');
          process.exit(1);
        }

        console.log(
          `✓ Found ${totalObjects} object(s) in ${discovered.length} manifest(s)\n`,
        );

        assertSchemaContract(
          await evaluateSchemaContract({
            discovered,
            schemaContract: config.schemaContract,
          }),
        );

        // 5. Get initialization order (topological sort respecting FK dependencies)
        const initOrder = ObjectRegistry.getInitializationOrder();

        // 6. Get all merged schemas as SchemaDefinition objects
        // This format is compatible with SchemaComparer for proper diff detection
        const manifestSchemas = ObjectRegistry.getAllSchemasAsDefinitions();

        if (options.verbose) {
          console.log('📋 Tables to check (in dependency order):');
          for (let i = 0; i < initOrder.length; i++) {
            const className = initOrder[i];
            const tableName = ObjectRegistry.getTableName(className);
            const tableStrategy = ObjectRegistry.getTableStrategy(className);
            const stiBase = ObjectRegistry.getSTIBase(className);
            // R5-canon: qualified-to-qualified STI-child detection.
            const registered = ObjectRegistry.getClass(className);
            const qualifiedClassName =
              registered?.qualifiedName ?? registered?.name ?? className;

            if (
              tableStrategy === 'sti' &&
              stiBase &&
              stiBase !== qualifiedClassName &&
              stiBase !== className
            ) {
              console.log(
                `  ${i + 1}. ${className} → ${tableName} (STI child of ${stiBase})`,
              );
            } else {
              console.log(`  ${i + 1}. ${className} → ${tableName}`);
            }
          }
          console.log();
        }

        // 7. Connect to database
        console.log('🗄️  Connecting to database...\n');

        const { getDatabase } = await import('@happyvertical/sql');
        db = await getDatabase({ type: dbType, url: dbUrl });

        // Check if adapter supports schema introspection
        if (!db.getTableSchema || !db.alterTable) {
          console.error(
            `❌ Database adapter '${dbType}' does not support schema migration`,
          );
          console.error('   Required methods: getTableSchema, alterTable');
          console.error('\n   Supported adapters: sqlite, postgres, duckdb\n');
          process.exitCode = 1;
          return;
        }

        console.log(
          `✓ Connected to ${formatDatabaseDisplayUrl(dbType, dbUrl)}\n`,
        );

        // Serialize concurrent runs against this database (#3634). Two
        // processes migrating at once would both compare the live schema,
        // plan the same batch, and the second would fail with "already
        // exists". Hold the lock from before the first schema read (the
        // system-timestamp step and tracker bootstrap below write framework
        // tables) until the run ends; a waiting run then compares a current
        // schema and has nothing to apply. A dry run only reads, so it never
        // waits behind a real one.
        if (!isDryRun) {
          const {
            acquireMigrationLock,
            DEFAULT_MIGRATION_LOCK_WAIT_TIMEOUT_MS,
            parsePostgresTimeoutMs,
          } = await import('@happyvertical/smrt-core/migrations');
          const lock = await acquireMigrationLock(db, {
            engineHint: dbType,
            timeoutMs: parsePostgresTimeoutMs(
              config.migrations?.postgres?.migrationLockTimeout,
              DEFAULT_MIGRATION_LOCK_WAIT_TIMEOUT_MS,
            ),
            onWait: () => {
              console.log(
                '⏳ Another db:migrate run holds the migration lock on this database; waiting for it to finish...\n',
              );
            },
          });
          migrationLock = lock;
          if (lock.held && lock.waitedMs > 0) {
            console.log(
              `✓ Migration lock acquired after ${Math.round(lock.waitedMs / 1000)}s; re-reading the schema\n`,
            );
          }
        }

        // Preview system conversions without writes. Tracker bootstrap rejects
        // legacy naive timestamps, so convert them after the run decision and
        // before initializing the tracker.
        const systemTimestampPreview = postgresTimestampMigration
          ? await planPostgresSystemTimestampMigrations(
              db,
              postgresTimestampMigration,
              dbType,
            )
          : [];

        // 7.5. Configure the tracker; initialization waits for the run decision.
        const {
          buildConcurrentIndexPlan,
          decideMigrationRun,
          describeMigrationRefusal,
          MigrationTracker,
          parsePostgresTimeoutMs,
          shortChecksum,
        } = await import('@happyvertical/smrt-core/migrations');

        // `migrations.postgres.*` is live configuration, not documentation:
        // the timeouts bound every PostgreSQL migration statement, and
        // `useConcurrently: false` vetoes concurrent-index mode even when
        // --postgres-safe is passed (issue #2362).
        const postgresMigrationConfig = config.migrations?.postgres;
        const lockTimeout = parsePostgresTimeoutMs(
          postgresMigrationConfig?.lockTimeout,
          DEFAULT_MIGRATION_LOCK_TIMEOUT_MS,
        );
        const statementTimeout = parsePostgresTimeoutMs(
          postgresMigrationConfig?.statementTimeout,
          DEFAULT_MIGRATION_STATEMENT_TIMEOUT_MS,
        );
        const concurrentIndexMode =
          Boolean(options['postgres-safe']) &&
          (postgresMigrationConfig?.useConcurrently ?? true);

        const tracker = new MigrationTracker({
          db,
          lockTimeout,
          statementTimeout,
          useConcurrentIndexes: concurrentIndexMode,
        });

        if (options.verbose) {
          const engine = tracker.getEngine();
          console.log(
            isDryRun
              ? `Migration tracker preview configured (engine: ${engine})`
              : `Migration tracker configured (engine: ${engine})`,
          );
          if (engine === 'postgres') {
            console.log(
              `PostgreSQL lock_timeout: ${lockTimeout}ms, statement_timeout: ${statementTimeout}ms`,
            );
            if (concurrentIndexMode) {
              console.log(
                'PostgreSQL concurrent-index mode enabled (CREATE INDEX CONCURRENTLY outside the atomic batch)',
              );
            } else if (options['postgres-safe']) {
              console.log(
                'PostgreSQL concurrent-index mode disabled by migrations.postgres.useConcurrently = false',
              );
            }
          }
          console.log();
        }

        // 8. Compare schemas using SchemaComparer
        // This uses the same comparison logic as core (including equivalent index detection)
        const migrations: MigrationAction[] = [];
        const manualInterventions: MigrationAction[] = [];
        const tableErrorCount = 0;
        const applySchemaMigrations = shouldApplySchemaMigrations({
          dryRun: isDryRun,
        });
        const repairData = Boolean(
          options['repair-data'] || options['upgrade-sti'],
        );

        if (options['upgrade-sti']) {
          console.warn(
            '⚠️  --upgrade-sti is deprecated and will be removed in a future release.',
          );
          console.warn('   Use --repair-data instead.\n');
        }

        console.log('🔍 Comparing schemas...\n');

        // Use SchemaComparer from core for consistent schema diff. The
        // same-name shape drift detection is always on (unblocks issue
        // #1165 automatically); orphan-index drops are gated behind
        // --drop-indexes for safety.
        const recomputeOption = options['confirm-recompute'];
        const confirmRecompute =
          typeof recomputeOption === 'string'
            ? [recomputeOption]
            : Array.isArray(recomputeOption)
              ? [...recomputeOption]
              : [];
        const retireOption = options['confirm-retire-table'];
        const confirmRetireTables =
          typeof retireOption === 'string'
            ? [retireOption]
            : Array.isArray(retireOption)
              ? [...retireOption]
              : [];
        const comparer = new SchemaComparer(db, {
          confirmRecompute,
          includeDroppedIndexes: Boolean(options['drop-indexes']),
          includeDroppedColumns: Boolean(options['drop-columns']),
          dropLegacyNaturalKey: Boolean(options['drop-legacy-natural-key']),
          relaxColumns: Boolean(options['relax-columns']),
          postgresTimestampMigration,
          emptyTextAsNull: Boolean(options['empty-text-as-null']),
          // Tables a package declares retired (#5005): dropped here, in this
          // whole-schema run, and nowhere else.
          retireDeclaredTables: true,
          // Each named table's definition mismatch, confirmed by the operator.
          ...(confirmRetireTables.length
            ? {
                confirmRetireTables: {
                  tables: confirmRetireTables,
                  by: 'flag' as const,
                },
              }
            : {}),
        });
        operation = 'reading the database schema';
        const diff = await comparer.compare(manifestSchemas);
        operation = 'planning the migration';
        const engine = tracker.getEngine();
        const tablePlan = planForeignKeyCreation(diff.added_tables, engine);
        const plannedTableDDL = new Map(
          tablePlan.schemas.map((schema) => [
            schema.tableName,
            generateDDLForEngine(schema, engine, { newTable: true }),
          ]),
        );
        const deferredForeignKeyMigrations = tablePlan.deferredStatements.map(
          (statement): MigrationAction => {
            const parsed = statement.match(
              /^ALTER TABLE\s+"((?:[^"]|"")+)"\s+ADD\s+CONSTRAINT\s+"((?:[^"]|"")+)"/i,
            );
            const unquote = (value: string | undefined, fallback: string) =>
              value ? value.replace(/""/g, '"') : fallback;
            const tableName = unquote(parsed?.[1], 'deferred_cycle');
            const constraintName = unquote(
              parsed?.[2],
              'deferred cycle constraint',
            );
            return {
              type: 'add_foreign_key',
              tableName,
              className: constraintName,
              sql: statement,
            };
          },
        );

        // Helper to get class name for a table (for reporting)
        const getClassForTable = (tableName: string): string => {
          for (const className of initOrder) {
            if (ObjectRegistry.getTableName(className) === tableName) {
              return className;
            }
          }
          return tableName;
        };

        // Preview new tables that don't exist yet. Actual schema changes are
        // applied below in one transaction with the generated migrations.
        if (diff.added_tables.length > 0 && isDryRun) {
          for (const schema of tablePlan.schemas) {
            const className = getClassForTable(schema.tableName);

            const fields = Object.keys(schema.columns).length;
            console.log(
              `  📦 ${schema.tableName} (${className}): Would create table (${fields} columns)`,
            );
            if (options.verbose) {
              console.log(
                `     ${plannedTableDDL.get(schema.tableName)?.createTable}`,
              );
            }
          }

          console.log();
        }

        // Convert SchemaDiff changes to CLI MigrationAction format.
        const partitionedChanges = partitionSchemaChanges(
          diff.changes as SchemaChangeLike[],
          getClassForTable,
          engine,
        );
        migrations.push(...partitionedChanges.migrations);
        manualInterventions.push(...partitionedChanges.manualInterventions);
        const advisories = partitionedChanges.advisories;

        // Explicit orphan disposition is planned without writing data. Its
        // UPDATE and FK add join the atomic batch only if no stop remains.
        const resolvedStops = new Set<(typeof diff.changes)[number]>();
        const pendingOrphanDispositions: {
          tableName: string;
          column: string;
          countSql: string;
          beforeCount: number;
          action: MigrationAction;
        }[] = [];
        if (options['null-orphans']) {
          const { nullable: orphanDispositions } =
            planOrphanDispositions(manualInterventions);

          if (orphanDispositions.length > 0) {
            console.log(
              `🧹 Orphan-FK disposition (--null-orphans): ${orphanDispositions.length} relationship(s)\n`,
            );

            for (const item of orphanDispositions) {
              const countSql = orphanCountSql(item.detectorSql);
              let beforeCount: number;
              try {
                beforeCount = await countOrphanRows(db, countSql);
              } catch (error) {
                console.log(
                  `   ✗ ${item.tableName}.${item.column}: orphan-count probe failed, withholding this disposition: ${redactDatabaseUrlsInText(migrateFailureText('the orphan-count probe', error, { closeAll: true }))}`,
                );
                continue;
              }

              if (!item.action.foreignKey) continue;

              if (isDryRun) {
                console.log(
                  `   ${item.tableName}.${item.column}: ${beforeCount} orphan reference(s)`,
                );
                console.log(`     ${item.repairSql};`);
                console.log(
                  `     → would null ${beforeCount} reference(s), then add the foreign key\n`,
                );
              }

              // Remember the exact original change for the core decision.
              const original = diff.changes.find(
                (change) =>
                  change.type === 'add_foreign_key' &&
                  change.orphanBlocked &&
                  change.table === item.tableName &&
                  change.foreignKey?.column === item.column,
              );
              if (original) resolvedStops.add(original);
              const index = manualInterventions.indexOf(item.action);
              if (index >= 0) manualInterventions.splice(index, 1);
              const combinedAction: MigrationAction = {
                type: 'add_foreign_key',
                tableName: item.action.tableName,
                className: item.action.className,
                foreignKey: item.action.foreignKey,
                sqlStatements: [
                  item.repairSql,
                  ...renderForeignKeyAddStatements(
                    item.action.tableName,
                    item.action.foreignKey,
                  ),
                ],
              };
              migrations.push(combinedAction);
              pendingOrphanDispositions.push({
                tableName: item.tableName,
                column: item.column,
                countSql,
                beforeCount,
                action: combinedAction,
              });
            }
            console.log();
          }
        }

        // 9b. Report-only advisories (#2369): orphan columns / stale unique
        // constraints / relaxations not opted into. Printed every run so a
        // NOT NULL orphan that breaks inserts is never silent; they do not
        // fail the command by themselves.
        printSchemaAdvisories(advisories, {
          orphanTables: diff.orphan_tables ?? [],
          verbose: Boolean(options.verbose),
        });

        const recordInput = collectMigrateRecordInput();
        const lastMigrate = await readLastMigrateRecord(db, {
          engineHint: dbType,
        });
        if (lastMigrate.state !== 'recorded') {
          // No record: date the system tables. Nothing in this run has
          // prepared them yet, so the stamps are the database's own. An old
          // stamp is a warning, not a stop: it cannot say which release last
          // migrated the application tables.
          const ageWarning = checkUnrecordedDatabaseAge(
            await readRecordedSystemSchema(db, { engineHint: dbType }),
          );
          if (ageWarning) console.warn(`\n⚠️  ${ageWarning}\n`);
        }
        const removedOption = options['confirm-removed-package'];
        const confirmedRemoved =
          typeof removedOption === 'string'
            ? [removedOption]
            : Array.isArray(removedOption)
              ? removedOption
              : [];
        const runDecision = decideMigrationRun({
          changes: diff.changes,
          addedTables: diff.added_tables,
          engine,
          resolvedStops,
          recordedRelease:
            lastMigrate.state === 'recorded'
              ? lastMigrate.record.release
              : null,
          packagesSeen: packagesSeenInput(
            recordInput,
            lastMigrate,
            confirmedRemoved,
          ),
        });
        const recomputes = collectConfirmedRecomputes(diff.changes);
        for (const notice of runDecision.notices) console.log(notice);
        for (const notice of unusedRetireConfirmations(
          confirmRetireTables,
          diff.changes,
          '--confirm-retire-table',
        ))
          console.log(notice);
        for (const id of confirmRecompute) {
          if (!recomputes.some((item) => `${item.table}.${item.column}` === id))
            console.log(
              `Ignoring --confirm-recompute ${id}: no ordinary column of that name is being made calculated.`,
            );
        }
        for (const item of recomputes)
          console.log(
            `Recompute (--confirm-recompute): ${item.table}.${item.column} becomes calculated; ${item.rows === null ? 'its stored values could not be compared and are' : `${item.rows} stored value(s) differ and are`} replaced by the expression.`,
          );
        if (!runDecision.proceed) {
          // The same wording the local runtime shows when it migrates itself.
          const refusal = describeMigrationRefusal(runDecision, {
            repairSql: true,
          });
          console.log(refusal.headline);
          for (const line of refusal.stopLines) console.log(line);
          console.log(refusal.heldBackHeading);
          for (const line of refusal.heldBackLines) console.log(line);
          for (const pending of pendingOrphanDispositions)
            console.log(
              `   Null orphan references ${pending.tableName}.${pending.column}`,
            );
          for (const step of systemTimestampPreview)
            console.log(`   Convert system timestamps: ${step.tableName}`);
          if (repairData)
            console.log(
              '   --repair-data was skipped because the migration was refused.',
            );
          if (isDryRun)
            console.log(
              'Dry-run: this migration would be refused (no changes made).',
            );
          process.exitCode = 1;
          return;
        }

        // No migration writes, including system bootstrap, precede the gate.
        if (postgresTimestampMigration && !isDryRun) {
          operation = 'the system timestamp conversion';
          await migratePostgresSystemTimestamps(
            db,
            postgresTimestampMigration,
            dbType,
          );
        }

        operation = 'initializing the migration tracker';
        if (!isDryRun) await tracker.initialize();
        operation = 'the schema migration';

        // #2608: the pre-R11 `text` -> `uuid` convergence has to run before
        // every `CREATE TABLE` in this batch — `planForeignKeyCreation()` only
        // defers the constraints inside a mutual cycle, so an acyclic new child
        // table keeps its foreign key inline and PostgreSQL would reject it
        // (SQLSTATE 42804) against a parent that has not converged yet — and
        // before the deferred constraints for the cyclic ones. These
        // conversions only rewrite columns that already exist, so leading the
        // batch is always safe. `migrateSmrtSchemas()` partitions on the same
        // marker; this command builds its own tracker batch and must match.
        // A foreign-key replacement that turns on a row-changing action
        // (CASCADE / SET NULL / SET DEFAULT) applies because the manifest
        // declares it, but never silently: parent deletes from raw SQL, admin
        // tooling or a tenant purge now delete or rewrite children.
        const destructiveForeignKeys = migrations.filter(
          (migration) =>
            migration.type === 'add_foreign_key' &&
            migration.advisory?.severity === 'warning' &&
            Boolean(migration.sql || migration.sqlStatements?.length),
        );
        if (destructiveForeignKeys.length > 0) {
          console.log(
            `\n⚠️  ${destructiveForeignKeys.length} foreign-key change(s) make deletes DESTRUCTIVE:`,
          );
          for (const migration of destructiveForeignKeys) {
            console.log(`   ${migration.advisory?.message}`);
          }
          console.log();
        }

        // A retired table is dropped with its rows, so it is never silent.
        const retirements = migrations.filter(
          (migration) => migration.type === 'retire_table',
        );
        if (retirements.length > 0) {
          console.log(
            `\n🗑️  ${retirements.length} table(s) declared retired by their package will be DROPPED:`,
          );
          for (const migration of retirements) {
            console.log(`   ${migration.tableName}: ${migration.note ?? ''}`);
          }
          console.log();
        }

        const preForeignKeyMigrations = migrations.filter(
          (migration) => migration.phase === 'pre_foreign_key',
        );
        const remainingMigrations = migrations.filter(
          (migration) => migration.phase !== 'pre_foreign_key',
        );

        assertForceMigrationTargetsExist(forceSelection.forceMigrations, [
          ...diff.added_tables.map(
            (schema) => `create_table_${schema.tableName}`,
          ),
          ...migrations.flatMap((migration) => {
            const migrationName = getSyntheticMigrationNameForAction(migration);
            return migrationName ? [migrationName] : [];
          }),
          ...deferredForeignKeyMigrations.flatMap((migration) => {
            const migrationName = getSyntheticMigrationNameForAction(migration);
            return migrationName ? [migrationName] : [];
          }),
        ]);

        console.log();

        // 10. Handle no migrations needed
        const tablesCreated = diff.added_tables.length > 0;
        const schemaUpToDate =
          migrations.length === 0 &&
          manualInterventions.length === 0 &&
          !tablesCreated &&
          systemTimestampPreview.length === 0;

        // Report-only findings (#2369) were printed above; keep the summary
        // line honest when some of them are warnings.
        const upToDateMessage = advisories.some(
          (a) => a.advisory.severity === 'warning',
        )
          ? '✅ No migrations needed - see the live schema findings above\n'
          : '✅ Database schema is up to date - no migrations needed\n';

        // 11. Preview or execute migrations
        // Note: SQL statements come from SchemaComparer via change.sql
        if (isDryRun) {
          if (schemaUpToDate && !repairData) {
            console.log(upToDateMessage);
            return;
          }

          if (schemaUpToDate) {
            console.log(
              '✅ Database schema is up to date - no schema migrations needed\n',
            );
          } else {
            console.log('📋 Migration Preview (not executed):\n');

            if (systemTimestampPreview.length > 0) {
              console.log(
                `  🕰️  SMRT system timestamp columns to convert: ${systemTimestampPreview.length}`,
              );
              for (const migration of systemTimestampPreview) {
                console.log(
                  migration.kind === 'column'
                    ? `     ${migration.tableName}.${migration.columnName}`
                    : '     _smrt_changes append function signature',
                );
              }
              console.log();
            }

            const columnMigrations = migrations.filter(
              (m) => m.type === 'add_column',
            );
            const indexMigrations = migrations.filter(
              (m) => m.type === 'add_index',
            );
            const foreignKeyMigrations = migrations.filter(
              (m) => m.type === 'add_foreign_key',
            );
            const foreignKeyDrops = migrations.filter(
              (m) => m.type === 'drop_foreign_key',
            );
            const indexDrops = migrations.filter(
              (m) => m.type === 'drop_index',
            );

            const columnAlterations = migrations.filter(
              (m) => m.type === 'alter_column',
            );
            const columnDrops = migrations.filter(
              (m) => m.type === 'drop_column',
            );

            const tableRetirements = migrations.filter(
              (m) => m.type === 'retire_table',
            );
            if (tableRetirements.length > 0) {
              console.log(
                `  🗑️  Tables to retire (DESTRUCTIVE, declared by their package): ${tableRetirements.length}`,
              );
              for (const m of tableRetirements) {
                console.log(`     ${m.tableName}: ${m.note ?? ''}`);
              }
              console.log();
            }

            if (columnMigrations.length > 0) {
              console.log(`  📊 Columns to add: ${columnMigrations.length}`);
              for (const m of columnMigrations) {
                console.log(
                  `     ${m.tableName}.${m.column?.name} (${m.column?.type})`,
                );
              }
              console.log();
            }

            if (columnAlterations.length > 0) {
              console.log(`  🔧 Columns to alter: ${columnAlterations.length}`);
              for (const m of columnAlterations) {
                console.log(
                  `     ${m.tableName}.${m.columnName ?? m.column?.name} (${m.alteration ?? 'alter'}: ${m.mismatch?.actual ?? '?'} → ${m.mismatch?.expected ?? '?'})`,
                );
              }
              console.log();
            }

            if (columnDrops.length > 0) {
              console.log(
                `  🗑️  Columns to drop (DESTRUCTIVE, --drop-columns): ${columnDrops.length}`,
              );
              for (const m of columnDrops) {
                console.log(`     ${m.tableName}.${m.columnName}`);
              }
              console.log();
            }

            if (indexDrops.length > 0) {
              // Drops are listed before adds because that's the execution
              // order (a shape-drift recreate emits drop+add for the same
              // name; the drop must precede the add).
              console.log(`  🗑️  Indexes to drop: ${indexDrops.length}`);
              for (const m of indexDrops) {
                console.log(`     ${m.indexName} on ${m.tableName}`);
              }
              console.log();
            }

            if (indexMigrations.length > 0) {
              console.log(`  🗂️  Indexes to add: ${indexMigrations.length}`);
              for (const m of indexMigrations) {
                console.log(`     ${m.index?.name} on ${m.tableName}`);
              }
              console.log();
            }

            if (foreignKeyMigrations.length > 0) {
              console.log(
                `  🔗 Foreign-key constraints to add: ${foreignKeyMigrations.length}`,
              );
              for (const m of foreignKeyMigrations) {
                console.log(`     ${m.tableName}`);
              }
              console.log();
            }

            if (foreignKeyDrops.length > 0) {
              console.log(
                `  🔗 Foreign-key constraints to drop: ${foreignKeyDrops.length}`,
              );
              for (const m of foreignKeyDrops) {
                console.log(`     ${m.tableName}`);
              }
              console.log();
            }

            console.log('  SQL Statements:\n');
            // #2608: the pre-R11 uuid convergence has to precede every
            // CREATE TABLE (an acyclic new child keeps its foreign key inline)
            // and every foreign-key statement, so the preview has to show the
            // same order db:migrate applies.
            for (const m of preForeignKeyMigrations) {
              const sqlStatements = m.sqlStatements ?? (m.sql ? [m.sql] : []);
              for (const sql of sqlStatements) {
                console.log(`    ${sql};`);
              }
            }
            for (const schema of tablePlan.schemas) {
              const ddl = plannedTableDDL.get(schema.tableName);
              if (!ddl) continue;
              for (const sql of [
                ddl.createTable,
                ...ddl.indexes,
                ...ddl.triggers,
              ]) {
                console.log(`    ${sql}`);
              }
            }
            for (const migration of systemTimestampPreview) {
              const terminator = migration.sql.trimEnd().endsWith(';')
                ? ''
                : ';';
              console.log(`    ${migration.sql}${terminator}`);
            }
            for (const m of remainingMigrations) {
              const sqlStatements = m.sqlStatements ?? (m.sql ? [m.sql] : []);
              for (const sql of sqlStatements) {
                console.log(`    ${sql};`);
              }
            }
            for (const sql of tablePlan.deferredStatements) {
              console.log(`    ${sql}`);
            }
            console.log();
          }

          if (!repairData) {
            console.log('✅ Dry-run complete (no changes made)');
            console.log('   Run without --dry-run to apply migrations\n');
            return;
          }
          // Data repair also supports dry-run mode, so continue into that
          // section after previewing schema changes.
        }

        // 13. Execute migrations with tracking
        let successCount = 0;
        let skippedCount = 0;
        let errorCount = 0;
        let stiErrorCount = 0;
        // Hoisted out of the `applySchemaMigrations` block below (review,
        // #2748) so the post-apply --null-orphans report can tell, per
        // disposition, whether that exact migration committed — a batch-
        // wide "did the non-index phase commit" signal (an earlier version
        // of this fix used `deferredIndexMigrations > 0`) cannot
        // distinguish a phase-2-only concurrent-index failure from a
        // phase-1 rollback of the non-index transaction itself, and
        // treating every partial-batch failure as "committed" produced a
        // false ✓ for a disposition that never applied (recall finding,
        // #2748). `tracker.applyAll()`'s own per-migration `success` is the
        // ground truth regardless of what else in the batch failed.
        let migrationResults: MigrationResult[] = [];

        const schemaChangeCount =
          diff.added_tables.length +
          migrations.length +
          deferredForeignKeyMigrations.length;

        if (applySchemaMigrations && schemaChangeCount > 0) {
          // The lock's connection can die between comparison and apply
          // (failover, an idle-connection reaper); PostgreSQL then frees it
          // and another run may already be applying. Stop instead (#3634).
          await migrationLock?.assertHeld();
          const migrationDefs: MigrationDefinition[] = [];
          const migrationLogs = new Map<string, SchemaMigrationLogInfo>();

          const pushMigrationDef = (migration: MigrationAction): void => {
            const migrationName = getSyntheticMigrationNameForAction(migration);
            if (!migrationName) {
              return;
            }

            let migrationSql: string;
            let actionDesc: string;

            if (migration.type === 'add_column' && migration.column) {
              migrationSql = migration.sql || '';
              actionDesc = `Added column ${migration.tableName}.${migration.column.name}`;
            } else if (
              migration.type === 'alter_column' &&
              (migration.columnName || migration.column)
            ) {
              migrationSql = migration.sql || '';
              actionDesc = `Altered column ${migration.tableName}.${migration.columnName ?? migration.column?.name} (${migration.alteration ?? 'alter'})`;
            } else if (
              migration.type === 'drop_column' &&
              migration.columnName
            ) {
              migrationSql = migration.sql || '';
              actionDesc = `Dropped column ${migration.tableName}.${migration.columnName}`;
            } else if (migration.type === 'type_upgrade' && migration.column) {
              migrationSql = migration.sql || '';
              actionDesc = `Upgraded column ${migration.tableName}.${migration.column.name} from ${migration.mismatch?.actual} to ${migration.mismatch?.expected}${migration.note ? ` (${migration.note})` : ''}`;
            } else if (migration.type === 'add_index' && migration.index) {
              migrationSql = migration.sql || '';
              actionDesc = migration.renamedFrom
                ? `Renamed index ${migration.renamedFrom} -> ${migration.index.name} on ${migration.tableName}`
                : `Created index ${migration.index.name} on ${migration.tableName}`;
            } else if (migration.type === 'drop_index' && migration.indexName) {
              migrationSql = migration.sql || '';
              actionDesc = `Dropped index ${migration.indexName} on ${migration.tableName}`;
            } else if (migration.type === 'add_foreign_key') {
              migrationSql = migration.sql || '';
              actionDesc = migration.note
                ? `Replaced foreign-key constraint on ${migration.tableName} (${migration.note})`
                : `Added foreign-key constraint on ${migration.tableName}`;
            } else if (migration.type === 'drop_foreign_key') {
              migrationSql = migration.sql || '';
              actionDesc = `Dropped foreign-key constraint on ${migration.tableName}`;
            } else if (migration.type === 'retire_table') {
              migrationSql = migration.sql || '';
              actionDesc = `Retired table ${migration.tableName}${migration.note ? ` (${migration.note})` : ''}`;
            } else {
              return;
            }

            const migrationSqlStatements =
              migration.sqlStatements ?? (migrationSql ? [migrationSql] : []);

            migrationDefs.push({
              id: migrationName,
              description:
                migration.type === 'add_column'
                  ? `Add column ${migration.column?.name} to ${migration.tableName}`
                  : migration.type === 'alter_column'
                    ? `Alter column ${migration.columnName ?? migration.column?.name} on ${migration.tableName} (${migration.alteration ?? 'alter'}: ${migration.mismatch?.actual ?? '?'} → ${migration.mismatch?.expected ?? '?'})`
                    : migration.type === 'drop_column'
                      ? `Drop column ${migration.columnName} from ${migration.tableName}`
                      : migration.type === 'type_upgrade'
                        ? `Upgrade column ${migration.column?.name} on ${migration.tableName} from ${migration.mismatch?.actual} to ${migration.mismatch?.expected}`
                        : migration.type === 'drop_index'
                          ? `Drop index ${migration.indexName} on ${migration.tableName}`
                          : migration.type === 'retire_table'
                            ? `Retire table ${migration.tableName}`
                            : migration.type === 'add_foreign_key'
                              ? `Add foreign-key constraint on ${migration.tableName}`
                              : migration.type === 'drop_foreign_key'
                                ? `Drop foreign-key constraint on ${migration.tableName}`
                                : `Add index ${migration.index?.name} on ${migration.tableName}`,
              version: '1.0.0',
              // Auto-migrations don't carry a DOWN script. Atomic execution
              // rolls back the surrounding transaction instead of relying on
              // per-migration DOWN SQL.
              up: migrationSqlStatements,
              down: [],
            });
            migrationLogs.set(migrationName, {
              successMessage: actionDesc,
              skippedMessage: `${migrationName} already applied`,
            });
          };

          // #2608: conversions lead the batch — see `preForeignKeyMigrations`.
          for (const migration of preForeignKeyMigrations) {
            pushMigrationDef(migration);
          }

          for (const schema of tablePlan.schemas) {
            const ddl = plannedTableDDL.get(schema.tableName);
            if (!ddl) {
              throw new Error(
                `Cannot create table ${schema.tableName}: planned DDL is unavailable.`,
              );
            }
            const createTableSql = ddl.createTable || schema.ddl;
            if (!createTableSql?.trim()) {
              throw new Error(
                `Cannot create table ${schema.tableName}: schema definition has no generated DDL.`,
              );
            }

            const migrationName = `create_table_${schema.tableName}`;
            const fields = Object.keys(schema.columns).length;

            migrationDefs.push({
              id: migrationName,
              description: `Create table ${schema.tableName}`,
              version: '1.0.0',
              up: [createTableSql, ...ddl.indexes, ...ddl.triggers],
              down: [`DROP TABLE IF EXISTS "${schema.tableName}"`],
            });
            migrationLogs.set(migrationName, {
              successMessage: `Created table ${schema.tableName} (${fields} columns)`,
            });
          }
          for (const migration of deferredForeignKeyMigrations) {
            const migrationName = getSyntheticMigrationNameForAction(migration);
            if (!migrationName) continue;
            migrationDefs.push({
              id: migrationName,
              description: `Add deferred foreign-key constraint ${migration.className} on ${migration.tableName}`,
              version: '1.0.0',
              up: migration.sql ? [migration.sql] : [],
              down: [],
            });
            migrationLogs.set(migrationName, {
              successMessage: `Added deferred foreign-key constraint ${migration.className} on ${migration.tableName}`,
            });
          }

          for (const migration of remainingMigrations) {
            pushMigrationDef(migration);
          }

          // Ask core for the exact split it will perform, rather than
          // re-deriving it here: this counts the index DDL a `create_table_*`
          // migration carries as well as standalone add_index/drop_index.
          const deferredIndexMigrations =
            concurrentIndexMode && engine === 'postgres'
              ? buildConcurrentIndexPlan(migrationDefs, true).size
              : 0;
          const batchHasIndexDDL = migrations.some(
            (migration) =>
              migration.type === 'add_index' || migration.type === 'drop_index',
          );

          console.log(
            deferredIndexMigrations > 0
              ? `🔨 Applying ${schemaChangeCount} schema change(s) (non-index DDL atomically, ${deferredIndexMigrations} index migration(s) CONCURRENTLY)...\n`
              : `🔨 Applying ${schemaChangeCount} schema change(s) atomically...\n`,
          );

          if (deferredIndexMigrations > 0) {
            console.warn(
              '⚠️  PostgreSQL concurrent-index mode: index DDL runs CONCURRENTLY after the non-index batch commits.',
            );
            console.warn(
              '   This batch is therefore NOT atomic — committed column/table changes survive a later index failure, and unfinished index migrations are recorded failed so the next db:migrate retries them.\n',
            );
          } else if (
            engine === 'postgres' &&
            batchHasIndexDDL &&
            options['postgres-safe'] &&
            !concurrentIndexMode
          ) {
            console.warn(
              '⚠️  --postgres-safe requested, but migrations.postgres.useConcurrently is false.',
            );
            console.warn(
              '   Index DDL in this batch will run inside the atomic transaction (bounded by lock_timeout/statement_timeout).\n',
            );
          }

          try {
            const results = await tracker.applyAll(migrationDefs, {
              atomic: true,
              postgresSafe: concurrentIndexMode,
              force: forceSelection.force,
              forceMigrations: forceSelection.forceMigrations,
              // The diff was computed from the live schema moments earlier, so
              // missing columns/indexes must be repaired even if a previous
              // synthetic migration record says "completed".
              reconcile: true,
              onProgress: (result) => {
                if (!result.success) {
                  return;
                }

                const logInfo = migrationLogs.get(result.name);
                const checksum = shortChecksum(result.checksum);
                if (!migrationResultRan(result)) {
                  if (options.verbose) {
                    console.log(
                      `  ⊙ ${logInfo?.skippedMessage ?? result.name} (${checksum})`,
                    );
                  }
                  return;
                }

                console.log(
                  `  ✓ ${logInfo?.successMessage ?? result.name} (${checksum})`,
                );
              },
            });
            // Captured before the failure check below can throw: a
            // concurrent-index (or any other) failure elsewhere in the
            // batch still leaves this array populated with per-migration
            // `success`/`rolled_back` truth for whatever did or didn't
            // apply (review, #2748).
            migrationResults = results;

            const failed = migrationResultFailure(results);
            if (failed) {
              throw migrationResultError(failed);
            }

            successCount += results.filter(
              (result) => result.success && migrationResultRan(result),
            ).length;
            skippedCount += results.filter(
              (result) => result.success && !migrationResultRan(result),
            ).length;
          } catch (error) {
            errorCount++;
            // A database failure prints a fixed phrase and its SQLSTATE
            // only; its message, driver context and stack are withheld,
            // also with --verbose.
            const errorMsg = redactDatabaseUrlsInText(
              migrateFailureText('the atomic schema migration', error),
            );
            console.error(`  ✗ atomic schema migration failed: ${errorMsg}`);
            if (
              options.verbose &&
              error instanceof Error &&
              error.stack &&
              mayPrintErrorText(error)
            ) {
              console.error(`\n${redactDatabaseUrlsInText(error.stack)}\n`);
            }
            console.error(
              deferredIndexMigrations > 0
                ? '     Non-index changes in this batch were committed; concurrent index builds that did not finish are recorded failed and will be retried on the next db:migrate.'
                : '     Rolled back all schema changes from this migration batch, including any successful steps shown above.',
            );
          }
        }

        // #2748: report each --null-orphans disposition's actual before/
        // after count only for a disposition whose own combined
        // null+add-FK migration actually committed. Gating on a
        // batch-wide `errorCount === 0` alone silently suppressed the
        // resolution report for a mutation that did commit in PostgreSQL
        // concurrent-index mode, where the non-index batch (including this
        // disposition) commits in its own transaction before a deferred
        // `CREATE INDEX CONCURRENTLY` runs separately and can fail on its
        // own (review finding, #2748). A batch-wide "did the non-index
        // phase commit" proxy is not enough either: it can't tell that
        // apart from the non-index transaction itself rolling back
        // (recall finding, #2748) — both raise `errorCount`, but only one
        // means this disposition's own migration applied. Check each
        // disposition's own migration result directly instead of
        // inferring commit status for the whole batch.
        const succeededMigrationNames = new Set(
          migrationResults
            .filter((result) => result.success)
            .map((result) => result.name),
        );
        const resolvedDispositions = pendingOrphanDispositions.filter(
          (pending) => {
            const migrationName = getSyntheticMigrationNameForAction(
              pending.action,
            );
            return migrationName
              ? succeededMigrationNames.has(migrationName)
              : false;
          },
        );
        if (resolvedDispositions.length > 0) {
          if (errorCount > 0) {
            console.log(
              '   (some changes in this batch failed; only fully-applied --null-orphans dispositions are listed below)',
            );
          }
          for (const pending of resolvedDispositions) {
            try {
              const afterCount = await countOrphanRows(db, pending.countSql);
              console.log(
                `   ✓ ${pending.tableName}.${pending.column}: nulled ${Math.max(pending.beforeCount - afterCount, 0)} orphan reference(s) (${afterCount} remaining)`,
              );
            } catch (error) {
              console.log(
                `   ✓ ${pending.tableName}.${pending.column}: orphan references nulled and foreign key added (post-apply count unavailable: ${redactDatabaseUrlsInText(migrateFailureText('the orphan-count probe', error, { closeAll: true }))})`,
              );
            }
          }
          console.log();
        }

        if (schemaUpToDate && !repairData) {
          console.log(upToDateMessage);
        }

        // 13.5 Handle safe data repair requested via --repair-data
        if (repairData) {
          operation = 'the STI discriminator repair';
          console.log(
            '\n🔄 Repairing STI discriminators to qualified names...\n',
          );

          // Get unique table names from initialization order
          const allTableNames = new Set<string>();
          for (const className of initOrder) {
            const tableName = ObjectRegistry.getTableName(className);
            if (tableName) {
              allTableNames.add(tableName);
            }
          }

          // Find all STI tables (tables with _meta_type column)
          const stiTables: string[] = [];
          for (const tableName of allTableNames) {
            const schema = await db.getTableSchema(tableName);
            if (schema?.columns._meta_type) {
              stiTables.push(tableName);
            }
          }

          if (stiTables.length === 0) {
            console.log(
              '  No STI tables found - skipping discriminator repair\n',
            );
          } else {
            if (options.verbose) {
              console.log(
                `  Found ${stiTables.length} STI table(s): ${stiTables.join(', ')}\n`,
              );
            }

            let stiSuccessCount = 0;
            let stiSkippedCount = 0;
            stiErrorCount = 0;

            for (const tableName of stiTables) {
              // Get distinct _meta_type values that are NOT qualified
              const result = await db.query(
                `SELECT DISTINCT _meta_type FROM ${quoteIdentifier(tableName)} WHERE _meta_type IS NOT NULL`,
              );

              for (const row of result.rows) {
                const metaType = row._meta_type as string;

                const resolution = resolveStiDiscriminatorUpgrade(metaType);

                if (resolution.action === 'skip') {
                  if (resolution.reason === 'ambiguous' && !options.verbose) {
                    console.warn(
                      `  ⚠ ${tableName}._meta_type="${metaType}" matches multiple registered classes; leaving it unchanged.`,
                    );
                  }

                  if (options.verbose) {
                    const detail =
                      resolution.reason === 'already-current'
                        ? 'already current'
                        : resolution.reason === 'ambiguous'
                          ? 'ambiguous class name'
                          : resolution.reason === 'unregistered'
                            ? isQualifiedName(metaType)
                              ? 'qualified type not registered'
                              : 'class not found in registry'
                            : 'class has no qualified name';
                    console.log(
                      `  ⊙ ${tableName}._meta_type="${metaType}" (${detail})`,
                    );
                  }
                  stiSkippedCount++;
                  continue;
                }

                try {
                  const repair = await repairStiDiscriminatorRows({
                    db,
                    tableName,
                    className: resolution.className,
                    legacyMetaType: metaType,
                    qualifiedMetaType: resolution.currentQualifiedName,
                    dryRun: isDryRun,
                  });

                  if (repair.conflicts.length > 0) {
                    console.error(
                      `  ✗ ${tableName}: "${metaType}" → "${repair.qualifiedMetaType}" blocked by ${repair.conflicts.length} duplicate row(s)`,
                    );
                    for (const conflict of repair.conflicts) {
                      console.error(
                        `     ${formatStiConflictIdentity(conflict)}`,
                      );
                    }
                    stiErrorCount += repair.conflicts.length;
                  }

                  if (isDryRun) {
                    if (repair.wouldUpdateRows > 0) {
                      console.log(
                        `  [DRY RUN] ${tableName}: "${metaType}" → "${repair.qualifiedMetaType}" (${repair.wouldUpdateRows} row(s) would be updated by id)`,
                      );
                      stiSuccessCount += repair.wouldUpdateRows;
                    } else if (repair.conflicts.length === 0) {
                      stiSkippedCount++;
                    }
                    continue;
                  }

                  if (repair.updatedRows > 0) {
                    console.log(
                      `  ✓ ${tableName}: "${metaType}" → "${repair.qualifiedMetaType}" (${repair.updatedRows} row(s))`,
                    );
                    stiSuccessCount += repair.updatedRows;
                  } else if (repair.conflicts.length === 0) {
                    stiSkippedCount++;
                  }
                } catch (error: unknown) {
                  const qualifiedName = resolution.currentQualifiedName;
                  // A failed UPDATE's diagnostic can carry row values.
                  const errorMsg = redactDatabaseUrlsInText(
                    migrateFailureText('the discriminator update', error, {
                      closeAll: true,
                    }),
                  );
                  console.error(
                    `  ✗ ${tableName}: "${metaType}" → "${qualifiedName}" failed: ${errorMsg}`,
                  );
                  stiErrorCount++;
                }
              }
            }

            console.log();
            if (stiErrorCount > 0) {
              console.log(
                `⚠️  STI repair completed with errors: ${stiSuccessCount} row(s) repaired, ${stiErrorCount} conflict/error(s)`,
              );
              if (stiSkippedCount > 0) {
                console.log(
                  `   (${stiSkippedCount} already qualified or skipped)`,
                );
              }
            } else if (stiSuccessCount === 0) {
              console.log(
                `✅ All STI discriminators already qualified (${stiSkippedCount} checked)\n`,
              );
            } else {
              console.log(
                `✅ Successfully repaired ${stiSuccessCount} STI discriminator row(s)`,
              );
              if (stiSkippedCount > 0) {
                console.log(
                  `   (${stiSkippedCount} already qualified or skipped)`,
                );
              }
            }
          }
        }

        // 14. Report summary (only for schema migrations, not data repairs)
        // Data repairs have their own summary printed above.
        if (
          applySchemaMigrations &&
          (schemaChangeCount > 0 || errorCount > 0 || skippedCount > 0)
        ) {
          console.log();
          if (errorCount > 0) {
            console.log(
              `⚠️  Migration completed with errors: ${successCount} succeeded, ${errorCount} failed`,
            );
            process.exitCode = 1;
            if (skippedCount > 0) {
              console.log(`   (${skippedCount} already applied, skipped)`);
            }
            console.log();
          } else if (successCount === 0 && skippedCount > 0) {
            console.log(
              `✅ All ${skippedCount} migration(s) already applied\n`,
            );
          } else if (successCount > 0) {
            console.log(`✅ Successfully applied ${successCount} migration(s)`);
            if (skippedCount > 0) {
              console.log(`   (${skippedCount} already applied, skipped)`);
            }
            console.log();
          } else {
            // Edge case: migrations exist but none matched expected types
            console.log(
              'ℹ️  No schema migrations were applied (none matched expected types)\n',
            );
          }
        }

        if (
          shouldFailDbMigrate({
            manualInterventionCount: runDecision.stops.length,
            tableErrorCount,
            migrationErrorCount: errorCount,
            stiErrorCount,
            dryRun: isDryRun,
          })
        ) {
          process.exitCode = 1;
        }

        if (!isDryRun && errorCount === 0 && stiErrorCount === 0) {
          // Fail the run if the lock was lost during apply, so the caller
          // retries against a converged schema instead of reporting success
          // for a run that was not serialized (#3634).
          await migrationLock?.assertHeld();
          // `_smrt_jobs` / `_smrt_job_events` are dual-owned: created here from
          // the manifest, then reshaped by the framework compatibility pass.
          // On a fresh install the framework's bootstrap ran before these
          // tables existed, so run the deferred pass now rather than leaving it
          // to the next process start (issue #2376).
          await settleDeferredCompatibilityAfterMigrate(db, dbType, {
            verbose: Boolean(options.verbose),
          });

          assertSchemaContract(
            await evaluateSchemaContract({
              discovered,
              schemaContract: config.schemaContract,
              db,
            }),
          );
          if (
            manualInterventions.length === 0 &&
            tableErrorCount === 0 &&
            errorCount === 0 &&
            stiErrorCount === 0 &&
            (applySchemaMigrations || schemaUpToDate)
          ) {
            operation = 'recording the migrate run';
            await recordSuccessfulMigrate(db, {
              engineHint: dbType,
              input: recordInput,
              recomputes,
              // Every drop over a confirmed definition mismatch (#5005).
              confirmedRetirements: applySchemaMigrations
                ? confirmedRetirementsOf(diff.changes)
                : [],
            });
          }
        }

        console.log('💡 Next steps:');
        console.log('  - Run: smrt db:status (view migration status)');
        console.log('  - Run: smrt db:history (view migration history)');
        console.log('  - Run: smrt db:validate (verify database integrity)');
        console.log();
      } catch (error) {
        console.error(
          formatSchemaCommandFailureHeader(error, '\n❌ Migration failed:'),
        );
        // A database failure prints a fixed phrase naming the operation and
        // its SQLSTATE only: never its message, driver context (the original
        // error, the SQL) or stack, also with --verbose. Errors the framework
        // closed, and errors that did not come from the database, print
        // their own text.
        console.error(
          `   ${redactDatabaseUrlsInText(migrateFailureText(operation, error))}`,
        );
        if (
          options.verbose &&
          error instanceof Error &&
          error.stack &&
          mayPrintErrorText(error)
        ) {
          console.error('\nStack trace:');
          console.error(redactDatabaseUrlsInText(error.stack));
        }
        process.exitCode = 1;
        return;
      } finally {
        try {
          await migrationLock?.release();
        } finally {
          await closeDatabaseConnection(db);
        }
      }
    },
  },

  doctor: {
    name: 'doctor',
    description: 'Diagnose and report on SMRT project health',
    aliases: ['check', 'diagnose'],
    args: [],
    options: {
      fix: {
        type: 'boolean',
        description: 'Attempt to fix issues automatically',
        default: false,
        short: 'f',
      },
      db: {
        type: 'boolean',
        description:
          'Compare the live database to the expected schema shape (incl. _smrt_* system tables)',
        default: false,
      },
      ai: {
        type: 'boolean',
        description:
          'Check every inference tier and alias binding offline (provider, key variable, model, alias, cycles)',
        default: false,
      },
      packages: {
        type: 'boolean',
        description:
          'Verify declarative package mounts, consumer.packages, smrt-package.json descriptors, and .smrt/manifest.json parity (ADR 0003)',
        default: false,
      },
      check: {
        type: 'boolean',
        description:
          'Run portable static source guardrails (DDL ban, direct model construction, requiredFor, integer money, module $app/$env leaks)',
        default: false,
      },
      json: {
        type: 'boolean',
        description:
          'Output machine-readable JSON when combined with --packages or --check',
        default: false,
      },
      probe: {
        type: 'boolean',
        description:
          "With --ai, call each candidate's list endpoint with a short timeout",
        default: false,
      },
      'update-permission-baseline': {
        type: 'boolean',
        description:
          'Record the permission shortcuts found today in smrt-permission-baseline.json, or drop the fixed ones; an existing baseline never grows',
        default: false,
      },
      verbose: {
        type: 'boolean',
        description: 'Show recommendations and informational findings',
        default: false,
        short: 'v',
      },
      'generation-snapshot': {
        type: 'string',
        description: 'Verify a transported SMRT generation snapshot',
      },
      'generation-snapshot-sha256': {
        type: 'string',
        description: 'Expected sha256:<hex> digest for the generation snapshot',
      },
      'generation-snapshot-provenance': {
        type: 'string',
        description: 'Expected source provenance for the generation snapshot',
      },
      'generation-snapshot-source-root': {
        type: 'string',
        description:
          'Absolute current checkout root for portable snapshot paths',
      },
    },
    handler: async (_args: string[], options: DoctorOptions) => {
      const { existsSync, readFileSync } = await import('node:fs');
      const { resolve } = await import('node:path');

      const cwd = process.cwd();
      const snapshotOptionNames = [
        'generation-snapshot',
        'generation-snapshot-sha256',
        'generation-snapshot-provenance',
        'generation-snapshot-source-root',
      ] as const;
      const hasSnapshotOption = snapshotOptionNames.some(
        (name) => options[name] !== undefined,
      );

      if (options.json) {
        const unsupportedJsonFlags = [
          options.db ? '--db' : null,
          options.ai ? '--ai' : null,
          options.probe ? '--probe' : null,
          options.fix ? '--fix' : null,
          options['update-permission-baseline']
            ? '--update-permission-baseline'
            : null,
          hasSnapshotOption ? '--generation-snapshot*' : null,
        ].filter((flag): flag is string => flag !== null);

        if (unsupportedJsonFlags.length > 0) {
          console.log(
            JSON.stringify(
              {
                ok: false,
                error: `--json is only supported with --packages and/or --check (unsupported combination with: ${unsupportedJsonFlags.join(', ')})`,
              },
              null,
              2,
            ),
          );
          process.exit(1);
        }

        if (!options.packages && !options.check) {
          console.log(
            JSON.stringify(
              {
                ok: false,
                error:
                  '--json requires --packages and/or --check (e.g. "smrt doctor --check --json")',
              },
              null,
              2,
            ),
          );
          process.exit(1);
        }

        if (options.packages && options.check) {
          const [{ runDoctorPackagesCheck }, { runDoctorStaticCheck }] =
            await Promise.all([
              import('./doctor-packages.js'),
              import('./doctor-check.js'),
            ]);
          const packagesReport = runDoctorPackagesCheck(cwd, {
            includeWorkspaceFallback: true,
          });
          const checkReport = runDoctorStaticCheck(cwd);
          const combined = {
            ok: packagesReport.ok && checkReport.ok,
            packages: packagesReport,
            check: checkReport,
          };
          console.log(JSON.stringify(combined, null, 2));
          if (!combined.ok) process.exit(1);
          return;
        }

        if (options.packages) {
          const { runDoctorPackagesCheck } = await import(
            './doctor-packages.js'
          );
          const report = runDoctorPackagesCheck(cwd, {
            includeWorkspaceFallback: true,
          });
          console.log(JSON.stringify(report, null, 2));
          if (!report.ok) process.exit(1);
          return;
        }

        const { runDoctorStaticCheck } = await import('./doctor-check.js');
        const report = runDoctorStaticCheck(cwd);
        console.log(JSON.stringify(report, null, 2));
        if (!report.ok) process.exit(1);
        return;
      }

      if (
        options.check &&
        !options.db &&
        !options.ai &&
        !options.packages &&
        !options.fix &&
        !options['update-permission-baseline'] &&
        !hasSnapshotOption
      ) {
        const { formatDoctorStaticCheckReport, runDoctorStaticCheck } =
          await import('./doctor-check.js');
        console.log('\n🩺 SMRT Doctor - Static Source Guardrails\n');
        console.log('🛡️  Static Source Guardrails (--check)\n');
        const report = runDoctorStaticCheck(cwd);
        for (const line of formatDoctorStaticCheckReport(report)) {
          console.log(line);
        }
        console.log();
        if (!report.ok) {
          process.exit(1);
        }
        return;
      }

      console.log('\n🩺 SMRT Doctor - Project Health Check\n');

      const issues: string[] = [];
      const warnings: string[] = [];
      const passed: string[] = [];

      // Helper to check a condition
      const check = (
        name: string,
        condition: boolean,
        issue?: string,
        warning?: string,
      ) => {
        if (condition) {
          passed.push(name);
          console.log(`  ✅ ${name}`);
        } else if (warning) {
          warnings.push(`${name}: ${warning}`);
          console.log(`  ⚠️  ${name}: ${warning}`);
        } else {
          issues.push(`${name}: ${issue || 'Check failed'}`);
          console.log(`  ❌ ${name}: ${issue || 'Check failed'}`);
        }
      };

      // ========== Project Structure ==========
      console.log('📁 Project Structure\n');

      // 1. Check package.json
      const packageJsonPath = resolve(cwd, 'package.json');
      const hasPackageJson = existsSync(packageJsonPath);
      check('package.json exists', hasPackageJson, 'Missing package.json');

      let packageJson: DoctorPackageJson = {};
      if (hasPackageJson) {
        try {
          packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
          check('package.json is valid JSON', true);
        } catch {
          check('package.json is valid JSON', false, 'Invalid JSON format');
        }
      }

      // 2. Check for SMRT core dependency
      const hasSmrtCore = Boolean(
        packageJson.dependencies?.['@happyvertical/smrt-core'] ||
          packageJson.devDependencies?.['@happyvertical/smrt-core'],
      );
      check(
        '@happyvertical/smrt-core installed',
        hasSmrtCore,
        'Missing dependency - run: npm install @happyvertical/smrt-core',
      );

      // 3. Check for SvelteKit
      const hasSvelteKit =
        packageJson.dependencies?.['@sveltejs/kit'] ||
        packageJson.devDependencies?.['@sveltejs/kit'];
      if (hasSvelteKit) {
        check('SvelteKit detected', true);
      } else {
        check(
          'SvelteKit detected',
          false,
          undefined,
          'Not a SvelteKit project (optional)',
        );
      }

      console.log();

      const hasPublishSurface =
        packageJson.private !== true &&
        (typeof packageJson.main === 'string' ||
          typeof packageJson.module === 'string' ||
          typeof packageJson.svelte === 'string' ||
          typeof packageJson.types === 'string' ||
          (packageJson.exports &&
            typeof packageJson.exports === 'object' &&
            Object.keys(packageJson.exports).length > 0));

      if (hasPublishSurface) {
        console.log('📦 Publish Artifacts\n');

        const packedExportVerifierPath = fileURLToPath(
          new URL(
            '../../scripts/verify-package-types-exports.js',
            import.meta.url,
          ),
        );

        if (existsSync(packedExportVerifierPath)) {
          const verificationResult = spawnSync(
            process.execPath,
            [packedExportVerifierPath, cwd],
            {
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'pipe'],
            },
          );
          const verificationOutput = [
            verificationResult.stdout,
            verificationResult.stderr,
            verificationResult.error?.message,
          ]
            .filter((chunk): chunk is string => Boolean(chunk?.trim()))
            .join('\n')
            .trim();

          if (verificationResult.status === 0) {
            check('Packed publish artifact verification', true);
          } else {
            check(
              'Packed publish artifact verification',
              false,
              verificationOutput || 'Packed artifact validation failed',
            );
          }
        } else {
          check(
            'Packed publish artifact verification',
            false,
            undefined,
            'Pack verifier is unavailable in this SMRT CLI build',
          );
        }
        console.log();
      }

      if (hasSnapshotOption) {
        console.log('📸 Generation Snapshot\n');
        const missingOptions = snapshotOptionNames.filter(
          (name) => !options[name]?.trim(),
        );

        if (missingOptions.length > 0) {
          check(
            'Generation snapshot verified',
            false,
            `Missing required option(s): ${missingOptions.map((name) => `--${name}`).join(', ')}`,
          );
        } else {
          try {
            const { loadVerifiedSmrtGenerationSnapshot } = await import(
              '@happyvertical/smrt-core/vite-plugin'
            );
            const snapshot = loadVerifiedSmrtGenerationSnapshot<{
              objects: Record<string, unknown>;
            }>(
              {
                path: options['generation-snapshot'] ?? '',
                sha256: options['generation-snapshot-sha256'] ?? '',
                provenance: options['generation-snapshot-provenance'] ?? '',
                sourceRoot: options['generation-snapshot-source-root'] ?? '',
              },
              cwd,
            );
            check(
              `Generation snapshot verified (${Object.keys(snapshot.objects).length} object(s))`,
              true,
            );
          } catch (error) {
            check(
              'Generation snapshot verified',
              false,
              error instanceof Error ? error.message : String(error),
            );
          }
        }
        console.log();
      }

      // ========== Configuration Files ==========
      console.log('⚙️  Configuration\n');

      // 4. Check smrt.config
      const smrtConfigTs = resolve(cwd, 'smrt.config.ts');
      const smrtConfigJs = resolve(cwd, 'smrt.config.js');
      const hasSmrtConfig =
        existsSync(smrtConfigTs) || existsSync(smrtConfigJs);
      check(
        'smrt.config.ts/js exists',
        hasSmrtConfig,
        'Missing config file - run: smrt init',
      );

      // 5. Check vite.config
      const viteConfigTs = resolve(cwd, 'vite.config.ts');
      const viteConfigJs = resolve(cwd, 'vite.config.js');
      const hasViteConfig =
        existsSync(viteConfigTs) || existsSync(viteConfigJs);
      check(
        'vite.config.ts/js exists',
        hasViteConfig,
        undefined,
        'Missing vite.config (optional for non-Vite projects)',
      );

      // 6. Check vite.config contains smrtPlugin
      const viteConfigContent = hasViteConfig
        ? readFileSync(
            existsSync(viteConfigTs) ? viteConfigTs : viteConfigJs,
            'utf-8',
          )
        : null;
      if (viteConfigContent !== null) {
        const hasPluginOrPreset =
          viteConfigContent.includes('smrtPlugin') ||
          hasSmrtVitePreset(viteConfigContent).preset;
        check(
          'smrt() preset or smrtPlugin in vite.config',
          hasPluginOrPreset,
          'Missing smrt() preset or smrtPlugin - add: import { smrt } from "@happyvertical/smrt-core/vite"',
        );
      }

      // 7. Check that the decorator transform is configured for this Vite major
      const tsconfigPath = resolve(cwd, 'tsconfig.json');
      let tsconfigContent: string | null = null;
      if (existsSync(tsconfigPath)) {
        try {
          tsconfigContent = readFileSync(tsconfigPath, 'utf-8');
        } catch {
          check(
            'tsconfig.json readable',
            false,
            'Could not read tsconfig.json',
          );
        }
      } else {
        check(
          'tsconfig.json exists',
          false,
          undefined,
          'No tsconfig.json found (optional for JavaScript projects)',
        );
      }

      const decoratorSupport = assessDecoratorSupport({
        viteMajor: resolveDeclaredViteMajor(packageJson),
        viteConfigContent,
        tsconfigContent,
      });
      check(
        'Decorator transform configured',
        decoratorSupport.status === 'ok',
        decoratorSupport.status === 'error'
          ? decoratorSupport.message
          : undefined,
        decoratorSupport.status === 'warning'
          ? decoratorSupport.message
          : undefined,
      );

      console.log();

      // ========== SMRT Objects ==========
      console.log('📦 SMRT Objects\n');

      // 8. Check for objects directory
      const objectsDir = resolve(cwd, 'src/lib/objects');
      const hasObjectsDir = existsSync(objectsDir);
      check(
        'src/lib/objects/ exists',
        hasObjectsDir,
        undefined,
        'No objects directory found - create src/lib/objects/',
      );

      // 9. Check for objects index
      if (hasObjectsDir) {
        const objectsIndex = resolve(objectsDir, 'index.ts');
        const hasObjectsIndex = existsSync(objectsIndex);
        check(
          'src/lib/objects/index.ts exists',
          hasObjectsIndex,
          'Missing objects index file',
        );
      }

      // 10. Discover manifests
      try {
        const { discovered, totalObjects } = await autoDiscoverAndLoad();
        if (discovered.length > 0) {
          check(`${totalObjects} SMRT object(s) discovered`, true);
        } else {
          check(
            'SMRT objects discovered',
            false,
            undefined,
            'No manifests found - run: npm run build',
          );
        }
      } catch {
        check(
          'SMRT objects discovered',
          false,
          undefined,
          'Could not discover manifests',
        );
      }

      // Use the same discovery set as db:migrate and db:status. Runtime
      // hydration clears the registry and loads transitive models that the
      // application may not migrate (#6650).
      if (options.db) {
        console.log('🗄️  Live Database Parity\n');

        const { report, error, database } = await runLiveSchemaParity({
          discover: false,
        });

        if (!report) {
          // Fail closed: an unreachable or undescribable database is an issue,
          // never a silent pass.
          check(
            'Live schema parity',
            false,
            error ?? 'Could not verify the live schema',
          );
        } else {
          if (database) {
            console.log(`   Database: ${database.url}`);
          }
          for (const line of formatParityReport(report, {
            verbose: options.verbose,
          })) {
            console.log(line);
          }

          const parityErrors = selectFindings(report, 'error');
          const parityWarnings = selectFindings(report, 'warning');

          for (const finding of parityErrors) {
            issues.push(
              `live schema: ${finding.table}${finding.target ? `.${finding.target}` : ''} (${finding.kind})`,
            );
          }
          for (const finding of parityWarnings) {
            warnings.push(
              `live schema: ${finding.table}${finding.target ? `.${finding.target}` : ''} (${finding.kind})`,
            );
          }
          if (parityErrors.length === 0 && parityWarnings.length === 0) {
            passed.push('Live schema parity');
          }
        }

        const { runDoctorMigratePreviewSection } = await import(
          './doctor-migrate-preview.js'
        );
        await runDoctorMigratePreviewSection(
          { issues, warnings, passed },
          check,
          { verbose: options.verbose },
        );
        console.log();
      }

      const runtimeCheck = await runRuntimeCheckSafely(cwd);

      // Portable plugin metadata is opt-in. An ordinary SMRT application has
      // no package directory and remains healthy; once one exists, make its
      // publication hazards visible without echoing any artifact content.
      const mcpAppsPath = resolve(cwd, 'mcp-apps');
      if (existsSync(mcpAppsPath)) {
        const mcpApps = validateMcpAppsPackage(mcpAppsPath);
        check(
          'Portable MCP Apps package',
          mcpApps.valid,
          mcpApps.findings
            .map((finding) => `${finding.code}: ${finding.message}`)
            .join('; '),
        );
      }

      // 10.5 Check consumer registration for external SMRT packages
      const projectManifestPath = resolve(cwd, '.smrt', 'manifest.json');
      const registerPath = resolve(cwd, '.smrt', 'register.js');
      if (existsSync(projectManifestPath)) {
        try {
          const projectManifest = JSON.parse(
            readFileSync(projectManifestPath, 'utf-8'),
          );
          const smrtDependencies = (
            Array.isArray(projectManifest.smrtDependencies)
              ? projectManifest.smrtDependencies
              : []
          ).filter(
            (dependency: string) => dependency !== '@happyvertical/smrt-core',
          );

          if (smrtDependencies.length > 0) {
            const hasRegisterFile = existsSync(registerPath);
            const missingRegisterFinding = runtimeCheck.findings.find(
              (finding) => finding.code === 'missing-consumer-register',
            );

            if (hasRegisterFile || missingRegisterFinding) {
              check(
                'External SMRT registrations generated',
                hasRegisterFile,
                missingRegisterFinding?.message,
              );
            }
          }
        } catch {
          check(
            'Project manifest readable',
            false,
            undefined,
            'Could not read .smrt/manifest.json to validate external registrations',
          );
        }
      }

      console.log();

      // ========== Agent Surface ==========
      // The complete set of things an agent can address in this application,
      // read from build artifacts alone — no route mounted, no server started
      // (#2591). Generated model tools have always been build-time artifacts;
      // view intents and playbooks join them here, so "what can an agent do in
      // this app" finally has one answer.
      console.log('🤖 Agent Surface\n');

      const agentSurfaceReport = await readAgentSurfaceReport(cwd);
      for (const line of renderAgentSurfaceReport(agentSurfaceReport)) {
        console.log(line);
      }
      if (agentSurfaceReport) {
        const total =
          agentSurfaceReport.modelTools.length +
          agentSurfaceReport.intents.length +
          agentSurfaceReport.playbooks.length;
        check(`${total} agent-addressable operation(s) reported`, true);
        if (agentSurfaceReport.notStatic.length > 0) {
          check(
            'Agent-surface declarations are all static',
            false,
            undefined,
            `${agentSurfaceReport.notStatic.length} declaration(s) could not be read statically and were excluded — use useWebMcpTool for a computed tool set`,
          );
        }
        // Counted in `total` above, because they ARE reported operations
        // (#2725). The warning is that one of them may lose its name at mount,
        // not that it is missing.
        if (agentSurfaceReport.toolNameCollisions.length > 0) {
          check(
            'Declared intents own their WebMCP tool names',
            false,
            undefined,
            `${agentSurfaceReport.toolNameCollisions.length} intent(s) derive a tool name a generated or fixed UI tool also claims — namespace the generated tools, reprefix the UI tools, or rename the intent; each message says the runtime condition it assumes`,
          );
        }
      } else {
        check(
          'Agent surface reported',
          false,
          undefined,
          'No knowledge artifact — run a build first',
        );
      }

      console.log();

      // ========== Runtime ==========
      console.log('🏃 Runtime\n');

      const runtimeErrors = runtimeCheck.findings.filter(
        (finding) => finding.severity === 'error',
      );
      const runtimeWarnings = runtimeCheck.findings.filter(
        (finding) => finding.severity === 'warning',
      );

      if (runtimeErrors.length === 0 && runtimeWarnings.length === 0) {
        check('Runtime manifest/registry hydration', true);
      } else {
        for (const finding of runtimeErrors) {
          check(`runtime: ${finding.code}`, false, finding.message);
        }

        for (const finding of runtimeWarnings) {
          check(`runtime: ${finding.code}`, false, undefined, finding.message);
        }
      }

      console.log();

      // ========== Server Configuration ==========
      console.log('🖥️  Server\n');

      // 11. Check server smrt.ts
      const serverSmrtPath = resolve(cwd, 'src/lib/server/smrt.ts');
      const hasServerSmrt = existsSync(serverSmrtPath);
      check(
        'src/lib/server/smrt.ts exists',
        hasServerSmrt,
        'Missing server config - run: smrt init',
      );

      // 12. Check database config
      try {
        const { getPackageConfig } = await import('@happyvertical/smrt-config');
        const { DEFAULT_CLI_CONFIG } = await import('../config.js');
        const config = getPackageConfig('cli', DEFAULT_CLI_CONFIG);

        if (config.database?.url && config.database.url !== ':memory:') {
          check(
            `Database configured (${config.database.type || 'sqlite'})`,
            true,
          );
        } else {
          check(
            'Database configured',
            false,
            undefined,
            'Using in-memory database - set DATABASE_URL for persistence',
          );
        }
      } catch {
        check(
          'Database configuration',
          false,
          undefined,
          'Could not read database config',
        );
      }

      // 13. Check .env file
      const envPath = resolve(cwd, '.env');
      const envExamplePath = resolve(cwd, '.env.example');
      if (existsSync(envPath)) {
        check('.env file exists', true);
      } else if (existsSync(envExamplePath)) {
        check(
          '.env file exists',
          false,
          undefined,
          '.env.example exists - copy it to .env',
        );
      } else {
        check(
          '.env file exists',
          false,
          undefined,
          'No .env file - environment variables may be needed',
        );
      }

      console.log();

      // ========== Cascade Layers (smrt-ui consumers) ==========
      // Warning-level and read-only. An unlayered universal reset (`*`,
      // `html`, `body` with margin/padding 0, or an unlayered normalize /
      // preflight import) beats every `@layer smrt.*` rule, so it strips
      // padding from smrt components. Applies only when the project depends
      // on smrt-ui or smrt-svelte.
      // A scan I/O error (unreadable file, file removed mid-walk) is a warning,
      // never a reason to abort the rest of doctor.
      let cascadeLayers: ReturnType<typeof scanProjectForUnlayeredResets> = {
        applies: false,
        filesScanned: 0,
        findings: [],
      };
      try {
        cascadeLayers = scanProjectForUnlayeredResets(cwd, { packageJson });
      } catch (error) {
        warnings.push(
          `cascade-layer scan skipped: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (cascadeLayers.applies) {
        console.log('🎨 Cascade Layers\n');
        if (cascadeLayers.findings.length === 0) {
          passed.push('No unlayered universal resets');
        } else {
          for (const finding of cascadeLayers.findings) {
            const message = `unlayered reset at ${finding.file}:${finding.line} (${finding.selector}): ${RESET_RECIPE}`;
            warnings.push(message);
            console.log(`   ⚠️  ${message}`);
          }
        }
        console.log();
      }

      // ========== Agent Knowledge (#4878) ==========
      // Warning-level and read-only; skipped when no smrt package is installed.
      try {
        const { runAgentKnowledgeDoctorSection } = await import(
          './doctor-agent-knowledge.js'
        );
        const section = runAgentKnowledgeDoctorSection(cwd);
        if (section.applies) {
          console.log('📚 Agent Knowledge\n');
          for (const line of section.lines) console.log(line);
          warnings.push(...section.warnings);
          passed.push(...section.passed);
          console.log();
        }
      } catch (error) {
        warnings.push(
          `agent knowledge check skipped: ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      // ========== STI Family Tenancy (#5375) ==========
      // Warning-level and read-only: an STI member whose tenancy differs from
      // its table owner's is not served through the owner's routes.
      try {
        const { runStiTenancyDoctorSection } = await import(
          './doctor-sti-tenancy.js'
        );
        const section = runStiTenancyDoctorSection(cwd);
        if (section.applies) {
          console.log('🧬 STI Family Tenancy\n');
          for (const line of section.lines) console.log(line);
          warnings.push(...section.warnings);
          passed.push(...section.passed);
          console.log();
        }
      } catch (error) {
        warnings.push(
          `STI family tenancy check skipped: ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      // ========== Permission checks (#6470) ==========
      // Warning-level: server code that decides access some other way than
      // `can()` / `isInstallationOwner()`.
      try {
        const { runPermissionShortcutsDoctorSection } = await import(
          './doctor-permission-shortcuts.js'
        );
        const section = runPermissionShortcutsDoctorSection(cwd, {
          updateBaseline: options['update-permission-baseline'] === true,
        });
        if (section.applies) {
          console.log('🔑 Permission Checks\n');
          for (const line of section.lines) console.log(line);
          warnings.push(...section.warnings);
          passed.push(...section.passed);
          console.log();
        }
      } catch (error) {
        warnings.push(
          `permission check scan skipped: ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      if (options.db) {
        const permissions = await runPostgresPermissions({}, true);
        for (const line of formatPermissionsOutcome(permissions))
          console.log(line);
        if (!permissions.skipped) {
          check(
            'PostgreSQL role permissions',
            !permissions.error && permissions.plan?.diagnostics.length === 0,
            permissions.error ??
              'PostgreSQL role permissions differ from the configured contract',
          );
        }
        console.log();

        // Stored references to deprecated qualified names (#3338): the
        // signal that a `previousQualifiedNames` alias can be removed.
        console.log('🏷️  Deprecated Qualified Names\n');
        const legacyNames = await runLegacyQualifiedNameReport({
          discover: false,
        });
        if (!legacyNames.report) {
          check(
            'Deprecated qualified-name references',
            false,
            legacyNames.error ?? 'Could not count stored references',
          );
        } else {
          for (const line of formatLegacyQualifiedNameReport(
            legacyNames.report,
          )) {
            console.log(line);
          }
          if (legacyNames.report.total > 0) {
            warnings.push(
              `deprecated qualified names: ${legacyNames.report.total} stored reference(s)`,
            );
          } else {
            passed.push('Deprecated qualified-name references');
          }
        }
        console.log();

        // The AI run id registry (schema 1.20.0): run ids an older core
        // left unreserved, and parent links that predate a reuse.
        console.log('🪪  AI Run Id Registry\n');
        const { runAiRunIdRegistryCheck, formatAiRunIdRegistryCheck } =
          await import('./doctor-ai-run-ids.js');
        const runIds = await runAiRunIdRegistryCheck();
        if (!runIds.check) {
          check(
            'AI run id registry',
            false,
            runIds.error ?? 'Could not check the AI run id registry',
          );
        } else {
          for (const line of formatAiRunIdRegistryCheck(runIds.check)) {
            console.log(line);
          }
          if (
            runIds.check.unregisteredIds > 0 ||
            runIds.check.childrenOlderThanParent > 0
          ) {
            warnings.push(
              `AI run ids: ${runIds.check.unregisteredIds} unreserved, ${runIds.check.childrenOlderThanParent} parent link(s) older than their parent`,
            );
          } else {
            passed.push('AI run id registry');
          }
        }
        console.log();

        // Generated reads require `<collection>.read`: roles that lack one.
        const {
          runReadPermissionCheck,
          formatReadPermissionCheck,
          formatRenamedPermissions,
        } = await import('./doctor-read-permissions.js');
        const reads = await runReadPermissionCheck();
        if (reads.error || reads.roles) {
          console.log('🔑 Read Permissions\n');
        }
        if (reads.error) {
          check('Role read permissions', false, reads.error);
        } else if (reads.roles) {
          for (const line of formatReadPermissionCheck(reads.roles)) {
            console.log(line);
          }
          const builtIn = reads.roles.filter((role) => role.builtIn);
          if (builtIn.length > 0) {
            warnings.push(
              `read permissions: ${builtIn.map(({ role }) => role).join(', ')} lack catalogued .read slugs`,
            );
          } else {
            passed.push('Role read permissions');
          }
          if (reads.renamed.length > 0) {
            console.log();
            for (const line of formatRenamedPermissions(reads.renamed)) {
              console.log(line);
            }
            warnings.push(
              `renamed permissions: ${reads.renamed.length} grant(s) or denial(s) use an earlier name`,
            );
          }
          console.log();
        }
      }

      // ========== Package Mounts & Wiring (opt-in, ADR 0003 / #6625) ==========
      if (options.packages) {
        console.log('📦 Package Mounts & Wiring\n');
        try {
          const { formatDoctorPackagesReport, runDoctorPackagesCheck } =
            await import('./doctor-packages.js');
          const pkgReport = runDoctorPackagesCheck(cwd, {
            includeWorkspaceFallback: true,
          });
          for (const line of formatDoctorPackagesReport(pkgReport)) {
            console.log(line);
          }
          for (const finding of pkgReport.findings) {
            if (finding.severity === 'error') {
              issues.push(`[${finding.code}] ${finding.message}`);
            } else if (finding.severity === 'warning') {
              warnings.push(`[${finding.code}] ${finding.message}`);
            }
          }
          if (
            pkgReport.summary.errors === 0 &&
            pkgReport.summary.warnings === 0
          ) {
            passed.push('Declarative package mounts & manifest parity');
          }
        } catch (error) {
          check(
            'Declarative package mounts & manifest parity',
            false,
            `package check failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        console.log();
      }

      // ========== Static Source Guardrails (opt-in, #6633) ==========
      if (options.check) {
        console.log('🛡️  Static Source Guardrails (--check)\n');
        try {
          const { formatDoctorStaticCheckReport, runDoctorStaticCheck } =
            await import('./doctor-check.js');
          const staticReport = runDoctorStaticCheck(cwd);
          for (const line of formatDoctorStaticCheckReport(staticReport)) {
            console.log(line);
          }
          for (const finding of staticReport.findings) {
            const location = `${finding.file}:${finding.line}`;
            if (finding.severity === 'error') {
              issues.push(`[${finding.code}] ${location}: ${finding.message}`);
            } else if (finding.severity === 'warning') {
              warnings.push(
                `[${finding.code}] ${location}: ${finding.message}`,
              );
            }
          }
          if (
            staticReport.summary.errors === 0 &&
            staticReport.summary.warnings === 0
          ) {
            passed.push('Static source guardrails');
          }
        } catch (error) {
          check(
            'Static source guardrails',
            false,
            `static source check failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        console.log();
      }

      // ========== Inference Bindings (opt-in, #4752) ==========
      // Offline unless --probe. An unresolvable binding is an issue (non-zero
      // exit); a chain that still resolves past a bad candidate warns.
      if (options.ai) {
        console.log('🧠 Inference Bindings\n');
        try {
          const { runInferenceDoctorSection } = await import('./doctor-ai.js');
          const section = await runInferenceDoctorSection({
            probe: options.probe === true,
          });
          for (const line of section.lines) console.log(line);
          issues.push(...section.issues);
          warnings.push(...section.warnings);
          passed.push(...section.passed);
        } catch (error) {
          check(
            'Inference bindings',
            false,
            `inference check failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        console.log();
      }

      // ========== Summary ==========
      console.log('━'.repeat(50));
      console.log(`\n📊 Summary\n`);
      console.log(`   ✅ Passed:   ${passed.length}`);
      console.log(`   ⚠️  Warnings: ${warnings.length}`);
      console.log(`   ❌ Issues:   ${issues.length}`);
      console.log();

      if (issues.length > 0) {
        console.log('🔧 Issues to fix:\n');
        for (const issue of issues) {
          console.log(`   • ${issue}`);
        }
        console.log();

        if (options.fix) {
          console.log(
            '💡 Auto-fix is not yet implemented. Run suggested commands manually.\n',
          );
        }
      }

      if (warnings.length > 0 && issues.length === 0) {
        console.log('👍 Project is functional with some warnings.\n');
      }

      if (issues.length === 0 && warnings.length === 0) {
        console.log('🎉 Your SMRT project is healthy!\n');
      }

      console.log('💡 Commands to try:');
      console.log('   smrt objects      - List discovered SMRT objects');
      console.log('   smrt introspect   - Detailed project analysis');
      console.log('   smrt init         - Initialize SMRT in project');
      console.log('   smrt generate-routes - Generate API routes');
      console.log();

      // Exit with error code if there are issues
      if (issues.length > 0) {
        process.exit(1);
      }
    },
  },

  'runtime:check': runtimeCheckCommand,

  ...devKnowledgeCommands,
  ...devRuntimeCommands,
  ...onboardCommands,
  ...packageManagerCommands,

  // Migration status and history commands (from separate modules)
  'db:status': dbStatusCommand,
  'db:history': dbHistoryCommand,
  'db:diff': dbDiffCommand,
  'db:rollback': dbRollbackCommand,
  'db:generate': dbGenerateCommand,
  'db:migrate-uuid': dbMigrateUuidCommand,
  'db:migrate-int8': dbMigrateInt8Command,
  'db:migrate-null-equal-indexes': dbMigrateNullEqualIndexesCommand,
  'db:migrate-agent-schedule-slugs': dbMigrateAgentScheduleSlugsCommand,
  'db:migrate-ledger-accounts': dbMigrateLedgerAccountsCommand,
  'db:upgrade-commerce-money': dbUpgradeCommerceMoneyCommand,
  'db:migrate-qualified-names': dbMigrateQualifiedNamesCommand,
  'db:materialize-tenant-hierarchy': dbMaterializeTenantHierarchyCommand,
  'users:expire-unhashed-sessions': usersExpireUnhashedSessionsCommand,
  'users:provision-owner': usersProvisionOwnerCommand,
  'users:grant-installation-owner': usersGrantInstallationOwnerCommand,
  'db:drop-framework-base-tables': dbDropFrameworkBaseTablesCommand,
  'db:orphans': dbOrphansCommand,
  'db:prune': dbPruneCommand,
  'ai:usage': aiUsageCommand,
  'ai:transcript': aiTranscriptCommand,
  'ai:compare': aiCompareCommand,
  'prompts:history': promptsHistoryCommand,
  'inference:hosted': inferenceHostedCommand,
  'db:permissions': dbPermissionsCommand,

  // Configuration commands
  'config:export': configExportCommand,

  // Compose deployment contract (x-happyvertical)
  ...deployCommands,

  // Data export command (for static site generation)
  export: exportCommand,
};
