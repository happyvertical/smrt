// The user app's runtime. Runs inside its own worker thread, so it has its own
// smrt registry: built fresh from one definition, thrown away on the next.
//
// The database comes from the host (`./db`): this file holds no SQL that names
// one.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import {
  classifyDatabaseError,
  declareRuntimeManagedDatabase,
  defineGuestCreate,
  GlobalInterceptors,
  guestRowDefaults,
  invalidateCollectionCache,
  isEmbeddedDatabase,
  ObjectRegistry,
  planRuntimeModelDDL,
  registerRuntimeModel,
  resolveDbCacheKey,
  type SmrtObject,
  ValidationError,
  withCallerOwnedDatabaseTransaction,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core/app-engine';
import { configureRouteLimits } from '@happyvertical/smrt-core/generators/route-limits';
import type {
  OperationContext,
  RecipeSurfaceDefinition,
} from '@happyvertical/smrt-core/operation-surface';
import type { RuntimeReportSpec } from '@happyvertical/smrt-reports';
import { AppCaps, AppLimitError, type AppLimits } from './app-limits.ts';
import {
  assertDocumentModelsMutable,
  assertDocumentRecordsMutable,
  documentIssuanceState,
  documentLedgerPresent,
  hasDocumentIssuanceHistory,
  isDocumentRecordLocked,
  isReservedDocumentReference,
  listDocumentRecordLocks,
  lockDocumentIssuance,
  prepareDocumentIssuance,
  prepareOfficialBusinessIdentity,
  readDocumentCounterparties,
  readDocumentDraftOrigin,
  readIssuedDocument,
  readOfficialBusinessIdentity,
} from './db/document-issuance.ts';
import { projectIssuedStatus } from './db/document-status.ts';
import {
  PACKAGE_BINDINGS_TABLE,
  readPackageBinding,
  savePackageBinding,
} from './db/package-bindings.ts';
import {
  PACKAGE_OPERATIONS_TABLE,
  packageOperationsPresent,
  recordPackageOperation,
} from './db/package-operations.ts';
import { useWindowsBuiltinSqlite } from './db/sqlite-storage.ts';
import type {
  DocumentCounterparty,
  DocumentIdentity,
  DocumentScope,
} from './document-issuance.ts';
import type {
  RecordSearchInput,
  RecordSearchResult,
  SearchRecord,
} from './record-search-contract.ts';
import {
  adoptRuntimeOfficialDocumentNumber,
  createInvoiceDraft,
  type DocumentIssueInput,
  type DocumentRuntimeAccess,
  describeInvoiceDraft,
  issueRuntimeDocument,
  type OfficialNumberAdoption,
  prepareDocumentIssue,
  previewRuntimeOfficialDocumentNumber,
  type RuntimeDocumentRecordState,
  snapshotDocument,
} from './runtime-document-operations.ts';
import {
  hasTransactionMutationGuard,
  ISSUED_DOCUMENT_STATUS,
  isOfficialDocumentBinding,
  issuedStatusField,
  relatedParentModel,
  transactionLineParents,
} from './transaction-document.ts';
import type {
  CreateInvoiceDraftRequest,
  InvoiceDraftSelection,
} from './transaction-drafts.ts';
import {
  transactionBindingFor,
  transactionSegment,
} from './transaction-projection.ts';

const DEFAULT_GUEST_MAX_STRING_LENGTH = 4_000;

import {
  applyLoad,
  type LoadRecordsCommand,
  ownedColumns,
  prepareLoad,
  undoRows,
} from './data-migrations.ts';
import {
  type BrokeredDatabase,
  copyAppDatabase,
  copySuffix,
  dialectFor,
  type EngineDialect,
  openBrokered,
  openDatabase,
  tableColumns,
  takeCapsLock,
  type WorkerDatabaseConfig,
} from './db/index.ts';
import {
  applyRuntimeModelPolicies,
  backfillTenantColumn,
  fillNullTenants,
} from './db/policies.ts';
import {
  type AppDefinition,
  builtInFields,
  classNameFor,
  coerceValue,
  convertValue,
  describeApp,
  type FieldDef,
  type MethodDef,
  type Migration,
  type ModelDef,
  packageWriteProblem,
  RECIPES,
  recipeModelFor,
  reservedMethodReason,
  restRouteAllowed,
  routeFor,
  type SalePostingDef,
  type Step,
  snake,
  tableFor,
  toolNamesFor,
  toRuntimeModel,
  USER_PKG,
  visible,
  type WorkbookSaleSeed,
} from './definition.ts';
import {
  AppError,
  EngineError,
  PackageRefusalError,
  PermissionDeniedError,
} from './errors.ts';
import {
  applyExtract,
  assertCanUndoRows,
  type ExtractModelCommand,
  prepareExtract,
  undoExtract,
} from './extract-model.ts';
import {
  WORKBOOK_LOOKUP,
  WORKBOOK_ROW,
  WORKBOOK_SOURCE_DIGEST,
  WORKBOOK_SOURCE_SHEET,
} from './import-bookkeeping.ts';
import {
  applyMerge,
  type MergeRecordsCommand,
  prepareMerge,
  undoMerge,
} from './merge-records.ts';
import {
  MalformedReplyError,
  type MethodOutput,
  parseMethodReply,
  SANDBOX_LIMITS,
  type Write,
} from './method-bounds.ts';
import {
  inProcessMethodExecutor,
  type MethodRunRequest,
  methodRunnerNotConfigured,
  methodRunnerUnavailable,
} from './method-executor.ts';
import { validateWrites } from './method-writes.ts';
import { PackageDoor } from './package-door.ts';
import { importPackageModule } from './package-import.ts';
import {
  appPermissionSlugs,
  coreSlugs,
  slugFor,
  toolTarget,
} from './permissions.ts';
import {
  currentOpPrincipal,
  DESKTOP_TENANT,
  type EnginePrincipal,
  holds,
  mintSystemPrincipal,
  OWNER_SLUG,
} from './principal.ts';
import { searchModelRecords } from './record-search.ts';
import { compileReport, type ReportOptions, runAppReport } from './reports.ts';
import {
  hasStoredSaleResult,
  parseSaleSubmission,
  postStoredSale,
  readSaleHead,
  rewriteSaleSchemaField,
  type SalePostingResult,
  type SalePostingState,
  saleDefinitionKey,
  syncSaleGuards,
  validateRestoredSales,
} from './sale-posting.ts';
import { pruneMethodSnapshots, pruneMigrationSnapshots } from './snapshots.ts';
import { runWorkbookSalesAppend } from './workbook-refresh-records.ts';
import {
  BOOT_OP,
  MAX_PACKAGE_BATCH,
  type MethodMode,
  type OpLane,
  type PackageBatchResult,
  type PackageBindingInfo,
  type PackageOperationForm,
  type PackageOperationInfo,
  type PackageOperationStep,
} from './worker-protocol.ts';

type Row = Record<string, unknown>;
type Handle = any;

// Observe the instance core actually saves or deletes after applying its
// request/tenant policies and normalizing fields. Scope the interceptor to
// this dispatch so it cannot act on another operation in the worker.
const generatedDocumentMutation = new AsyncLocalStorage<
  (
    instance: SmrtObject,
    qualifiedName: string | undefined,
    saves: boolean,
  ) => Promise<void>
>();
const generatedDocumentInterceptor = {
  name: 'app-shell-generated-document-mutation',
  async beforeSave(
    instance: SmrtObject,
    context: { qualifiedClassName?: string },
  ) {
    await generatedDocumentMutation.getStore()?.(
      instance,
      context.qualifiedClassName,
      true,
    );
  },
  async beforeDelete(
    instance: SmrtObject,
    context: { qualifiedClassName?: string },
  ) {
    await generatedDocumentMutation.getStore()?.(
      instance,
      context.qualifiedClassName,
      false,
    );
  },
};

const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
/** Most rows of one model a method can read; more fails the call, never truncates. */
const METHOD_READ_LIMIT = 1000;
/** Times a method re-runs when the data changed between its read and its write. */
const METHOD_RETRIES = 3;
/** The id the generated MCP surface sees for the engine's own calls. */
const SYSTEM_USER = 'system';
const PROFILE_TYPES = '@happyvertical/smrt-profiles:ProfileType';

/**
 * The only place the engine opens app.db: the live app, every draft copy,
 * publish rehearsal, the read-only report worker and the portable export
 * (`portable-export.ts`) all open it through here.
 */
export async function openAppDatabase(dataDir: string): Promise<Handle> {
  const db = await openDatabase(dataDir);
  declareRuntimeManagedDatabase(db, {
    owner: '@happyvertical/smrt-app-shell',
    reason:
      "The engine builds app.db's schema from the app definition with its own versioned steps (_app_meta.version); core's migrate never runs against it.",
  });
  return db;
}

export interface BootResult {
  skipped?: number;
  statements: string[];
  snapshot: string | null;
}

/**
 * The replay key of a request to an operation its package marks idempotent:
 * the string `operationId` of its input (core's `HostOperationDefinition`
 * says where a host finds it), or null when the request has none.
 */
function replayKey(
  operation: { idempotent: boolean },
  input: unknown,
): string | null {
  if (!operation.idempotent) return null;
  const id = (input as { operationId?: unknown } | null | undefined)
    ?.operationId;
  return typeof id === 'string' && id.length > 0 && id.length <= 256
    ? id
    : null;
}

/** A package's operations, made for one caller on one transaction. */
type PackageSurface = Awaited<ReturnType<RecipeSurfaceDefinition['create']>>;

/** A package operation a caller asked for, once the caller may run it. */
interface AskedPackageOperation {
  recipeId: string;
  name: string;
  caller: ReturnType<typeof currentOpPrincipal>;
  definition: RecipeSurfaceDefinition;
  operation: RecipeSurfaceDefinition['operations'][number];
  context: OperationContext & { actor: { type: 'user'; id: string } };
}

/** What went wrong inside one package operation, for {@link packageFailure}. */
interface PackageCall {
  /** The operation asked for. */
  name?: string;
  /** What the operation itself answered, when it refused. */
  refusal?: unknown;
  /** A failure under the package's surface that the surface closed over. */
  unexpected?: unknown;
}

/**
 * The error to give for a failed package operation. A package that works in a
 * nested transaction leaves that one's failure behind too, and the database
 * reports both: the operation's own answer is the one to give. Everything it
 * wrote is rolled back either way.
 */
function packageFailure(e: unknown, call: PackageCall): unknown {
  const answered =
    e instanceof AggregateError && e.cause === call.refusal ? call.refusal : e;
  const failure = answered as {
    name?: string;
    code?: string;
    message?: string;
  };
  if (failure?.name !== 'OperationError') return e;
  if (failure.code === 'internal' && call.unexpected !== undefined)
    return call.unexpected;
  if (failure.code === 'forbidden' || failure.code === 'unauthenticated')
    return new PermissionDeniedError(`permission denied: ${call.name}`);
  // The package says its message is safe to show, and why in its code.
  const why = (
    ['conflict', 'invalid', 'not_found', 'unavailable'] as const
  ).find((code) => code === failure.code);
  return why
    ? new PackageRefusalError(String(failure.message), why)
    : new AppError(String(failure.message));
}

/** A plain object: not a list, a Map, a Date or any other kind of thing. */
const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const kind = Object.getPrototypeOf(value);
  return kind === Object.prototype || kind === null;
};

/**
 * The input of one step of a batch: its own `input`, with each name in
 * `from` filled from what an earlier step answered. With no `from` the input
 * goes to the package as given, as for one operation.
 */
function batchInput(
  step: PackageOperationStep,
  answers: readonly unknown[],
  at: number,
): unknown {
  if (step.from === undefined) return step.input;
  if (
    !isRecord(step.from) ||
    !(step.input === undefined || isRecord(step.input))
  )
    throw new AppError(
      `Action ${at + 1} reads earlier answers by name, into named inputs.`,
    );
  const input: Record<string, unknown> = { ...step.input };
  for (const [name, source] of Object.entries(step.from)) {
    const result = isRecord(source) ? source.result : undefined;
    const from = isRecord(source) ? source.step : undefined;
    const earlier =
      typeof from === 'number' &&
      Number.isSafeInteger(from) &&
      from >= 0 &&
      from < at
        ? answers[from]
        : undefined;
    const value =
      isRecord(earlier) &&
      typeof result === 'string' &&
      Object.hasOwn(earlier, result)
        ? earlier[result]
        : undefined;
    if (
      typeof value !== 'string' &&
      typeof value !== 'number' &&
      typeof value !== 'boolean'
    )
      throw new AppError(
        `Action ${at + 1} reads “${typeof result === 'string' ? result : ''}” from an earlier action that did not answer with it.`,
      );
    // Its own property whatever the name, so the package sees every input
    // it was given (`__proto__` included) and refuses the ones it does not
    // take.
    Object.defineProperty(input, name, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return input;
}

export class AppRuntime {
  readonly def: AppDefinition;
  readonly version: number;
  /** SQLite only: the one handle. PostgreSQL and PGlite go through `brokered`. */
  private sqliteDb?: Handle;
  private brokered?: BrokeredDatabase;
  private dataDir: string;
  private snapshots = 0;
  private skipped = 0;
  private methodQueue: Promise<void> = Promise.resolve();
  private readonly methods: {
    mode: MethodMode;
    run?: (call: MethodRunRequest) => Promise<string>;
  };

  private readonly tenantId: string;
  private database: WorkerDatabaseConfig;
  private dialect: EngineDialect;
  /** Per-app caps (#5198); undefined when the host injected none. */
  private caps?: AppCaps;

  constructor(
    dataDir: string,
    def: AppDefinition,
    version: number,
    database: WorkerDatabaseConfig = { kind: 'sqlite' },
    limits?: AppLimits,
    /** The app's tenant: PostgreSQL rows carry it (their policies read it). */
    tenantId: string = DESKTOP_TENANT,
    /** Where method code runs (default: nowhere; the worker entry says). */
    methods: {
      mode: MethodMode;
      run?: (call: MethodRunRequest) => Promise<string>;
    } = {
      mode: 'refused',
    },
  ) {
    this.tenantId = tenantId;
    this.methods = methods;
    // Route limits live in this worker's process-wide limiter, read by every
    // `APIGenerator` it builds per request (core: `configureRouteLimits`).
    if (limits?.routeLimits) configureRouteLimits(limits.routeLimits);
    if (limits)
      this.caps = new AppCaps(
        limits,
        () =>
          Object.entries(def.models).map(([model, md]) => ({
            model,
            label: md.label ?? model,
            table: tableFor(model, md),
          })),
        (table, h) =>
          this.brokered
            ? this.brokered.countTable(table)
            : this.countRowsIn(h as Handle, table),
        undefined,
        // PostgreSQL: the caps lock lives and dies with the operation's transaction.
        database.kind === 'sqlite'
          ? undefined
          : (h) => takeCapsLock(h as Handle, database.schema),
      );
    this.database = database;
    this.dialect = dialectFor(database);
    this.dataDir = dataDir;
    this.def = def;
    this.version = version;
  }

  /**
   * The database handle of the operation that is running. On PostgreSQL and
   * PGlite it belongs to that operation alone: it is revoked when the
   * operation ends and throws `OperationEndedError` outside one (#5188).
   */
  private get db(): Handle {
    return this.brokered ? this.brokered.current() : (this.sqliteDb as Handle);
  }

  /** Tests give a runtime a handle without booting it (SQLite only). */
  private set db(handle: Handle) {
    this.sqliteDb = handle;
  }

  /**
   * Run one operation of the host's call: on PostgreSQL and PGlite inside the
   * broker's transaction for `opId` (committed by the host after this
   * resolves); on SQLite directly.
   */
  runOp<T>(opId: number, lane: OpLane, fn: () => Promise<T>): Promise<T> {
    return this.brokered
      ? this.brokered.run(opId, lane, () => this.tenantScope(fn))
      : this.tenantScope(async () => {
          await this.readyCoreTables();
          return fn();
        });
  }

  /**
   * Run `fn` in the app's tenant, with core's tenancy on, so a save stamps the
   * row's tenant and a read keeps to it on every surface (collections, the
   * generated REST and MCP). On PostgreSQL the database's row-level security
   * is the enforcement and this keeps the engine's own writes and filters in
   * step with it. On SQLite an app's own models carry no tenant; the scope is
   * there for the shipped models an app turns on, whose code refuses to post
   * without one and stamps what it writes.
   */
  private async tenantScope<T>(fn: () => Promise<T>): Promise<T> {
    const tenancy = await import('@happyvertical/smrt-tenancy');
    if (!tenancy.isTenancyEnabled()) tenancy.enableTenancy();
    return tenancy.withTenant({ tenantId: this.tenantId }, fn);
  }

  /**
   * Open app.db, register the definition, and bring the tables up to it: the
   * migration's steps (if any) and then the additive changes, all in one
   * transaction. A failure leaves app.db exactly as it was.
   */
  async boot(
    migration?: Migration,
    readOnly = false,
    validateOnly = false,
  ): Promise<BootResult> {
    if (validateOnly) {
      await this.register();
      for (const report of Object.values(this.def.reports ?? {}))
        await compileReport(this.def, report.spec, this.reportTenant());
      return { statements: [], snapshot: null };
    }
    // The host already prepared the private Windows SQLite tree before boot.
    if (this.database.kind !== 'sqlite' || !useWindowsBuiltinSqlite())
      mkdirSync(join(this.dataDir, 'snapshots'), { recursive: true });
    this.readOnlyBoot = readOnly;
    if (this.database.kind === 'sqlite') {
      this.sqliteDb = await openAppDatabase(this.dataDir);
      return this.tenantScope(() => this.bootOn(migration, readOnly));
    }
    // PostgreSQL and PGlite: the host's broker holds the connection. Boot is
    // the operation the host registered before the thread started.
    this.brokered = await openBrokered(this.database);
    return this.brokered.run(BOOT_OP, 'owner', () =>
      this.tenantScope(() => this.bootOn(migration, readOnly)),
    );
  }

  /** Boot on an open database (inside the boot operation when brokered). */
  private async bootOn(
    migration: Migration | undefined,
    readOnly: boolean,
  ): Promise<BootResult> {
    await this.register();
    for (const report of Object.values(this.def.reports ?? {}))
      await compileReport(this.def, report.spec, this.reportTenant());
    if (readOnly) {
      await this.warmCollections();
      return { statements: [], snapshot: null };
    }
    const ledgerDialect =
      this.database.kind === 'sqlite' ? 'sqlite' : 'postgres';
    const existingDocumentLedger = await documentLedgerPresent(
      this.db,
      ledgerDialect,
    );
    if (
      !existingDocumentLedger &&
      (this.def.transactions ?? []).some(
        ({ kind }) => kind === 'invoice' || kind === 'purchase-order',
      )
    )
      await this.tx((tx) => prepareDocumentIssuance(tx));
    if (existingDocumentLedger) await this.verifyDocumentDefinition();
    const sale = this.def.salePosting;
    if (sale && this.database.kind !== 'sqlite')
      throw new AppError('Sale posting is available only in a local app.');
    const previousSale =
      this.database.kind === 'sqlite'
        ? await this.storedSalePosting()
        : undefined;
    const changedSale =
      saleDefinitionKey(previousSale) !== saleDefinitionKey(sale);
    // Undo (a downward migration) restores what the app already held, so it
    // is exempt (engine.md, per-app caps); only forward changes are held.
    if (this.caps && migration?.direction !== 'down')
      this.caps.checkModels(
        Object.keys(this.def.models).length,
        await this.storedModelCount(),
      );
    const steps = migration?.steps ?? [];
    const seedStep = steps.find(
      (step) => step.op === 'initializeWorkbookSalePosting',
    );
    const initialHistory =
      migration?.direction === 'up' ? seedStep?.seed : undefined;
    if (
      migration?.direction === 'up' &&
      seedStep &&
      (!initialHistory || previousSale || !sale || steps.length !== 1)
    )
      throw new AppError('Invalid workbook sale initialization.');
    const prepareSaleChange = async (tx: Handle) => {
      if (!previousSale || !changedSale) return;
      // Acquire the SQLite write lock before checking for a posted result.
      await syncSaleGuards(tx, undefined, previousSale);
      if (migration?.direction === 'down' && migration.reverse && seedStep) {
        await this.validateWorkbookSaleSeed(tx, previousSale, seedStep.seed);
      } else if (await hasStoredSaleResult(tx, previousSale))
        throw new AppError(
          'The sale posting setup cannot change after a sale is posted.',
        );
    };
    const finishSaleChange = async (tx: Handle) => {
      if (!changedSale) return;
      if (sale) {
        if (initialHistory)
          await this.validateWorkbookSaleSeed(tx, sale, initialHistory);
        else if (await hasStoredSaleResult(tx, sale))
          throw new AppError(
            'Sale posting needs empty gross and request fields.',
          );
      }
      await syncSaleGuards(tx, sale);
    };
    if (!steps.length) await this.checkColumns(this.db);
    // With steps the tables change first; planning happens inside the transaction.
    const needed =
      steps.length > 0 || (await this.plan(this.db, false)).length > 0;
    const statements: string[] = [];
    let snapshot: string | null = null;
    if (needed) {
      snapshot = await this.snapshot(
        steps.length
          ? `migrate-v${migration?.version}-${migration?.direction}`
          : 'schema',
      );
      await this.tx(async (tx: Handle) =>
        withCallerOwnedDatabaseTransaction(tx, async () => {
          await prepareSaleChange(tx);
          await this.backfillTenant(tx);
          await tx.query(this.dialect.archiveTableDDL);
          if (
            steps.every(
              (s) =>
                s.op === 'loadRecords' ||
                s.op === 'extractModel' ||
                s.op === 'mergeRecords',
            )
          )
            statements.push(...(await this.plan(tx, true)));
          await tx.query(
            'CREATE INDEX IF NOT EXISTS _archive_lookup ON _archive (version, tbl, col, record_id)',
          );
          const ordered =
            migration?.direction === 'down' ? [...steps].reverse() : steps;
          // Steps that put records in (a load, an extract, a merge) are held
          // to the row caps: counted before and after, in this transaction.
          const grows =
            this.caps?.rowsCapped &&
            migration?.direction === 'up' &&
            steps.some((s) =>
              [
                'loadRecords',
                'extractModel',
                'mergeRecords',
                'appendWorkbookSales',
              ].includes(s.op),
            );
          const before = grows ? await this.caps?.counts(tx, true) : undefined;
          for (const step of ordered) {
            const run = () => this.runStep(tx, step, migration as Migration);
            const rewrite =
              previousSale &&
              !changedSale &&
              (step.op === 'convertColumn' ||
                step.op === 'calculation' ||
                (step.op === 'dropColumn' && migration?.direction === 'down'));
            const sql = rewrite
              ? await rewriteSaleSchemaField(
                  tx,
                  previousSale,
                  step.table,
                  step.column,
                  run,
                )
              : await run();
            statements.push(...sql);
          }
          if (before) await this.caps?.checkGrowth(before, tx);
          await this.checkColumns(tx);
          statements.push(...(await this.plan(tx, true)));
          await finishSaleChange(tx);
          await this.applyPolicies(tx, true);
        }),
      );
    }
    await this.applyPolicies(this.db, false);
    if (existingDocumentLedger) await this.restorePersistedIssuedStatus();
    await this.db.query(
      `CREATE TABLE IF NOT EXISTS _app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
    );
    // Who ran which package operation: kept from the first boot with one on.
    if (
      this.def.recipes.some((r) => RECIPES[r]?.package) &&
      !(await packageOperationsPresent(this.db, ledgerDialect))
    )
      for (const statement of this.dialect.packageOperationsDDL)
        await this.db.query(statement);
    await prepareOfficialBusinessIdentity(this.db);
    if (changedSale && !needed)
      await this.tx(async (tx) => {
        await prepareSaleChange(tx);
        await finishSaleChange(tx);
      });
    for (const [k, v] of [
      ['version', String(this.version)],
      ['definition', JSON.stringify(this.def)],
    ])
      await this.db
        .execute`INSERT INTO _app_meta (key, value) VALUES (${k}, ${v}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
    // #5486: on a claimed host this is the boot operation's own transaction
    // (the migration's steps and the version above ride in it), so `applied`
    // commits with them or not at all.
    if (migration?.intent) {
      if (migration.reverse) {
        await this.db.execute`DELETE FROM _app_meta WHERE key = 'applied'`;
        await this.db
          .execute`INSERT INTO _app_meta (key, value) VALUES ('reversed', ${migration.intent}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
      } else
        await this.db
          .execute`INSERT INTO _app_meta (key, value) VALUES ('applied', ${migration.intent}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
    }
    await this.warmCollections();
    return {
      statements,
      snapshot,
      ...(this.skipped ? { skipped: this.skipped } : {}),
    };
  }

  private async storedSalePosting() {
    if (!(await this.tableExists(this.db, '_app_meta'))) return undefined;
    const result = await this.db.query(
      "SELECT value FROM _app_meta WHERE key = 'definition'",
    );
    const json = result.rows[0]?.value;
    return typeof json === 'string'
      ? (JSON.parse(json) as AppDefinition).salePosting
      : undefined;
  }

  /**
   * PostgreSQL: row-level security and its policies on every table of the
   * app's models, in the caller's transaction. `changed`: tables were just
   * created or altered, so regenerate; otherwise only when the schema's stored
   * digest differs (a table that predates this, or a copy under a new schema).
   */
  private async verifyDocumentDefinition() {
    const scope = this.documentScope();
    if (!(await hasDocumentIssuanceHistory(this.db, scope))) return;
    if (!(await this.tableExists(this.db, '_app_meta'))) return;
    const { rows } = await this.db.query(
      "SELECT value FROM _app_meta WHERE key = 'definition'",
    );
    const previous =
      typeof rows[0]?.value === 'string'
        ? (JSON.parse(rows[0].value) as AppDefinition)
        : undefined;
    if (!previous) return;
    const changed = (previous.transactions ?? []).flatMap((binding) => {
      if (binding.kind !== 'invoice' && binding.kind !== 'purchase-order')
        return [];
      const next = this.def.transactions?.find(
        ({ model }) => model === binding.model,
      );
      if (
        JSON.stringify(binding) === JSON.stringify(next) &&
        Object.hasOwn(this.def.models, binding.model) &&
        Object.hasOwn(this.def.models, binding.lines.model)
      )
        return [];
      return [binding.model, binding.lines.model];
    });
    if (changed.length)
      await this.tx(async (tx) => {
        await lockDocumentIssuance(tx, scope);
        await assertDocumentModelsMutable(tx, scope, changed);
      });
  }

  /** PostgreSQL: give tables that predate their tenant column the app's tenant. */
  private async backfillTenant(h: Handle): Promise<void> {
    if (this.database.kind === 'sqlite') return;
    await backfillTenantColumn(h, {
      schema: this.database.schema,
      tenantId: this.tenantId,
      tables: Object.entries(this.def.models).map(([m, md]) => tableFor(m, md)),
    });
  }

  /**
   * SQLite: rows of the shipped tables an app's recipes bring that do not
   * carry the app's tenant belong to the app all the same, as on PostgreSQL
   * (`fillNullTenants`): nobody else's rows live in its file. They carry none
   * when written before every operation ran in the app's tenant or restored
   * from a backup (which never names a tenant), and another's when an older
   * backup of a hosted app brought it along. Without the app's own, a read in
   * its tenant would no longer find them. A guarded update per table, at
   * every boot.
   */
  private async adoptUntenantedRows(h: Handle): Promise<void> {
    const tables = new Set([
      ...this.def.recipes.flatMap((r) =>
        (RECIPES[r]?.tables ?? []).flatMap((qn) => {
          const t = ObjectRegistry.getSchema(qn)?.tableName;
          return t ? [t] : [];
        }),
      ),
      // The engine's own package tables, where the file has them: a restore
      // stamps them like the package's tables.
      PACKAGE_OPERATIONS_TABLE,
      PACKAGE_BINDINGS_TABLE,
    ]);
    for (const table of tables) {
      const columns = await tableColumns(h, table);
      if (!columns.some((c) => c.name === 'tenant_id')) continue;
      await h.query(
        `UPDATE ${q(table)} SET tenant_id = ? WHERE tenant_id IS NULL OR tenant_id <> ?`,
        [this.tenantId, this.tenantId],
      );
    }
  }

  private async applyPolicies(h: Handle, changed: boolean): Promise<void> {
    if (this.database.kind === 'sqlite') return this.adoptUntenantedRows(h);
    // The app's models and the shipped tables its recipes bring (profile types
    // among them): core's tenancy is on now, so a row with no tenant would stop
    // being found and be made again under the app's.
    const tables = [
      ...Object.entries(this.def.models).map(([m, md]) => tableFor(m, md)),
      ...this.def.recipes.flatMap((r) =>
        (RECIPES[r]?.tables ?? []).flatMap((qn) => {
          const t = ObjectRegistry.getSchema(qn)?.tableName;
          return t ? [t] : [];
        }),
      ),
    ];
    await fillNullTenants(h, {
      schema: this.database.schema,
      tenantId: this.tenantId,
      tables,
    });
    // A package's tables that no app model stands for: the owner's alone.
    const modelled = new Set(
      Object.entries(this.def.models).map(([m, md]) => tableFor(m, md)),
    );
    const kept: string[] = [];
    for (const r of this.def.recipes) {
      if (!RECIPES[r]?.package) continue;
      for (const qn of RECIPES[r].tables) {
        const table = ObjectRegistry.getSchema(qn)?.tableName;
        if (!table || modelled.has(table) || kept.includes(table)) continue;
        const columns = await tableColumns(h, table);
        if (columns.some((c) => c.name === 'tenant_id')) kept.push(table);
      }
    }
    await applyRuntimeModelPolicies(h, {
      schema: this.database.schema,
      packageName: USER_PKG,
      force: changed,
      kept: { tables: kept, slug: OWNER_SLUG },
      models: Object.entries(this.def.models).map(([model, md]) => {
        const t = tableFor(model, md);
        return {
          className: classNameFor(model, md),
          table: t,
          slugs: {
            select: [`${t}.list`, `${t}.get`],
            insert: [`${t}.create`],
            update: [`${t}.update`],
            delete: [`${t}.delete`],
          },
        };
      }),
    });
  }

  /**
   * Core creates its framework system tables the first time a collection is
   * used on a handle, and then remembers that it did. Do that outside any
   * user operation:
   * - brokered: at boot (the schema owner's role), because a user operation
   *   runs as the runtime role and may not create anything;
   * - SQLite (`always`): before the first operation of a worker whose app
   *   has a package on ({@link readyCoreTables}).
   */
  private async warmCollections(always = false): Promise<void> {
    if (!this.brokered && !always) return;
    const first = [
      ...this.def.recipes.flatMap((r) => RECIPES[r]?.tables ?? []),
      ...Object.keys(this.def.models).map((m) => this.qualified(m)),
    ][0];
    if (!first) return;
    const collection = await ObjectRegistry.getCollection(first, {
      db: this.db,
    });
    await collection.list({ limit: 1 });
  }

  // ---------- registry and tables ----------

  /** Register the definition's models in this (fresh) registry. */
  /**
   * What every new row carries on PostgreSQL: its tenant, which the table's
   * row-level-security policies compare with the caller's. Nothing on SQLite
   * (one tenant, no policies).
   */
  tenantStamp(): Row {
    return this.database.kind === 'sqlite' ? {} : { tenantId: this.tenantId };
  }

  private async register() {
    // People is written into the engine (a literal import, so the worker
    // bundle carries it). Every other recipe names its package's modules, and
    // only the ones this app has on are loaded.
    if (this.def.recipes.some((r) => !RECIPES[r]?.package))
      await import('@happyvertical/smrt-profiles');
    for (const url of this.packageModules()) await importPackageModule(url);
    for (const [model, md] of Object.entries(this.def.models)) {
      const rt = this;
      const methods: Record<
        string,
        (this: { id?: string }, p?: Row) => unknown
      > = {};
      // A method named like a member the framework itself calls (`initialize`,
      // `validateBeforeSave`, ...) would replace it and run sandbox code on
      // every record load or save, outside any run-time entitlement check
      // (#5194). A CRUD action name (`list`, ...) is the same: it must not take
      // over the model's own tool. It stays runnable through `runMethod`.
      const parentClass = recipeModelFor(model, md)?.parent;
      const inherited = (name: string) =>
        reservedMethodReason(name, parentClass) !== null;
      for (const name of Object.keys(md.methods ?? {}))
        if (!inherited(name))
          methods[name] = function (this: { id?: string }, params?: Row) {
            return rt.runMethod(model, name, this.id ?? null, params ?? {});
          };
      const runtimeModel = toRuntimeModel(model, md, {
        tenantScoped: this.database.kind !== 'sqlite',
      });
      // Such a method also gets no generated tool or route: the dispatcher
      // would call the framework member of that name with the caller's
      // arguments instead of the app's code.
      for (const name of Object.keys(runtimeModel.methods ?? {}))
        if (inherited(name)) delete runtimeModel.methods?.[name];
      registerRuntimeModel(runtimeModel, {
        methods: methods as never,
      });
      // The app uses only its subclass: close the shipped parent's generated
      // surfaces so its tools do not duplicate the subclass's.
      // A replaced model has no second set of tools to close: the app model
      // stands in its place.
      const shipped = recipeModelFor(model, md);
      if (shipped && !shipped.replaces)
        ObjectRegistry.registerOverride(shipped.parent, {
          api: false,
          mcp: false,
        });
    }
  }

  /** The modules of the package recipes this app has on, each once, in order. */
  private packageModules(): string[] {
    return [
      ...new Set(this.def.recipes.flatMap((r) => RECIPES[r]?.modules ?? [])),
    ];
  }

  private qualified(model: string) {
    return `${USER_PKG}:${classNameFor(model, this.def.models[model])}`;
  }

  /**
   * Statements that bring tables up to the registered models, reading
   * through `h`. With `run`, each model's statements execute before the next
   * is planned (the subclass of a shipped model plans against its parent's
   * table). Shipped tables come first.
   */
  private async plan(h: Handle, run: boolean): Promise<string[]> {
    const qualifieds = [
      ...this.def.recipes.flatMap((r) => RECIPES[r]?.tables ?? []),
      ...Object.keys(this.def.models).map((m) => this.qualified(m)),
    ];
    // A subclass plans after the shipped parent it extends.
    const out: string[] = [];
    for (const qn of qualifieds) {
      const statements = await planRuntimeModelDDL(
        qn,
        this.dialect.ddlEngine,
        (t) => this.existingColumns(h, t),
      );
      if (run) for (const s of statements) await h.query(s);
      out.push(...statements);
      if (!run && statements.length) break; // enough to know there is work
    }
    const sale = this.def.salePosting?.sale;
    if (sale && (run || !out.length)) {
      const table = tableFor(sale.model);
      const request = snake(sale.request);
      // The request fingerprint is stored even when the model hides it.
      if (!(await this.existingColumns(h, table))?.includes(request)) {
        const sql = `ALTER TABLE ${q(table)} ADD COLUMN ${q(request)} TEXT`;
        if (run) await h.query(sql);
        out.push(sql);
      }
    }
    return out;
  }

  /**
   * A transaction whose handle can introspect tables (`getTableSchema`), which
   * a PostgreSQL transaction handle only offers when asked.
   */
  private tx<T>(fn: (tx: Handle) => Promise<T>): Promise<T> {
    // SQLite's `transaction` takes an internal lock as its second argument:
    // only a database that has transaction options gets any.
    const options = this.dialect.transactionOptions;
    return options ? this.db.transaction(fn, options) : this.db.transaction(fn);
  }

  private async existingColumns(
    h: Handle,
    table: string,
  ): Promise<string[] | null> {
    const columns = await tableColumns(h, table);
    return columns.length ? columns.map((c) => c.name) : null;
  }

  /** A column that exists with another storage family than its field wants: refuse. */
  private async checkColumns(h: Handle) {
    for (const [model, md] of Object.entries(this.def.models)) {
      const table = tableFor(model, md);
      const have = await this.columnTypes(h, table);
      if (!have.size) continue;
      for (const [f, fd] of Object.entries(visible(md.fields))) {
        const col = have.get(snake(f));
        if (
          col &&
          this.dialect.storageFamily(col) !==
            this.dialect.storageFamily(this.dialect.columnType(fd.type))
        )
          throw new AppError(
            `${table}.${snake(f)} already holds ${col} data; remove that field or change its type instead`,
          );
      }
    }
  }

  private async columnTypes(
    h: Handle,
    t: string,
  ): Promise<Map<string, string>> {
    return new Map((await tableColumns(h, t)).map((c) => [c.name, c.type]));
  }

  private tableExists(h: Handle, t: string): Promise<boolean> {
    return h.tableExists(t);
  }

  /** A terminal import bind only reads and verifies history, then boot installs its guards. */
  private async validateWorkbookSaleSeed(
    tx: Handle,
    binding: SalePostingDef,
    seed: WorkbookSaleSeed,
  ): Promise<void> {
    const badSeed = () =>
      new AppError(
        'The historical sales do not match the verified workbook import.',
      );
    const { sourceDigest, sales, lines } = seed;
    if (
      typeof sourceDigest !== 'string' ||
      !/^[0-9a-f]{64}$/.test(sourceDigest) ||
      !Number.isSafeInteger(sales) ||
      !Number.isSafeInteger(lines) ||
      sales < 1 ||
      lines < sales ||
      lines >= Number.MAX_SAFE_INTEGER
    )
      throw badSeed();
    const { sale, line } = binding;
    const lineage = [
      WORKBOOK_ROW,
      WORKBOOK_LOOKUP,
      WORKBOOK_SOURCE_DIGEST,
      WORKBOOK_SOURCE_SHEET,
    ]
      .map((field) => q(snake(field)))
      .join(', ');
    const salesRows: Row[] = (
      await tx.query(
        `SELECT id, ${q(snake(sale.gross))} AS gross, ${q(snake(sale.request))} AS fingerprint,
          ${lineage} FROM ${q(tableFor(sale.model, this.def.models[sale.model]))} LIMIT ?`,
        [sales + 1],
      )
    ).rows;
    const lineRows: Row[] = (
      await tx.query(
        `SELECT id, ${q(snake(line.sale))} AS sale_id, ${lineage}
          FROM ${q(tableFor(line.model, this.def.models[line.model]))} LIMIT ?`,
        [lines + 1],
      )
    ).rows;
    if (salesRows.length !== sales || lineRows.length !== lines)
      throw badSeed();
    for (const rows of [salesRows, lineRows]) {
      const lookups = new Set<string>();
      for (const row of rows) {
        const digest = row[snake(WORKBOOK_SOURCE_DIGEST)];
        const sheet = row[snake(WORKBOOK_SOURCE_SHEET)];
        const number = row[snake(WORKBOOK_ROW)];
        const lookup = JSON.stringify([digest, sheet, number]);
        if (
          digest !== sourceDigest ||
          typeof sheet !== 'string' ||
          !sheet.trim() ||
          typeof number !== 'number' ||
          !Number.isSafeInteger(number) ||
          number < 1 ||
          row[snake(WORKBOOK_LOOKUP)] !== lookup ||
          lookups.has(lookup)
        )
          throw badSeed();
        lookups.add(lookup);
      }
    }
    const saleIds = new Set(salesRows.map((row) => row.id));
    if (
      salesRows.some((row) => row.gross === null || row.fingerprint !== null) ||
      lineRows.some((row) => !saleIds.has(row.sale_id))
    )
      throw badSeed();
    await validateRestoredSales(tx, binding);
  }

  // ---------- migration steps ----------

  /** Run one step up or down inside the boot transaction; returns what it did. */
  private async runStep(
    tx: Handle,
    step: Step,
    m: Migration,
  ): Promise<string[]> {
    const done: string[] = [];
    const exec = async (sql: string, params: unknown[] = []) => {
      await tx.query(sql, params);
      done.push(sql);
    };
    const now = new Date().toISOString();
    const up = m.direction === 'up';
    const models = new Set<string>();
    if (
      step.op === 'loadRecords' ||
      step.op === 'mergeRecords' ||
      step.op === 'extractModel'
    )
      models.add(step.command.model);
    if (step.op === 'extractModel') models.add(step.command.into);
    if (step.op === 'mergeRecords')
      for (const [name, def] of Object.entries(this.def.models))
        if (
          Object.values(def.fields).some(
            (field) => field.ref === step.command.model,
          )
        )
          models.add(name);
    if ('table' in step)
      for (const [name, def] of Object.entries(this.def.models))
        if (tableFor(name, def) === step.table) models.add(name);
    await this.lockTransactionMutations(tx, models);
    await this.guardOpaqueDocumentMutations(tx, models);
    if (
      (step.op === 'mergeRecords' || step.op === 'extractModel') &&
      [...models].some(
        (model) => transactionLineParents(this.def, model).length,
      )
    )
      throw new EngineError(
        'Write transaction lines with their exact parent.',
        'refused',
      );
    switch (step.op) {
      case 'appendWorkbookSales':
        if (this.database.kind !== 'sqlite')
          throw new AppError(
            'Workbook sales refresh is available only in a local app.',
          );
        await runWorkbookSalesAppend(tx, this.def, step.seed, up);
        done.push(`-- ${up ? 'append' : 'undo'} workbook sales refresh`);
        break;
      case 'initializeWorkbookSalePosting':
        // Guard installation verifies this marker after schema planning.
        break;
      case 'mergeRecords':
        if (up) await applyMerge(this.def, tx, step.command, m.version);
        else
          this.skipped += (
            await undoMerge(this.def, tx, step.command, m.version)
          ).skipped;
        done.push(`-- ${up ? 'merge' : 'undo merge'} records`);
        break;
      case 'extractModel':
        if (up)
          await applyExtract(
            this.def,
            tx,
            step.command,
            step.from,
            m.version,
            step.seed,
            this.tenantStamp(),
          );
        else await undoExtract(this.def, tx, step.command, m.version);
        done.push(`-- ${up ? 'extract' : 'undo extract'} model`);
        break;
      case 'loadRecords': {
        const model = step.command.model;
        const parents = transactionLineParents(this.def, model);
        const checked = new Set<string>();
        // The owner-approved structural change runs in the private boot lane.
        // Ordinary worker calls always keep the initiating actor.
        const principal = mintSystemPrincipal(this.tenantId);
        const parentFields = (row: Row | undefined | null) =>
          row
            ? Object.fromEntries(
                parents.map(({ field }) => [field, row[snake(field)]]),
              )
            : undefined;
        if (up)
          await applyLoad(
            this.def,
            tx,
            step.command,
            m.version,
            step.seed,
            recipeModelFor(
              step.command.model,
              this.def.models[step.command.model],
            )?.personType
              ? { typeId: await this.personType(tx), ...this.tenantStamp() }
              : this.tenantStamp(),
            step.maxUpdates,
            parents.length
              ? (before, data) =>
                  this.guardTransactionParents(
                    tx,
                    parents,
                    parentFields(before),
                    data,
                    checked,
                    principal,
                  )
              : undefined,
          );
        else {
          await assertCanUndoRows(this.def, tx, m.version);
          await undoRows(this.def, tx, m.version, {
            checkWrite: parents.length
              ? (_, before, after) =>
                  this.guardTransactionParents(
                    tx,
                    parents,
                    parentFields(before),
                    parentFields(after),
                    checked,
                    principal,
                  )
              : undefined,
          });
        }
        done.push(`-- ${up ? 'load' : 'undo load'} records`);
        break;
      }
      case 'calculation': {
        const clearing =
          !!step.from?.calculated && !!step.to && !step.to.calculated;
        if (!up && clearing) {
          await this.assertCalculationUndo(tx, step, m.version);
        }
        if (up && clearing) {
          // Serialize in JavaScript: SQLite's REAL-to-TEXT affinity conversion
          // rounds doubles, so SQL INSERT ... SELECT into value TEXT loses bits.
          const values = (
            await tx.query(
              `SELECT id, ${q(step.column)} AS value FROM ${q(step.table)}`,
            )
          ).rows;
          for (const row of values)
            await exec(
              'INSERT INTO _archive (version, tbl, col, record_id, value, created_at) VALUES (?, ?, ?, ?, ?, ?)',
              [
                m.version,
                step.table,
                step.column,
                row.id,
                typeof row.value === 'number'
                  ? JSON.stringify(row.value)
                  : row.value,
                now,
              ],
            );
        } else if (up && step.from && !step.from.calculated)
          await exec(
            `INSERT INTO _archive (version, tbl, col, record_id, value, created_at) SELECT CAST(? AS INTEGER), ?, ?, ${this.dialect.asText('id')}, ${q(step.column)}, ? FROM ${q(step.table)}`,
            [m.version, step.table, step.column, now],
          );
        if ((await this.columnTypes(tx, step.table)).has(step.column))
          await exec(
            `ALTER TABLE ${q(step.table)} DROP COLUMN ${q(step.column)}`,
          );
        if (up && clearing) {
          await exec(
            `ALTER TABLE ${q(step.table)} ADD COLUMN ${q(step.column)} ${this.dialect.columnType((step.to ?? (step.from as FieldDef)).type)}`,
          );
          await exec(
            `UPDATE ${q(step.table)} SET ${q(step.column)} = ${this.dialect.fromText(`(SELECT value FROM _archive a WHERE a.version = ? AND a.tbl = ? AND a.col = ? AND a.record_id = ${this.dialect.asText(`${q(step.table)}.id`)})`, (step.to ?? (step.from as FieldDef)).type)}`,
            [m.version, step.table, step.column],
          );
        }
        if (!up && clearing)
          await exec(
            'DELETE FROM _archive WHERE version = ? AND tbl = ? AND col = ?',
            [m.version, step.table, step.column],
          );
        if (!up && step.from && !step.from.calculated) {
          await exec(
            `ALTER TABLE ${q(step.table)} ADD COLUMN ${q(step.column)} ${this.dialect.columnType(step.from.type)}`,
          );
          await exec(
            `UPDATE ${q(step.table)} SET ${q(step.column)} = ${this.dialect.fromText(`(SELECT value FROM _archive a WHERE a.version = ? AND a.tbl = ? AND a.col = ? AND a.record_id = ${this.dialect.asText(`${q(step.table)}.id`)})`, step.from.type)}`,
            [m.version, step.table, step.column],
          );
          await exec(
            'DELETE FROM _archive WHERE version = ? AND tbl = ? AND col = ?',
            [m.version, step.table, step.column],
          );
        }
        break;
      }
      case 'renameColumn':
        await exec(
          `ALTER TABLE ${q(step.table)} RENAME COLUMN ${q(up ? step.from : step.to)} TO ${q(up ? step.to : step.from)}`,
        );
        break;
      case 'archiveTable':
        // Undoing a removal puts the archived table back. A model that was
        // defined again since leaves an EMPTY table of that name (undoing a
        // define keeps its table): drop it so the original, with its rows,
        // can return. A table with rows is never dropped; the rename then
        // fails and says so.
        if (
          !up &&
          (await this.tableExists(tx, step.table)) &&
          (await tx.query(`SELECT 1 FROM ${q(step.table)} LIMIT 1`)).rows
            .length === 0
        )
          await exec(`DROP TABLE ${q(step.table)}`);
        await exec(
          `ALTER TABLE ${q(up ? step.table : step.archivedAs)} RENAME TO ${q(up ? step.archivedAs : step.table)}`,
        );
        break;
      case 'dropColumn':
        if (up) {
          if (!(await this.columnTypes(tx, step.table)).has(step.column)) break;
          await exec(
            `INSERT INTO _archive (version, tbl, col, record_id, value, created_at) SELECT CAST(? AS INTEGER), ?, ?, ${this.dialect.asText(q(step.key))}, ${q(step.column)}, ? FROM ${q(step.table)} WHERE ${this.dialect.nonEmpty(q(step.column))}`,
            [m.version, step.table, step.column, now],
          );
          await exec(
            `ALTER TABLE ${q(step.table)} DROP COLUMN ${q(step.column)}`,
          );
        } else {
          // Undoing an add keeps its column, so a field added again after the
          // removal is still there: put the archived values back into it.
          if (!(await this.columnTypes(tx, step.table)).has(step.column))
            await exec(
              `ALTER TABLE ${q(step.table)} ADD COLUMN ${q(step.column)} ${this.dialect.columnType(step.type)}`,
            );
          await exec(
            `UPDATE ${q(step.table)} SET ${q(step.column)} = ${this.dialect.fromText(`(SELECT value FROM _archive a WHERE a.version = ? AND a.tbl = ? AND a.col = ? AND a.record_id = ${this.dialect.asText(`${q(step.table)}.${q(step.key)}`)})`, step.type)}`,
            [m.version, step.table, step.column],
          );
          await exec(
            `DELETE FROM _archive WHERE version = ? AND tbl = ? AND col = ?`,
            [m.version, step.table, step.column],
          );
        }
        break;
      case 'convertColumn': {
        const target = up ? step.to : step.from;
        const tmp = `${step.column}__new`;
        const rows = (
          await tx.query(
            `SELECT ${q(step.key)} AS k, ${q(step.column)} AS v FROM ${q(step.table)}`,
          )
        ).rows;
        const archived = new Map<string, unknown>();
        if (up) {
          await exec(
            `INSERT INTO _archive (version, tbl, col, record_id, value, created_at) SELECT CAST(? AS INTEGER), ?, ?, ${this.dialect.asText(q(step.key))}, ${q(step.column)}, ? FROM ${q(step.table)} WHERE ${q(step.column)} IS NOT NULL`,
            [m.version, step.table, step.column, now],
          );
        } else {
          for (const r of (
            await tx.query(
              `SELECT record_id, value FROM _archive WHERE version = ? AND tbl = ? AND col = ?`,
              [m.version, step.table, step.column],
            )
          ).rows)
            archived.set(String(r.record_id), r.value);
        }
        await exec(
          `ALTER TABLE ${q(step.table)} ADD COLUMN ${q(tmp)} ${this.dialect.columnType(target.type)}`,
        );
        for (const r of rows) {
          // Going back, a row's original value wins; rows made since are converted back.
          const value =
            !up && archived.has(String(r.k))
              ? archived.get(String(r.k))
              : convertValue(r.v, target).value;
          await tx.query(
            `UPDATE ${q(step.table)} SET ${q(tmp)} = ? WHERE ${q(step.key)} = ?`,
            [value, r.k],
          );
        }
        done.push(`-- converted ${rows.length} values to ${target.type}`);
        await exec(
          `ALTER TABLE ${q(step.table)} DROP COLUMN ${q(step.column)}`,
        );
        await exec(
          `ALTER TABLE ${q(step.table)} RENAME COLUMN ${q(tmp)} TO ${q(step.column)}`,
        );
        if (!up)
          await exec(
            `DELETE FROM _archive WHERE version = ? AND tbl = ? AND col = ?`,
            [m.version, step.table, step.column],
          );
        break;
      }
    }
    return done;
  }

  // ---------- previews and archives ----------

  /** What a type change would do to existing values, without changing anything. */
  async columnInfo(table: string, column: string) {
    const col = (await tableColumns(this.db, table)).find(
      (c) => c.name === column,
    );
    return col ? { type: col.type, generated: col.generated } : null;
  }

  async previewMerge(cmd: MergeRecordsCommand) {
    return this.tx(
      async (tx: Handle) => (await prepareMerge(this.def, tx, cmd)).preview,
    );
  }

  async previewExtract(cmd: ExtractModelCommand) {
    return this.tx(
      async (tx: Handle) => (await prepareExtract(this.def, tx, cmd)).preview,
    );
  }

  async previewLoad(cmd: LoadRecordsCommand) {
    return this.tx(
      async (tx: Handle) => (await prepareLoad(this.def, tx, cmd)).preview,
    );
  }

  async previewConversion(
    table: string,
    key: string,
    column: string,
    to: FieldDef,
  ) {
    const rows = (
      await this.db.query(
        `SELECT ${q(key)} AS k, ${q(column)} AS v FROM ${q(table)}`,
      )
    ).rows as Row[];
    const failing = rows.filter(
      (r) => r.v !== null && !convertValue(r.v, to).ok,
    );
    const withValue = rows.filter((r) => r.v !== null).length;
    return {
      rows: rows.length,
      withValue,
      convertible: withValue - failing.length,
      failing: failing.slice(0, 10).map((r) => ({ id: r.k, value: r.v })),
      failingCount: failing.length,
    };
  }

  /** How many non-empty values a column holds (for a removal preview). */
  async countValues(table: string, column: string) {
    if (!(await this.columnTypes(this.db, table)).has(column)) return 0;
    const r = await this.db.query(
      `SELECT COUNT(*) AS n FROM ${q(table)} WHERE ${this.dialect.nonEmpty(q(column))}`,
    );
    return Number(r.rows[0].n);
  }

  async countRows(table: string) {
    return this.countRowsIn(this.db, table);
  }

  private async countRowsIn(h: Handle, table: string) {
    if (!(await this.tableExists(h, table))) return 0;
    const r = await h.query(`SELECT COUNT(*) AS n FROM ${q(table)}`);
    return Number(r.rows[0].n);
  }

  /** Models of the definition stored before this boot (0 for a new app). */
  private async storedModelCount(): Promise<number> {
    if (!(await this.tableExists(this.db, '_app_meta'))) return 0;
    const r = await this.db.query(
      `SELECT value FROM _app_meta WHERE key = 'definition'`,
    );
    if (!r.rows.length) return 0;
    try {
      return Object.keys(JSON.parse(String(r.rows[0].value)).models ?? {})
        .length;
    } catch {
      return 0;
    }
  }

  /** How many archived values and tables the given versions hold. */
  async countArchives(versions: number[], tables: string[]) {
    let values = 0;
    if (await this.tableExists(this.db, '_archive'))
      for (const v of versions)
        values += Number(
          (
            await this.db.query(
              `SELECT COUNT(*) AS n FROM _archive WHERE version = ?`,
              [v],
            )
          ).rows[0].n,
        );
    return { values, tables: tables.length };
  }

  private async assertCalculationUndo(
    db: Handle,
    step: Extract<Step, { op: 'calculation' }>,
    version: number,
  ) {
    const conflict = await db.query(
      `SELECT 1 FROM ${q(step.table)} t LEFT JOIN _archive a ON a.version = ? AND a.tbl = ? AND a.col = ? AND a.record_id = ${this.dialect.asText('t.id')} WHERE ${this.dialect.isDistinct(`t.${q(step.column)}`, this.dialect.castTo('a.value', (step.to ?? (step.from as FieldDef)).type))} LIMIT 1`,
      [version, step.table, step.column],
    );
    if (conflict.rows.length)
      throw new AppError(
        `Cannot undo clearing ${step.table}.${step.column}: writable values changed since clearing; restoring the calculation would discard those edits`,
      );
  }

  /** Read-only reuse of the guards run again in the atomic down migration. */
  async previewUndo(
    version: number,
    steps: Step[],
    definition: AppDefinition = this.def,
  ) {
    try {
      for (const step of steps) {
        if (step.op === 'loadRecords') {
          await assertCanUndoRows(definition, this.db, version);
          await undoRows(definition, this.db, version, { previewOnly: true });
        } else if (step.op === 'extractModel') {
          await undoExtract(definition, this.db, step.command, version, true);
        } else if (step.op === 'mergeRecords') {
          await undoRows(definition, this.db, version, {
            previewOnly: true,
            skipDeletedReferrers: {
              model: step.command.model,
              keep: step.command.keep,
            },
          });
        } else if (
          step.op === 'calculation' &&
          step.from?.calculated &&
          step.to &&
          !step.to.calculated
        ) {
          await this.assertCalculationUndo(this.db, step, version);
        }
      }
      return {};
    } catch (error) {
      if (error instanceof AppError) return { refusal: error.message };
      throw error;
    }
  }

  /**
   * How many rows undoing `version`'s `convertColumn` steps would overwrite:
   * rows whose current value is not what converting the archived original
   * gives (they were edited, or created over the original, since).
   */
  async countOverwrites(version: number, steps: Step[]) {
    const out: {
      table: string;
      column: string;
      replaced: number;
      originals?: number;
    }[] = [];
    for (const step of steps) {
      if (
        step.op === 'loadRecords' ||
        step.op === 'extractModel' ||
        step.op === 'mergeRecords'
      ) {
        const entries = (
          await this.db.query(
            "SELECT tbl, record_id, col, value FROM _archive WHERE version = ? AND col IN ('$row', '$after', '$deleted')",
            [version],
          )
        ).rows as Row[];
        const originals = new Map(
          entries
            .filter((e) => e.col === '$row')
            .map((e) => [JSON.stringify([e.tbl, e.record_id]), e]),
        );
        const counts = new Map<
          string,
          { table: string; column: string; replaced: number }
        >();
        const add = (model: string, column: string) => {
          const table = tableFor(model, this.def.models[model]);
          const key = `${table}:${column}`;
          const count = counts.get(key) ?? { table, column, replaced: 0 };
          count.replaced++;
          counts.set(key, count);
        };
        for (const e of entries) {
          if (e.col === '$after') {
            const before = originals.get(JSON.stringify([e.tbl, e.record_id]));
            if (before?.value === 'null') continue;
            for (const column of ownedColumns(
              JSON.parse(String(e.value)),
              before ? JSON.parse(String(before.value)) : null,
            ))
              if (column !== 'updated_at') add(String(e.tbl), column);
          } else if (e.col === '$deleted')
            add(String(e.tbl), '(recreate merged record)');
          else if (e.value === 'null')
            add(String(e.tbl), '(remove created record)');
        }
        out.push(...counts.values());
        continue;
      }
      if (step.op === 'calculation') {
        const count = await this.db.query(
          'SELECT COUNT(*) AS n FROM _archive WHERE version = ? AND tbl = ? AND col = ?',
          [version, step.table, step.column],
        );
        out.push({
          table: step.table,
          column: step.column,
          replaced:
            step.to && !step.to.calculated
              ? await this.countValues(step.table, step.column)
              : Number(count.rows[0].n),
        });
        continue;
      }
      if (step.op !== 'convertColumn') continue;
      let replaced = 0;
      let originals = 0;
      if (
        (await this.tableExists(this.db, '_archive')) &&
        (await this.columnTypes(this.db, step.table)).has(step.column)
      ) {
        const archived = (
          await this.db.query(
            `SELECT record_id, value FROM _archive WHERE version = ? AND tbl = ? AND col = ?`,
            [version, step.table, step.column],
          )
        ).rows as Row[];
        originals = archived.length;
        const current = new Map<string, unknown>(
          (
            (
              await this.db.query(
                `SELECT ${q(step.key)} AS k, ${q(step.column)} AS v FROM ${q(step.table)}`,
              )
            ).rows as Row[]
          ).map((r) => [String(r.k), r.v]),
        );
        for (const a of archived) {
          const id = String(a.record_id);
          if (!current.has(id)) continue; // deleted since: nothing to overwrite
          const was = convertValue(a.value, step.to).value;
          const now = current.get(id);
          if ((was ?? null) !== (now ?? null) && String(was) !== String(now))
            replaced++;
        }
      }
      out.push({ table: step.table, column: step.column, replaced, originals });
    }
    return out;
  }

  /** Delete archived values and tables for the given versions. */
  async purgeArchives(versions: number[], tables: string[]) {
    if (!versions.length && !tables.length) return { values: 0, tables: 0 };
    let values = 0;
    await this.db.transaction(async (tx: Handle) => {
      if (await this.tableExists(tx, '_archive'))
        for (const v of versions)
          values +=
            (await tx.query(`DELETE FROM _archive WHERE version = ?`, [v]))
              .rowCount ?? 0;
      for (const t of tables)
        if (await this.tableExists(tx, t)) await tx.query(`DROP TABLE ${q(t)}`);
    });
    return { values, tables: tables.length };
  }

  /**
   * A consistent, restore-only copy of the app's data in snapshots/: app.db
   * made with VACUUM INTO on SQLite, a dump of the app's schema on PostgreSQL
   * (a file, so the database gains no tables).
   */
  async snapshot(kind: string): Promise<string | null> {
    const safe = kind.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 60);
    const file = join(
      this.dataDir,
      'snapshots',
      `${Date.now()}-${this.snapshots++}-${safe}.${copySuffix(this.database)}`,
    );
    await copyAppDatabase(this.db, this.database, file);
    // Applied method writes can come in a stream: keep only the newest few.
    if (safe.startsWith('method-'))
      pruneMethodSnapshots(join(this.dataDir, 'snapshots'));
    return file;
  }

  /**
   * A consistent, standalone copy of the app's data at `path` (SQLite:
   * VACUUM INTO, one statement, a single committed state with no -wal or -shm
   * file; PostgreSQL: a dump, restore-only). Refuses a path that exists. The
   * host calls it with no change running and no call in flight.
   */
  async copyTo(path: string) {
    if (typeof path !== 'string' || !isAbsolute(path))
      throw new AppError('copyTo needs an absolute path');
    if (existsSync(path)) throw new AppError(`${path} already exists`);
    await copyAppDatabase(this.db, this.database, path);
    return path;
  }

  /** Delete migrate/schema snapshots taken before `beforeMs` (clean up). */
  pruneSnapshots(beforeMs: number) {
    return pruneMigrationSnapshots(
      join(this.dataDir, 'snapshots'),
      Number(beforeMs),
    );
  }

  // ---------- SMRT's generated surfaces ----------

  /**
   * The permission slugs the running operation's caller acts with in core:
   * its own, and what they amount to there. `permissionOf` is core's
   * `operationPermissionOf`, from the generator the caller has loaded.
   */
  private callerSlugs(
    p: EnginePrincipal,
    permissionOf: (model: string, action: string) => string,
  ): string[] {
    const slugs =
      p.kind === 'system' ? appPermissionSlugs(this.def) : p.permissions;
    return [
      ...slugs,
      ...coreSlugs(this.def, slugs, (model, action) =>
        permissionOf(this.qualified(model), action),
      ),
    ];
  }

  /** The generated MCP surface, acting as the running operation's caller (#5188). */
  private async mcp(db: Handle = this.db) {
    const p = currentOpPrincipal();
    // Loaded on first use: a worker that never serves MCP never loads it.
    const { MCPGenerator, operationPermissionOf } = await import(
      '@happyvertical/smrt-core/generators/mcp'
    );
    return new MCPGenerator({ name: 'app', version: String(this.version) }, {
      db,
      tenantId: p.tenantId,
      user: { id: p.userId ?? SYSTEM_USER, roles: [] },
      permissions: this.callerSlugs(p, operationPermissionOf),
    } as any);
  }

  private toolNames(): Set<string> {
    return new Set(
      Object.entries(this.def.models).flatMap(([m, md]) => toolNamesFor(m, md)),
    );
  }

  /** The app's own generated MCP tools: chore_list, chore_complete, ... */
  async tools() {
    const mine = this.toolNames();
    const p = currentOpPrincipal();
    return (await (await this.mcp()).generateTools()).filter((t) => {
      if (!mine.has(t.name)) return false;
      const target = toolTarget(this.def, t.name);
      return (
        !!target && holds(p, slugFor(this.def, target.model, target.action))
      );
    });
  }

  async callTool(name: string, args: Row) {
    if (!this.toolNames().has(name)) throw new AppError(`unknown tool ${name}`);
    const target = toolTarget(this.def, name);
    if (
      target &&
      (target.action === 'create' ||
        target.action === 'update' ||
        target.action === 'delete')
    )
      this.packageAllows(target.model, target.action);
    const writes = !!target && !['list', 'get'].includes(target.action);
    const created = target?.action === 'create' ? target.model : null;
    const dispatch = async (db: Handle = this.db) => {
      try {
        if (created) await this.caps?.checkAdd({ [created]: 1 }, db);
        return await (await this.mcp(db)).handleToolCall({
          method: 'tools/call',
          params: { name, arguments: args },
        } as any);
      } finally {
        if (writes) this.caps?.invalidate();
      }
    };
    let r: Awaited<ReturnType<typeof dispatch>>;
    if (
      writes &&
      target &&
      hasTransactionMutationGuard(this.def, target.model)
    ) {
      if (['create', 'update', 'delete'].includes(target.action)) {
        r = await this.generatedDocumentWrite(
          target.model,
          dispatch,
          (result) => !!result.isError,
          false,
          (error) => ({
            isError: true,
            content: [{ type: 'text', text: error.message }],
            structuredContent: {
              error: { code: error.code, message: error.message },
            },
          }),
        );
      } else {
        // Named methods use runMethod's own transaction and per-row write
        // guards. Retain the existing model-level refusal for these actions.
        await this.tx((tx) =>
          this.guardOpaqueDocumentMutations(tx, [target.model]),
        );
        r = await dispatch();
      }
    } else {
      r =
        this.caps && created
          ? await this.caps.withWriteLock(() => dispatch(), this.db)
          : await dispatch();
    }
    return {
      content: r.content,
      isError: !!r.isError,
      structuredContent: r.structuredContent,
    };
  }

  /** SMRT's generated REST routes. */
  async rest(req: { method: string; url: string; body?: string }) {
    if (!restRouteAllowed(this.def, req.url))
      return {
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Not found' }),
      };
    // Core enforces from the caller of this operation, not from the request:
    // sign-in, `<collection>.<action>` slugs on writes, and the tenant of a
    // body or filter (#5588). The caller was checked against the app's tenant
    // before the op reached the runtime.
    const caller = currentOpPrincipal();
    // Core reports the request with the principal it decided (#5199).
    let meter:
      | {
          tenantId: string | null;
          callerKind: string | null;
          limited: boolean;
          refused: string | null;
        }
      | undefined;
    const url = req.url.startsWith('/')
      ? `http://app.local${req.url}`
      : req.url;
    const method = req.method.toUpperCase();
    const mutates = method !== 'GET' && method !== 'HEAD';
    const request = new Request(url, {
      method: req.method,
      headers: { 'content-type': 'application/json' },
      body: mutates ? req.body : undefined,
    });
    // Core strips /api, ignores empty segments, and treats POST with or
    // without an item segment as create for app models (no custom REST
    // actions). Use the same collection segment for the guard and row caps.
    const [route] = new URL(url).pathname
      .slice('/api'.length)
      .split('/')
      .filter(Boolean);
    const targets = mutates
      ? Object.entries(this.def.models).filter(
          ([model, definition]) => routeFor(model, definition) === route,
        )
      : [];
    const target = targets[0];
    if (target) {
      // Lists of one table answer on one route (orders and purchase orders
      // are both contracts), and which of them serves a request is core's
      // choice: the route is closed when any of them refuses the change.
      const action =
        method === 'POST'
          ? 'create'
          : method === 'DELETE'
            ? 'delete'
            : 'update';
      const kept = targets
        .map(([model]) => packageWriteProblem(this.def, model, action))
        .find((problem) => problem !== null);
      if (kept)
        return {
          status: 405,
          contentType: 'application/json',
          body: JSON.stringify({ error: kept }),
        };
    }
    const protectedModel =
      target && hasTransactionMutationGuard(this.def, target[0]);
    const arrayCount =
      method === 'POST' && (this.caps || protectedModel)
        ? this.arrayRestCount(req.body)
        : undefined;
    const created =
      method === 'POST' && target && this.caps
        ? { model: target[0], k: arrayCount ?? 1 }
        : null;
    const dispatch = async (db: Handle = this.db): Promise<Response> => {
      try {
        if (created) {
          const refused = await this.capRestCheck(created, db);
          if (refused) return refused;
        }
        // Loaded on first use: a worker that never serves REST never loads it.
        const { APIGenerator, operationPermissionOf } = await import(
          '@happyvertical/smrt-core/generators/rest'
        );
        const api = new APIGenerator(
          {
            basePath: '/api',
            requestMeter: (e: {
              tenantId: string | null;
              callerKind: string | null;
              limited: boolean;
              refused: string | null;
            }) => {
              meter = {
                tenantId: e.tenantId,
                callerKind: e.callerKind,
                limited: e.limited,
                refused: e.refused,
              };
            },
            resolvePrincipal: () => ({
              tenantId: caller.tenantId,
              allowCrossTenant: false,
              authenticated: caller.authenticated,
              ...(caller.userId ? { userId: caller.userId } : {}),
              permissions: this.callerSlugs(caller, operationPermissionOf),
              callerKind: caller.kind,
            }),
          } as any,
          { db },
        );
        for (const [m, md] of Object.entries(this.def.models))
          api.registerCollection(
            routeFor(m, md),
            (await ObjectRegistry.getCollection(this.qualified(m), {
              db,
            })) as any,
          );
        return await api.generateHandler()(request);
      } finally {
        if (mutates) this.caps?.invalidate();
      }
    };
    let r: Response;
    if (target && protectedModel) {
      r = await this.generatedDocumentWrite(
        target[0],
        dispatch,
        (result) => !result.ok,
        arrayCount !== undefined,
        (error) => {
          if (error.code === 'forbidden')
            meter = {
              tenantId: null,
              callerKind: caller.kind,
              limited: false,
              refused: 'forbidden',
            };
          return new Response(
            JSON.stringify({ error: error.message, code: error.code }),
            {
              status:
                error.code === 'forbidden'
                  ? 403
                  : error.code === 'invalid'
                    ? 400
                    : 409,
              headers: { 'content-type': 'application/json' },
            },
          );
        },
      );
    } else {
      r =
        this.caps && created
          ? await this.caps.withWriteLock(() => dispatch(), this.db)
          : await dispatch();
    }
    return {
      status: r.status,
      contentType: r.headers.get('content-type') ?? 'application/json',
      body: await r.text(),
      ...(meter ? { meter } : {}),
    };
  }

  private arrayRestCount(body?: string): number | undefined {
    try {
      const parsed = body ? JSON.parse(body) : null;
      if (Array.isArray(parsed)) return parsed.length;
    } catch {
      // The generated handler answers malformed input.
    }
  }

  /** The cap answer for a refused REST create, or null when it may go on. */
  private async capRestCheck(t: { model: string; k: number }, db: Handle) {
    try {
      await this.caps?.checkAdd({ [t.model]: t.k }, db);
    } catch (e) {
      if (!(e instanceof AppLimitError)) throw e;
      return new Response(
        JSON.stringify({
          error: e.message,
          code: 'app_limit',
          cap: e.cap,
          limit: e.limit,
          current: e.current,
          requested: e.requested,
        }),
        { status: 403, headers: { 'content-type': 'application/json' } },
      );
    }
    return null;
  }

  // ---------- records ----------

  /** The tenant a report scopes its tenant-scoped sources to: PostgreSQL only. */
  private reportTenant(): string | null {
    return this.database.kind === 'sqlite' ? null : this.tenantId;
  }

  compileReport(spec: unknown) {
    return compileReport(this.def, spec, this.reportTenant());
  }
  runReport(input: string | RuntimeReportSpec, options: ReportOptions) {
    return runAppReport(
      this.def,
      this.db,
      input,
      options,
      this.dialect.ddlEngine,
      this.reportTenant(),
    );
  }

  describe() {
    return describeApp(this.def, this.version);
  }

  private modelDef(model: string): ModelDef {
    if (!Object.hasOwn(this.def.models, model))
      throw new AppError(`no model ${model}`);
    return this.def.models[model];
  }

  /** Fields a record of `model` carries: built-in ones and visible own ones. */
  private fieldsOf(model: string): Record<string, FieldDef> {
    const md = this.modelDef(model);
    return { ...builtInFields(model, md), ...visible(md.fields) };
  }

  private async collection<T extends SmrtObject = SmrtObject>(
    model: string,
    db: Handle = this.db,
  ) {
    this.modelDef(model);
    return ObjectRegistry.getCollection<T>(this.qualified(model), { db });
  }

  private plain(model: string, obj: any): Row {
    const out: Row = {
      id: obj.id,
      createdAt: toIso(obj.created_at ?? obj.createdAt),
    };
    for (const f of Object.keys(this.fieldsOf(model))) {
      const v = obj[f];
      out[f] = v instanceof Date ? v.toISOString() : (v ?? null);
    }
    return out;
  }

  /** Read stored values without losing unsafe integers through driver coercion. */
  async readStoredRows(
    model: string,
    fields: string[],
    order: string,
    sourceRows?: number[],
    options: { limit?: number; nullsLast?: boolean } = {},
  ): Promise<Row[]> {
    const { limit = 10001, nullsLast = false } = options;
    const md = this.modelDef(model);
    if (md.extends)
      throw new AppError('Stored read-back requires an app-owned model.');
    if (
      fields.length > 202 ||
      !fields.every((f) => f === 'id' || Object.hasOwn(md.fields, f)) ||
      !Object.hasOwn(md.fields, order)
    )
      throw new AppError('Unknown read-back field.');
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10001)
      throw new AppError('Invalid read-back limit.');
    if (
      sourceRows &&
      (sourceRows.length > 10000 ||
        sourceRows.some((n) => !Number.isSafeInteger(n) || n < 1))
    )
      throw new AppError('Invalid source rows.');
    if (sourceRows?.length === 0) return [];
    const select = fields
      .map((f) => {
        const column = q(snake(f));
        return this.dialect.storedInteger(
          column,
          f,
          ['integer', 'money'].includes(md.fields[f]?.type ?? ''),
        );
      })
      .join(', ');
    const where = sourceRows
      ? ` WHERE ${q(snake(order))} IN (${sourceRows.map(() => '?').join(', ')})`
      : '';
    const rows = (
      await this.db.query(
        `SELECT ${select} FROM ${q(tableFor(model, md))}${where} ORDER BY ${q(snake(order))} ASC${nullsLast ? ' NULLS LAST' : ''}, id ASC LIMIT ?`,
        [...(sourceRows ?? []), limit],
      )
    ).rows as Row[];
    for (const row of rows)
      for (const f of fields) {
        this.dialect.finishStoredInteger(row, f);
        if (
          ['integer', 'money'].includes(md.fields[f]?.type ?? '') &&
          typeof row[f] === 'string' &&
          /^-?\d+$/.test(row[f] as string)
        )
          row[f] = BigInt(row[f] as string);
      }
    return rows;
  }

  /** Hydrated, visible records for just these ids; core bounds the IN batches. */
  async listByIds(
    model: string,
    ids: string[],
    db: Handle = this.db,
  ): Promise<Row[]> {
    if (ids.length > 1000 || ids.some((id) => typeof id !== 'string'))
      throw new AppError('Invalid record ids.');
    const rows = await (await this.collection(model, db))
      .listByIds(ids)
      .catch((e: unknown) => this.unsafeRead(model, e, db));
    return rows.map((row) => this.plain(model, row));
  }

  searchRecords(
    model: string,
    input: RecordSearchInput,
  ): Promise<RecordSearchResult> {
    return searchModelRecords(
      {
        def: this.def,
        project: async (name, select, where, limit) => {
          const collection = await this.collection<SmrtObject & Row>(name);
          const rows = await collection.list({
            select,
            where,
            limit,
            orderBy: 'id ASC',
            cache: false,
          });
          return rows as SearchRecord[];
        },
        tenantId: this.database.kind === 'sqlite' ? null : this.tenantId,
        principal: currentOpPrincipal(),
        hydrate: async (name, ids) =>
          (await this.listByIds(name, ids)) as SearchRecord[],
      },
      model,
      input,
    );
  }

  async listRelatedExact(
    model: string,
    parentField: string,
    parentId: string,
    max: number,
    db: Handle = this.db,
  ): Promise<{ rows: Row[]; overflow: boolean }> {
    const parent = relatedParentModel(this.def, model, parentField);
    if (!parent)
      throw new AppError('Related records need a visible reference field.');
    if (
      typeof parentId !== 'string' ||
      !parentId ||
      parentId.length > 255 ||
      !Number.isInteger(max) ||
      max < 1 ||
      max > 1000
    )
      throw new AppError('Invalid parent ID or related-record limit.');

    // Distinguish an empty transaction from a missing or invisible parent.
    await this.get(parent, parentId, db);
    const rows = await (await this.collection(model, db))
      .list({
        where: { [parentField]: parentId },
        orderBy: ['created_at ASC', 'id ASC'],
        limit: max + 1,
        cache: false,
      })
      .catch((e: unknown) => this.unsafeRead(model, e, db));
    return {
      rows: rows.slice(0, max).map((row) => this.plain(model, row)),
      overflow: rows.length > max,
    };
  }

  async list(model: string, limit = 200, db: Handle = this.db): Promise<Row[]> {
    const rows = await (await this.collection(model, db))
      .list({
        limit,
        orderBy: 'created_at DESC',
      } as any)
      .catch((e: unknown) => this.unsafeRead(model, e, db));
    return rows.map((r) => this.plain(model, r));
  }

  async get(model: string, id: string, db: Handle = this.db): Promise<Row> {
    const obj = await (await this.collection(model, db))
      .get(id)
      .catch((e: unknown) => this.unsafeRead(model, e, db));
    if (!obj) throw new AppError(`no ${model} ${id}`);
    return this.plain(model, obj);
  }

  /**
   * Core refuses to hydrate an integer past the safe range with a message that
   * names only the field's type. Say which app, model, field and records hold
   * it (found by a read-only scan) so the owner can fix them. Any other error
   * is rethrown as it came.
   */
  private async unsafeRead(
    model: string,
    error: unknown,
    db: Handle,
  ): Promise<never> {
    if (
      !(error instanceof RangeError) ||
      !/must be a JavaScript safe integer/.test(error.message)
    )
      throw error;
    const md = this.modelDef(model);
    const found: string[] = [];
    try {
      for (const [f, fd] of Object.entries(this.fieldsOf(model))) {
        if (fd.type !== 'integer' && fd.type !== 'money') continue;
        const col = q(snake(f));
        const hit = (
          await db.query(
            `SELECT id, CAST(${col} AS TEXT) AS v FROM ${q(tableFor(model, md))} WHERE ${col} > ${Number.MAX_SAFE_INTEGER} OR ${col} < -${Number.MAX_SAFE_INTEGER} ORDER BY id LIMIT 3`,
          )
        ).rows as Array<{ id: unknown; v: unknown }>;
        for (const r of hit)
          found.push(
            `${model}.${f} of record ${String(r.id)} is ${String(r.v)}`,
          );
      }
    } catch {
      throw error;
    }
    if (!found.length) throw error;
    throw new AppError(
      `App "${this.def.name}": ${found.join('; ')}, outside the whole-number range of ${Number.MAX_SAFE_INTEGER} that can be read back exactly. Correct or delete the value.`,
    );
  }

  /** Check and convert `data` for a write. `refs: false` skips target lookups (imports). */
  private async coerce(
    model: string,
    data: Row,
    creating: boolean,
    refs = true,
    db: Handle = this.db,
    recordId?: string,
  ) {
    const fields = this.fieldsOf(model);
    const out: Row = {};
    for (const [k, v] of Object.entries(data)) {
      if (!Object.hasOwn(fields, k))
        throw new AppError(
          `${model} has no field '${k}' (fields: ${Object.keys(fields).join(', ')})`,
        );
      const fd = fields[k];
      if (fd.calculated)
        throw new AppError(`${model}.${k} is read-only (calculated)`);
      const c = coerceValue(fd, v);
      if (!c.ok) {
        // An unsafe whole number names the app and the record, as a read does.
        const where = c.error.includes('whole number between')
          ? `App "${this.def.name}": `
          : '';
        const row = where && recordId ? ` (record ${recordId})` : '';
        throw new AppError(`${where}${model}.${k} ${c.error}${row}`);
      }
      if (refs && fd.type === 'reference' && c.value !== null) {
        const target = fd.ref as string;
        // A target the caller may not read answers as a missing record does.
        const p = this.limitedCaller();
        const hidden =
          !!p &&
          !holds(p, slugFor(this.def, target, 'get')) &&
          !holds(p, slugFor(this.def, target, 'list'));
        if (
          hidden ||
          !(await (await this.collection(target, db)).get(String(c.value)))
        )
          throw new AppError(`${model}.${k}: no ${target} with id ${c.value}`);
      }
      out[k] = c.value;
    }
    if (creating)
      for (const [k, fd] of Object.entries(fields))
        if (
          !fd.calculated &&
          fd.required &&
          (data[k] === undefined || data[k] === null || data[k] === '')
        )
          throw new AppError(
            `${fd.label ?? k} is required for ${this.def.models[model]?.label ?? model}`,
          );
    return out;
  }

  private async guardOpaqueDocumentMutations(
    tx: Handle,
    models: Iterable<string>,
  ) {
    const protectedModels = [...models].filter(
      (model) => this.documentBindings(model).length,
    );
    if (!protectedModels.length) return;
    const scope = this.documentScope();
    await lockDocumentIssuance(tx, scope);
    await assertDocumentModelsMutable(tx, scope, protectedModels);
  }

  private async generatedDocumentWrite<T>(
    model: string,
    dispatch: (db: Handle) => Promise<T>,
    failed: (result: T) => boolean,
    opaque = false,
    refusalResponse?: (error: EngineError) => T,
  ): Promise<T> {
    class RejectedDispatch extends Error {
      readonly result: T;
      constructor(result: T) {
        super('Generated write rejected');
        this.result = result;
      }
    }
    GlobalInterceptors.register(generatedDocumentInterceptor);
    try {
      return await this.documentWrite(async (tx) =>
        withCallerOwnedDatabaseTransaction(tx, async () => {
          // Acquire before core loads the record so dispatch cannot save
          // an earlier parent assignment after the parent changes.
          await this.lockTransactionMutations(tx, [model]);
          if (opaque) {
            await this.guardOpaqueDocumentMutations(tx, [model]);
            if (transactionLineParents(this.def, model).length)
              throw new EngineError(
                'Write transaction lines with their exact parent.',
                'refused',
              );
          }
          let refusal: unknown;
          const result = await generatedDocumentMutation.run(
            async (instance, qualifiedName, saves) => {
              try {
                if (
                  qualifiedName !== this.qualified(model) ||
                  instance.db !== tx
                )
                  throw new EngineError(
                    'The generated document write escaped its target transaction.',
                    'refused',
                  );
                await this.guardTransactionMutation(
                  tx,
                  model,
                  instance.id ?? undefined,
                  saves ? (instance as unknown as Row) : undefined,
                  {
                    lockHeld: true,
                    expectsRow: instance.isPersisted || !saves,
                  },
                );
              } catch (error) {
                refusal = error;
                if (!(error instanceof EngineError)) throw error;
                throw new ValidationError(
                  'Document write refused',
                  'VALIDATION_DOCUMENT_WRITE',
                );
              }
            },
            () => dispatch(tx),
          );
          // Core catches dispatch exceptions to form a wire response. Re-raise
          // guard failures and roll back other error responses before returning
          // their original status and payload.
          if (refusal !== undefined) {
            if (
              refusalResponse &&
              refusal instanceof EngineError &&
              !this.documentBindings(model).length
            )
              throw new RejectedDispatch(refusalResponse(refusal));
            throw refusal;
          }
          if (failed(result)) throw new RejectedDispatch(result);
          return result;
        }),
      );
    } catch (error) {
      if (error instanceof RejectedDispatch) return error.result;
      throw error;
    }
  }

  /** The explicit document bindings are the only source of line ownership. */
  private documentBindings(model: string) {
    return (this.def.transactions ?? []).filter(
      (binding) =>
        (binding.kind === 'invoice' || binding.kind === 'purchase-order') &&
        (binding.model === model || binding.lines.model === model),
    );
  }

  private transactionNeedsIssuanceLock(model: string): boolean {
    return (
      this.documentBindings(model).length > 0 ||
      transactionLineParents(this.def, model).some(
        (parent) => this.documentBindings(parent.model).length > 0,
      )
    );
  }

  private async lockTransactionMutations(db: Handle, models: Iterable<string>) {
    const guarded = [...models].filter((model) =>
      hasTransactionMutationGuard(this.def, model),
    );
    if (!guarded.length) return;
    // SQLite uses its shared worker writer queue. On PostgreSQL, avoid
    // row-locking SELECTs, which would require UPDATE access on the parent.
    // Lock the schema's normal transaction writes before any ledger lock.
    if (this.database.kind !== 'sqlite')
      await db.query('SELECT pg_advisory_xact_lock(hashtext(?), hashtext(?))', [
        'smrt-transaction-mutation',
        this.database.schema,
      ]);
    if (guarded.some((model) => this.transactionNeedsIssuanceLock(model)))
      await lockDocumentIssuance(db, this.documentScope());
  }

  private async guardTransactionMutation(
    db: Handle,
    model: string,
    id: string | undefined,
    data?: Row,
    options: { lockHeld?: boolean; expectsRow?: boolean } = {},
  ) {
    const bindings = this.documentBindings(model);
    if (!hasTransactionMutationGuard(this.def, model)) return;
    const scope = this.documentScope();
    if (!options.lockHeld) await this.lockTransactionMutations(db, [model]);
    const records = id ? [{ model, recordId: id }] : [];
    const parents = transactionLineParents(this.def, model);
    const status = issuedStatusField(this.def, model);
    const reference = this.documentReferenceInput(model, data);
    const before =
      id && (parents.length || (status && data) || reference)
        ? await (await this.collection<SmrtObject & Row>(model, db)).get(
            { id },
            {
              cache: false,
            },
          )
        : undefined;
    if (parents.length && options.expectsRow && !before)
      throw new EngineError(
        'The transaction line is unavailable.',
        'not_found',
      );
    if (status && data && data[status] !== before?.[status])
      this.assertWritableDocumentStatus(model, data[status]);
    await this.guardTransactionParents(db, parents, before, data);
    if (bindings.length) await assertDocumentRecordsMutable(db, scope, records);
    const sale = this.def.salePosting?.sale;
    if (sale?.model === model) {
      if (id) await this.assertUnpostedSale(db, sale, id);
      if (
        data &&
        (data[sale.gross] != null ||
          (data[sale.request] != null && data[sale.request] !== ''))
      )
        throw new EngineError('Posted sale fields are read-only.', 'refused');
    }
    if (
      reference &&
      reference.value !== before?.[reference.field] &&
      (await isReservedDocumentReference(
        db,
        scope,
        reference.kind,
        reference.value,
      ))
    )
      throw new EngineError(
        'That document number is already reserved.',
        'refused',
      );
  }

  private async assertUnpostedSale(
    db: Handle,
    sale: NonNullable<AppDefinition['salePosting']>['sale'],
    id: string,
  ) {
    const head = await readSaleHead(db, sale, id);
    if (head && head.gross !== null)
      throw new EngineError('Posted sale records are read-only.', 'refused');
  }

  private async guardTransactionParents(
    db: Handle,
    parents: ReturnType<typeof transactionLineParents>,
    before: Row | null | undefined,
    data: Row | undefined,
    checked = new Set<string>(),
    principal = currentOpPrincipal(),
  ) {
    if (!parents.length) return;
    const links = (row: Row | undefined) => {
      const selected = parents.flatMap((parent) => {
        const value = row?.[parent.field];
        if (value == null || value === '') return [];
        if (!transactionSegment(value))
          throw new EngineError(
            'Select a valid transaction parent.',
            'refused',
          );
        return [{ ...parent, id: value }];
      });
      if (selected.length !== 1)
        throw new EngineError(
          'Select one available transaction parent.',
          'refused',
        );
      return selected;
    };
    const previous = before ? links(before) : [];
    const next = data
      ? links(
          Object.fromEntries(
            parents.map(({ field }) => [
              field,
              Object.hasOwn(data, field) ? data[field] : before?.[field],
            ]),
          ),
        )
      : [];
    for (const parent of [...previous, ...next]) {
      const key = JSON.stringify([parent.model, parent.field, parent.id]);
      if (checked.has(key)) continue;
      await this.assertEditableTransactionParent(db, parent, principal);
      checked.add(key);
    }
  }

  private async assertEditableTransactionParent(
    db: Handle,
    parent: ReturnType<typeof transactionLineParents>[number] & { id: string },
    principal: EnginePrincipal,
  ) {
    if (!holds(principal, slugFor(this.def, parent.model, 'get')))
      throw new PermissionDeniedError('The transaction parent is unavailable.');
    // PostgreSQL IDs are UUIDs. Reject invalid inputs consistently before
    // asking PostgreSQL to compare a UUID column.
    if (
      this.database.kind !== 'sqlite' &&
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
        parent.id,
      )
    )
      throw new EngineError(
        'The transaction parent is unavailable.',
        'refused',
      );
    const row = await (
      await this.collection<SmrtObject & Row>(parent.model, db)
    ).get({ id: parent.id }, { cache: false });
    if (!row || row.id !== parent.id)
      throw new EngineError(
        'The transaction parent is unavailable.',
        'refused',
      );
    const sale = this.def.salePosting?.sale;
    if (sale?.model === parent.model)
      await this.assertUnpostedSale(db, sale, parent.id);
    if (this.documentBindings(parent.model).length)
      await assertDocumentRecordsMutable(db, this.documentScope(), [
        { model: parent.model, recordId: parent.id },
      ]);
    const status = parent.status ? row[parent.status] : undefined;
    if (
      typeof status === 'string' &&
      status.trim() &&
      status.trim().toLowerCase() !== 'draft'
    )
      throw new EngineError(
        'Only draft documents can change their lines.',
        'refused',
      );
  }

  async checkTransactionParentForCreate(
    model: string,
    field: string,
    id: string,
  ) {
    const parents = transactionLineParents(this.def, model);
    if (
      !transactionSegment(id) ||
      !parents.some((parent) => parent.field === field)
    )
      throw new EngineError('Select a valid transaction parent.', 'refused');
    await this.documentWrite((tx) =>
      this.guardTransactionMutation(tx, model, undefined, { [field]: id }),
    );
  }

  async checkTransactionLineParents(model: string, id: string) {
    if (!transactionLineParents(this.def, model).length)
      throw new EngineError('The transaction line is unavailable.', 'refused');
    await this.checkRecordDelete(model, id, true);
  }

  async checkRecordDelete(model: string, id: string, exact: boolean) {
    await this.documentWrite(async (tx) => {
      await this.lockTransactionMutations(tx, [model]);
      const row = await (await this.collection(model, tx)).get(
        exact ? { id } : id,
        { cache: false },
      );
      if (!row || !transactionSegment(row.id))
        throw new EngineError('The record is unavailable.', 'not_found');
      await this.guardTransactionMutation(tx, model, row.id, undefined, {
        lockHeld: true,
        expectsRow: true,
      });
    });
  }

  private documentReferenceInput(model: string, data: Row | undefined) {
    const binding = transactionBindingFor(this.def, model);
    if (
      !data ||
      !binding ||
      (binding.kind !== 'invoice' && binding.kind !== 'purchase-order')
    )
      return;
    const field = binding.header.reference;
    if (!field) return;
    const definition = this.def.models[model]?.fields[field];
    if (
      definition?.type !== 'text' ||
      definition.hidden ||
      definition.calculated !== undefined
    )
      return;
    const value = coerceValue(definition, data[field]);
    if (value.ok && typeof value.value === 'string' && value.value)
      return { field, kind: binding.kind, value: value.value };
  }

  private assertWritableDocumentStatus(model: string, value: unknown) {
    if (
      issuedStatusField(this.def, model) &&
      typeof value === 'string' &&
      value.trim().toLowerCase() === ISSUED_DOCUMENT_STATUS.toLowerCase()
    )
      throw new EngineError(
        'Use Issue document to set its status to Issued.',
        'refused',
      );
  }

  async create(
    model: string,
    data: Row,
    opts: { id?: string; refs?: boolean; capChecked?: boolean } = {},
    db: Handle = this.db,
  ): Promise<Row> {
    if (hasTransactionMutationGuard(this.def, model) && db === this.db)
      return this.documentWrite(
        (tx) => this.create(model, data, opts, tx),
        opts.capChecked,
      );
    this.packageAllows(model, 'create');
    await this.guardTransactionMutation(db, model, opts.id, data);
    const base = await this.coerce(model, data, true, opts.refs !== false, db);
    if (recipeModelFor(model, this.def.models[model])?.personType)
      base.typeId = await this.personType(db);
    if (opts.id) base.id = opts.id;
    Object.assign(base, this.tenantStamp());
    const insert = async () => {
      const obj = await (await this.collection(model, db))
        .create(base as never)
        .catch((e) => {
          throw this.named(model, e);
        });
      if (!opts.capChecked) this.caps?.noteAdded(model);
      return obj;
    };
    // Check and insert are one locked unit, or two creates with one slot left
    // would both pass the check (see AppCaps.withWriteLock).
    const cappedInsert = async () => {
      if (!opts.capChecked)
        await this.caps?.checkAdd({ [model]: 1 }, db, db !== this.db);
      return insert();
    };
    const obj =
      this.caps && !opts.capChecked && db === this.db
        ? await this.caps.withWriteLock(cappedInsert, db)
        : await cappedInsert();
    return this.get(model, String(obj.id), db);
  }

  /**
   * Guest public submission (#5197 G1): plain parameterized INSERT without
   * RETURNING or read-back (safe under create-only PostgreSQL RLS where no
   * SELECT policy is granted), projecting only `allowedFields`, stamping a
   * server UUID `id` and `tenant_id`, and rolling back data-dependent DB
   * constraint conflicts inside a savepoint so constraint state is never leaked.
   */
  async guestCreate(
    model: string,
    allowedFields: string[],
    data: Row,
  ): Promise<{ created: boolean }> {
    if (this.database.kind === 'sqlite')
      throw new PermissionDeniedError(
        'guests require PostgreSQL row-level security',
      );
    const caller = currentOpPrincipal();
    if (caller.kind !== 'guest')
      throw new PermissionDeniedError('guestCreate is for guest callers only');
    const md = this.modelDef(model);
    if (transactionLineParents(this.def, model).length)
      throw new PermissionDeniedError(
        'Guest access cannot create transaction lines.',
      );
    if (md.extends || recipeModelFor(model, md))
      throw new PermissionDeniedError('guest access denied');
    const table = tableFor(model, md);
    const qualified = this.qualified(model);
    const resolved = defineGuestCreate(
      table,
      { allowedFields },
      { className: qualified },
    );
    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw new AppError('body must be a JSON object');
    const ownVisible = visible(md.fields);
    const projected: Row = {};
    for (const fieldName of resolved.allowedFields) {
      if (!Object.hasOwn(ownVisible, fieldName))
        throw new PermissionDeniedError('guest access denied');
      const fd = ownVisible[fieldName];
      if (fd.calculated || fd.type === 'reference' || fd.ref)
        throw new PermissionDeniedError('guest access denied');
      if (!Object.hasOwn(data, fieldName)) continue;
      const raw = data[fieldName];
      if (
        typeof raw === 'string' &&
        raw.length > DEFAULT_GUEST_MAX_STRING_LENGTH
      )
        throw new AppError(`${model}.${fieldName} is too long`);
      const c = coerceValue(fd, raw);
      if (!c.ok) throw new AppError(`${model}.${fieldName} ${c.error}`);
      projected[fieldName] =
        c.value instanceof Date
          ? c.value.toISOString()
          : fd.type === 'json' && c.value !== null
            ? JSON.stringify(c.value)
            : c.value;
    }
    for (const [k, fd] of Object.entries(ownVisible)) {
      if (
        !fd.calculated &&
        fd.required &&
        (projected[k] === undefined ||
          projected[k] === null ||
          projected[k] === '')
      )
        throw new AppError(
          `${fd.label ?? k} is required for ${md.label ?? model}`,
        );
    }
    const status = issuedStatusField(this.def, model);
    if (status) this.assertWritableDocumentStatus(model, projected[status]);
    const defaults = guestRowDefaults(qualified);
    for (const [f, fd] of Object.entries(md.fields))
      if (fd.calculated) delete defaults[snake(f)];
    const values: Record<string, unknown> = { ...defaults };
    for (const [f, v] of Object.entries(projected)) values[snake(f)] = v;
    const id = randomUUID();
    const stamp = new Date().toISOString();
    values.id = id;
    values.slug = id;
    values.context = '';
    values.created_at = stamp;
    values.updated_at = stamp;
    values.tenant_id = this.tenantId;
    const cols = Object.keys(values);
    const sql = `INSERT INTO ${q(table)} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT DO NOTHING`;
    const params = cols.map((c) => values[c]);
    const dataConstraintKinds = new Set([
      'unique_violation',
      'not_null_violation',
      'foreign_key_violation',
      'check_violation',
      'exclusion_violation',
      'invalid_input',
    ]);
    class GuestConstraintRollback extends Error {}
    const runInsert = async (): Promise<{ created: boolean }> => {
      let inserted = false;
      try {
        await this.tx(async (tx: Handle) => {
          const reference = this.documentReferenceInput(model, projected);
          if (reference) {
            const scope = this.documentScope();
            await lockDocumentIssuance(tx, scope);
            // Match other data-dependent guest insert refusals and reveal
            // no reservation information through the public route.
            if (
              await isReservedDocumentReference(
                tx,
                scope,
                reference.kind,
                reference.value,
              )
            )
              throw new GuestConstraintRollback();
          }
          let res: { rowCount?: number | null } | undefined;
          try {
            res = await tx.query(sql, params);
          } catch (err) {
            if (dataConstraintKinds.has(classifyDatabaseError(err).kind))
              throw new GuestConstraintRollback();
            throw err;
          }
          inserted = (res?.rowCount ?? 1) !== 0;
        });
      } catch (err) {
        if (!(err instanceof GuestConstraintRollback)) throw err;
        inserted = false;
      }
      if (inserted) this.caps?.noteAdded(model);
      return { created: inserted };
    };
    return this.caps
      ? this.caps.withWriteLock(async () => {
          await this.caps?.checkAdd({ [model]: 1 }, this.db);
          return runInsert();
        }, this.db)
      : runInsert();
  }

  /**
   * Core's required-field error names the column id; the owner sees the
   * field's label instead. Any other error is returned as it came.
   */
  private named(model: string, error: unknown): unknown {
    const e = error as { code?: unknown; details?: { fieldName?: unknown } };
    if (e?.code !== 'VALIDATION_REQUIRED_FIELD') return error;
    const column = String(e.details?.fieldName ?? '');
    const found = Object.entries(this.fieldsOf(model)).find(
      ([k]) => k === column || snake(k) === column,
    );
    if (!found) return error;
    return new AppError(
      `${found[1].label ?? found[0]} is required for ${this.def.models[model]?.label ?? model}`,
    );
  }

  async update(
    model: string,
    id: string,
    data: Row,
    db: Handle = this.db,
  ): Promise<Row> {
    this.packageAllows(model, 'update', Object.keys(data ?? {}));
    if (hasTransactionMutationGuard(this.def, model) && db === this.db)
      return this.documentWrite((tx) => this.update(model, id, data, tx));
    const bound = hasTransactionMutationGuard(this.def, model);
    if (bound) await this.lockTransactionMutations(db, [model]);
    const obj = await (await this.collection<SmrtObject & Row>(model, db)).get(
      id,
      { cache: false },
    );
    if (!obj) throw new AppError(`no ${model} ${id}`);
    if (bound) {
      if (!transactionSegment(obj.id))
        throw new AppError('The document record identifier is unavailable.');
      await this.guardTransactionMutation(db, model, obj.id, data, {
        lockHeld: true,
        expectsRow: true,
      });
    }
    const base = await this.coerce(model, data, false, true, db, id);
    for (const [k, v] of Object.entries(base)) obj[k] = v;
    await obj.save().catch((e: unknown) => {
      throw this.named(model, e);
    });
    return this.get(model, id, db);
  }

  async remove(
    model: string,
    id: string,
    db: Handle = this.db,
  ): Promise<{ deleted: string }> {
    this.packageAllows(model, 'delete');
    if (hasTransactionMutationGuard(this.def, model) && db === this.db)
      return this.documentWrite((tx) => this.remove(model, id, tx));
    const del = async () => {
      const bound = hasTransactionMutationGuard(this.def, model);
      if (bound) await this.lockTransactionMutations(db, [model]);
      const obj = await (await this.collection(model, db)).get(id, {
        cache: false,
      });
      if (!obj) throw new AppError(`no ${model} ${id}`);
      if (bound) {
        if (!transactionSegment(obj.id))
          throw new AppError('The document record identifier is unavailable.');
        await this.guardTransactionMutation(db, model, obj.id, undefined, {
          lockHeld: true,
          expectsRow: true,
        });
      }
      await obj.delete();
      if (db === this.db) this.caps?.noteRemoved(model);
      return { deleted: id };
    };
    // Lookup and delete are one locked unit (a method's own deletes run on its
    // transaction handle, already under the lock): two removes of one record
    // must not both find it and both lower the cached count.
    return db === this.db ? this.locked(del) : del();
  }

  /** Create records of a template with their ids (references stay valid). */
  async importRecords(records: Record<string, Row[]>) {
    const models = Object.keys(records);
    for (const model of models) {
      this.modelDef(model);
      if (records[model]?.length) this.packageAllows(model, 'create');
    }
    const guarded = models.some((model) =>
      hasTransactionMutationGuard(this.def, model),
    );
    const rows = Object.entries(records).flatMap(([model, rows]) =>
      rows.map((row) => ({ model, row })),
    );
    const ordered = guarded ? this.orderTemplateTransactionRows(rows) : rows;
    const write = async (db: Handle) => {
      await this.caps?.checkAdd(
        Object.fromEntries(
          Object.entries(records).map(([model, rows]) => [model, rows.length]),
        ),
        db,
        true,
      );
      try {
        for (const { model, row } of ordered) {
          const { id, createdAt: _c, ...data } = row;
          for (const [field, definition] of Object.entries(
            this.fieldsOf(model),
          ))
            if (definition.calculated) delete data[field];
          await this.create(
            model,
            data,
            {
              id: typeof id === 'string' ? id : undefined,
              refs: false,
              capChecked: true,
            },
            db,
          );
        }
      } finally {
        this.caps?.invalidate();
      }
      return { records: ordered.length };
    };
    if (guarded)
      return this.documentWrite(async (tx) => {
        await this.lockTransactionMutations(tx, models);
        return write(tx);
      });
    return this.locked(() => write(this.db));
  }

  /** A template can list a line before its draft parent. Keep non-bound
   * references on their existing import path and order exact supplied parents. */
  private orderTemplateTransactionRows(rows: { model: string; row: Row }[]) {
    type Entry = (typeof rows)[number];
    const key = (model: string, id: string) => JSON.stringify([model, id]);
    const byId = new Map<string, Entry>();
    for (const entry of rows)
      if (typeof entry.row.id === 'string')
        byId.set(key(entry.model, entry.row.id), entry);
    const children = new Map<Entry, Entry[]>();
    const ready: Entry[] = [];
    const byModel = new Map<
      string,
      ReturnType<typeof transactionLineParents>
    >();
    for (const entry of rows) {
      let bindings = byModel.get(entry.model);
      if (!bindings) {
        bindings = transactionLineParents(this.def, entry.model);
        byModel.set(entry.model, bindings);
      }
      const selected = bindings.filter(({ field }) =>
        transactionSegment(entry.row[field]),
      );
      const parent = selected.length === 1 ? selected[0] : undefined;
      const parentEntry =
        parent && byId.get(key(parent.model, String(entry.row[parent.field])));
      if (parentEntry) {
        const group = children.get(parentEntry) ?? [];
        group.push(entry);
        children.set(parentEntry, group);
      } else {
        ready.push(entry);
      }
    }
    for (let index = 0; index < ready.length; index++)
      for (const child of children.get(ready[index]) ?? []) ready.push(child);
    if (ready.length !== rows.length)
      throw new EngineError(
        'Template transaction parents form a cycle.',
        'refused',
      );
    return ready;
  }

  /** Find or create the real `person` ProfileType (the type of every app Profile). */
  private async personType(db: Handle = this.db): Promise<string> {
    const types: any = await ObjectRegistry.getCollection(PROFILE_TYPES, {
      db,
    });
    const found = (
      await types.list({ where: { slug: 'person' }, limit: 1 })
    )[0];
    if (found) return String(found.id);
    return String((await types.create({ name: 'Person', slug: 'person' })).id);
  }

  /** Report only committed sale state and workbook origin, with no private values. */
  /** The database or each hosted app schema is already app-exclusive, including
   * its rehearsals and backups. Keep the ledger's namespace stable across swaps. */
  private documentScope(): DocumentScope {
    return { tenantId: this.tenantId, appId: 'generated-app' };
  }

  private async ownerDocumentAccess(
    db: Handle,
  ): Promise<DocumentRuntimeAccess> {
    const principal = currentOpPrincipal();
    if (
      principal.kind !== 'user' ||
      !principal.userId ||
      !holds(principal, OWNER_SLUG)
    )
      throw new PermissionDeniedError(
        'Only the app owner can prepare or issue a document.',
      );
    return {
      def: this.def,
      scope: this.documentScope(),
      actorId: principal.userId,
      read: {
        get: (model, id) => this.get(model, id, db),
        related: (model, field, id, max) =>
          this.listRelatedExact(model, field, id, max, db),
        references: (model, ids) => this.listByIds(model, ids, db),
        postingState: (model, id) => this.getSalePostingState(model, id, db),
      },
      list: (model, max) => this.list(model, max, db),
      create: (model, row) => this.create(model, row, {}, db),
    };
  }

  private documentWrite<T>(
    run: (tx: Handle) => Promise<T>,
    capsAlreadyLocked = false,
  ) {
    const transact = async () => {
      try {
        return await (this.database.kind === 'sqlite'
          ? withEmbeddedWriteTransaction(this.db, true, run)
          : this.tx(run));
      } finally {
        // The caller may have added or removed several rows or rolled back.
        this.caps?.invalidate();
      }
    };
    return capsAlreadyLocked ? transact() : this.locked(transact);
  }

  async describeInvoiceDraft(input: InvoiceDraftSelection) {
    return describeInvoiceDraft(
      this.db,
      this.database.kind === 'sqlite' ? 'sqlite' : 'postgres',
      await this.ownerDocumentAccess(this.db),
      input,
    );
  }

  async createInvoiceDraft(input: CreateInvoiceDraftRequest) {
    return this.documentWrite(async (tx) =>
      createInvoiceDraft(
        tx,
        this.database.kind === 'sqlite' ? 'sqlite' : 'postgres',
        await this.ownerDocumentAccess(tx),
        input,
      ),
    );
  }

  async prepareDocumentIssue(model: string, id: string) {
    const result = await prepareDocumentIssue(
      this.db,
      await this.ownerDocumentAccess(this.db),
      model,
      id,
    );
    return result?.review ?? null;
  }

  private async restorePersistedIssuedStatus() {
    const scope = this.documentScope();
    if (!(await hasDocumentIssuanceHistory(this.db, scope))) return;
    const targets = (this.def.transactions ?? []).flatMap((binding) => {
      if (!isOfficialDocumentBinding(binding)) return [];
      const field = issuedStatusField(this.def, binding.model);
      if (!field) return [];
      return [
        {
          model: binding.model,
          table: tableFor(binding.model, this.modelDef(binding.model)),
          field,
        },
      ];
    });
    if (!targets.length) return;
    await this.documentWrite(async (tx) => {
      await lockDocumentIssuance(tx, scope);
      for (const target of targets)
        await projectIssuedStatus(tx, scope, target, this.reportTenant());
    });
  }

  async issueDocument(model: string, id: string, input: DocumentIssueInput) {
    const table = tableFor(model, this.modelDef(model));
    const snapshot = await this.documentWrite(async (tx) => {
      const snapshot = await issueRuntimeDocument(
        tx,
        await this.ownerDocumentAccess(tx),
        model,
        id,
        input,
      );
      const field = transactionBindingFor(this.def, model)?.header.reference;
      const definition = field
        ? this.def.models[model]?.fields[field]
        : undefined;
      if (
        field &&
        definition?.type === 'text' &&
        !definition.hidden &&
        definition.calculated === undefined
      ) {
        const column = q(snake(field));
        // Keep source facts in the issued snapshot and project the official
        // number to the generated table for ordinary lists and search.
        await tx.query(
          `UPDATE ${q(table)} SET ${column} = ? WHERE id = ? AND (${column} IS NULL OR ${column} <> ?)`,
          [snapshot.officialNumber, id, snapshot.officialNumber],
        );
      }
      const status = issuedStatusField(this.def, model);
      if (status)
        await projectIssuedStatus(
          tx,
          this.documentScope(),
          { model, table, field: status },
          this.reportTenant(),
          id,
        );
      return snapshot;
    });
    invalidateCollectionCache(resolveDbCacheKey(this.db), table);
    return snapshot;
  }

  /** The record's ACL applies to the official document. Rendering its lines
   * also needs access to the issued line model, even after a display change. */
  async previewOfficialDocumentNumber(model: string, id: string) {
    return previewRuntimeOfficialDocumentNumber(
      this.db,
      await this.ownerDocumentAccess(this.db),
      model,
      id,
    );
  }

  async adoptOfficialDocumentNumber(
    model: string,
    id: string,
    input: OfficialNumberAdoption,
  ) {
    return this.documentWrite(async (tx) =>
      adoptRuntimeOfficialDocumentNumber(
        tx,
        await this.ownerDocumentAccess(tx),
        model,
        id,
        input,
      ),
    );
  }

  async hasOfficialHistory() {
    const dialect = this.database.kind === 'sqlite' ? 'sqlite' : 'postgres';
    return (
      (await documentLedgerPresent(this.db, dialect)) &&
      (await hasDocumentIssuanceHistory(this.db, this.documentScope()))
    );
  }

  async lockedDocumentRecords(model: string, ids: string[]) {
    if (!this.documentBindings(model).length)
      return { lockedIds: [], issuedIds: [] };
    return listDocumentRecordLocks(this.db, this.documentScope(), model, ids);
  }

  /** Visible invoice/PO header labels with the same issued line read gate as detail. */
  async documentListCounterparties(
    model: string,
    ids: string[],
  ): Promise<DocumentCounterparty[]> {
    if (
      !Array.isArray(ids) ||
      ids.length > 500 ||
      !ids.every(transactionSegment)
    )
      throw new AppError('Select at most 500 valid document ids.');
    const binding = transactionBindingFor(this.def, model);
    if (
      !ids.length ||
      (binding?.kind !== 'invoice' && binding?.kind !== 'purchase-order')
    )
      return [];
    const dialect = this.database.kind === 'sqlite' ? 'sqlite' : 'postgres';
    if (!(await documentLedgerPresent(this.db, dialect))) return [];
    const principal = currentOpPrincipal();
    const visible = await this.listByIds(model, [...new Set(ids)]);
    const rows = await readDocumentCounterparties(
      this.db,
      dialect,
      this.documentScope(),
      { model, modelStamp: tableFor(model, this.modelDef(model)) },
      visible.map(({ id }) => String(id)),
    );
    return rows.flatMap(({ id, label, source, lineModel }) =>
      source === 'draft' ||
      (lineModel &&
        Object.hasOwn(this.def.models, lineModel) &&
        holds(principal, slugFor(this.def, lineModel, 'list')))
        ? [{ id, label, source }]
        : [],
    );
  }

  officialBusinessIdentity() {
    return readOfficialBusinessIdentity(
      this.db,
      this.database.kind === 'sqlite' ? 'sqlite' : 'postgres',
      this.documentScope(),
    );
  }

  async officialHistoryState() {
    return (await this.hasOfficialHistory())
      ? documentIssuanceState(this.db)
      : null;
  }

  async documentRecordState(
    model: string,
    id: string,
  ): Promise<RuntimeDocumentRecordState> {
    if (!transactionSegment(model) || !transactionSegment(id))
      throw new AppError('This document is unavailable.');
    const md = this.modelDef(model);
    await this.get(model, id);
    const principal = currentOpPrincipal();
    const scope = this.documentScope();
    if (
      !(await documentLedgerPresent(
        this.db,
        this.database.kind === 'sqlite' ? 'sqlite' : 'postgres',
      ))
    )
      return { locked: false, issued: false, document: null };
    const identity: DocumentIdentity = {
      model,
      modelStamp: tableFor(model, md),
      recordId: id,
    };
    const issued = await readIssuedDocument(this.db, scope, identity);
    const binding = transactionBindingFor(this.def, model);
    if (issued) {
      const lineModel = issued.lineModel;
      const readable =
        Object.hasOwn(this.def.models, lineModel) &&
        holds(principal, slugFor(this.def, lineModel, 'list'));
      const relation =
        binding?.lines.model === lineModel
          ? `${lineModel}.${binding.lines.parentField}`
          : undefined;
      return {
        locked: true,
        issued: true,
        document: readable ? snapshotDocument(issued, relation) : null,
      };
    }
    const origin = await readDocumentDraftOrigin(this.db, scope, identity);
    const locked = await isDocumentRecordLocked(this.db, scope, {
      model,
      recordId: id,
    });
    return {
      locked,
      issued: false,
      document: null,
      buyer: origin?.counterpartyLabel,
    };
  }

  async getSalePostingState(
    model: string,
    id: string,
    db: Handle = this.db,
  ): Promise<SalePostingState> {
    const sale = this.def.salePosting?.sale;
    if (this.database.kind !== 'sqlite' || sale?.model !== model)
      throw new AppError('Sale posting is unavailable for this model.');
    if (typeof id !== 'string' || !id || id.length > 200)
      throw new AppError('A sale id is required.');
    const head = await readSaleHead(db, sale, id);
    if (!head) throw new AppError('Sale not found.');
    if (head.gross === null) return 'draft';
    if (head.fingerprint !== null) return 'posted';

    // A native sale posted from a draft can also lack a request fingerprint.
    // Historical sales have protected, verified workbook lineage in addition.
    const fields = this.def.models[model].fields;
    if (
      ![
        WORKBOOK_LOOKUP,
        WORKBOOK_SOURCE_DIGEST,
        WORKBOOK_SOURCE_SHEET,
        WORKBOOK_ROW,
      ].every((field) => fields[field]?.hidden)
    )
      return 'posted';
    const [origin] = (
      await db.query(
        `SELECT ${q(snake(WORKBOOK_LOOKUP))} AS lookup,
        ${q(snake(WORKBOOK_SOURCE_DIGEST))} AS digest,
        ${q(snake(WORKBOOK_SOURCE_SHEET))} AS sheet,
        ${q(snake(WORKBOOK_ROW))} AS row_number
        FROM ${q(tableFor(model))} WHERE id = ?`,
        [id],
      )
    ).rows;
    const { lookup, digest, sheet, row_number: rowNumber } = origin ?? {};
    return typeof digest === 'string' &&
      /^[0-9a-f]{64}$/.test(digest) &&
      typeof sheet === 'string' &&
      sheet.trim() &&
      typeof rowNumber === 'number' &&
      Number.isSafeInteger(rowNumber) &&
      rowNumber > 0 &&
      lookup === JSON.stringify([digest, sheet, rowNumber])
      ? 'historical'
      : 'posted';
  }

  // ---------- a package's own operations (#6516) ----------

  /** Refuse a record change the model's package does not allow from outside. */
  private packageAllows(
    model: string,
    action: 'create' | 'update' | 'delete',
    fields?: readonly string[],
  ) {
    const problem = packageWriteProblem(this.def, model, action, fields);
    if (problem) throw new AppError(problem);
  }

  /** The door to what the app's package recipes publish (`package-door.ts`). */
  private readonly door = new PackageDoor({
    tenantId: () => this.tenantId,
    recipes: () => this.def.recipes,
    bindingSettings: (db, recipeId, bindingId) =>
      readPackageBinding(db, recipeId, bindingId),
  });

  /**
   * What a package recipe of this app publishes: its operations and how to
   * build them. Loaded from the export the recipe's manifest names, once per
   * worker. The engine is the host the package's factory asks.
   */
  private async packageSurface(
    recipeId: string,
  ): Promise<RecipeSurfaceDefinition> {
    const recipe = Object.hasOwn(RECIPES, recipeId)
      ? RECIPES[recipeId]
      : undefined;
    if (!recipe?.package || !this.def.recipes.includes(recipeId))
      throw new AppError(`'${recipeId}' is not on in this app.`);
    if (!recipe.operationSurface)
      throw new AppError(
        `${recipe.label ?? recipeId} has no actions of its own.`,
      );
    return this.door.definition(recipeId);
  }

  private coreTablesReady = false;
  private readOnlyBoot = false;

  /**
   * Package code uses core's framework tables (`runOnce` keeps its claims in
   * `_smrt_run_once_claims`). Core makes them the first time a model is used
   * on a database and then remembers, per worker, that it did. Were that
   * first use inside an operation's transaction and the operation then
   * refused, the tables would be rolled back with it while core still counted
   * them as made, and every later operation of this worker would fail on a
   * missing table. So on SQLite, in an app with a package on, the first use
   * is made here: once per worker, before its first operation of any kind and
   * outside any transaction. Not at boot: an import boots the engine on an
   * empty database and then restores those tables from the bundle. A brokered
   * database got them at boot.
   */
  private async readyCoreTables(): Promise<void> {
    if (
      this.coreTablesReady ||
      this.brokered ||
      this.readOnlyBoot ||
      !this.def.recipes.some((r) => RECIPES[r]?.package)
    )
      return;
    await this.warmCollections(true);
    this.coreTablesReady = true;
  }

  /** The owner may run every operation; anyone else needs its own permission. */
  private mayRunPackageOperation(
    caller: EnginePrincipal,
    operation: { permission: string },
  ): boolean {
    return (
      caller.kind === 'user' &&
      (holds(caller, OWNER_SLUG) || holds(caller, operation.permission))
    );
  }

  /** The operations of the app's package recipes that the caller may run. */
  async packageOperations(): Promise<PackageOperationInfo[]> {
    const caller = currentOpPrincipal();
    const out: PackageOperationInfo[] = [];
    for (const recipeId of this.def.recipes) {
      if (!RECIPES[recipeId]?.operationSurface) continue;
      const surface = await this.packageSurface(recipeId);
      // A form counts only for an operation the definition has, under the
      // recipe it belongs to.
      const forms = new Map(
        (surface.forms ?? [])
          .filter((form) => form.recipeId === recipeId)
          .map((form) => [form.operation, form]),
      );
      for (const o of surface.operations)
        if (this.mayRunPackageOperation(caller, o))
          out.push({
            recipe: recipeId,
            name: o.name,
            tool: o.tool,
            description: o.description,
            permission: o.permission,
            effect: o.effect,
            inputSchema: structuredClone(o.inputSchema) as unknown as Record<
              string,
              unknown
            >,
            ...(o.idempotent ? { idempotent: true } : {}),
            ...(o.secretFields?.length
              ? { secretFields: [...o.secretFields] }
              : {}),
            ...(forms.has(o.name)
              ? {
                  form: structuredClone(
                    forms.get(o.name),
                  ) as unknown as PackageOperationForm,
                }
              : {}),
          });
    }
    return out;
  }

  /**
   * Run one operation a package recipe of this app publishes, as the caller.
   * The package's own code does the work and decides what is valid; the
   * engine decides who may ask (the operation's permission, or the owner),
   * hands it one transaction that holds everything it writes, and applies the
   * app's row caps to what it added. An operation that cannot be undone
   * (`effect: 'destructive'`) needs `approved`.
   */
  async packageOperation(
    recipeId: unknown,
    name: unknown,
    input?: unknown,
    approved?: unknown,
  ): Promise<unknown> {
    // Who asks and what for is settled before the write lock is taken.
    const asked = await this.askedPackageOperation(recipeId, name, approved);
    const call: PackageCall = { name: asked.name };
    try {
      return await this.locked(() =>
        this.tx(async (tx) => {
          const before = await this.caps?.counts(tx, true);
          const result = await this.runPackageOperation(
            tx,
            call,
            asked,
            await this.surfaceOn(tx, call, asked),
            input,
          );
          if (before) await this.caps?.checkGrowth(before, tx);
          return result;
        }),
      );
    } catch (e) {
      throw packageFailure(e, call);
    } finally {
      this.caps?.invalidate();
    }
  }

  /**
   * Run several package operations, in order, as ONE transaction: all of them
   * are saved or none is. Each step is asked for exactly as
   * {@link packageOperation} asks for one (the same caller and permission
   * checks, the same record of who ran it), and a step may take an input from
   * what an earlier step answered (`from`), so the id a set-up made can feed
   * the posting that follows it.
   *
   * A step its package refuses undoes the whole batch and is answered, not
   * thrown: `{ ok: false, step, message }`
   * names the step and carries the package's own words. Who may ask, an
   * operation the caller is not offered, the app's row limits and an engine
   * failure are thrown as for one operation, and nothing of the batch is
   * saved then either.
   */
  async packageOperationBatch(
    steps: unknown,
    approved?: unknown,
  ): Promise<PackageBatchResult> {
    if (
      !Array.isArray(steps) ||
      !steps.length ||
      steps.length > MAX_PACKAGE_BATCH
    )
      throw new AppError(
        `Give between 1 and ${MAX_PACKAGE_BATCH} actions to run together.`,
      );
    // Every step is settled before anything is written: who asks, what for,
    // and whether it needs a confirmation. Not one of them starts otherwise.
    const asked: AskedPackageOperation[] = [];
    for (const step of steps as Array<PackageOperationStep | null>) {
      if (typeof step !== 'object' || step === null)
        throw new AppError('Name the package and the action to run.');
      asked.push(
        await this.askedPackageOperation(step.recipe, step.operation, approved),
      );
    }
    const call: PackageCall = {};
    // The step at work; -1 while none is.
    let at = -1;
    try {
      const results = await this.locked(() =>
        this.tx(async (tx) => {
          at = -1;
          const before = await this.caps?.counts(tx, true);
          const answers: unknown[] = [];
          // One surface for each package, on the batch's transaction.
          const surfaces = new Map<string, PackageSurface>();
          for (let i = 0; i < asked.length; i++) {
            at = i;
            const step = asked[i];
            call.name = step.name;
            call.refusal = call.unexpected = undefined;
            let surface = surfaces.get(step.recipeId);
            if (!surface) {
              surface = await this.surfaceOn(tx, call, step);
              surfaces.set(step.recipeId, surface);
            }
            answers.push(
              await this.runPackageOperation(
                tx,
                call,
                step,
                surface,
                batchInput(steps[i] as PackageOperationStep, answers, i),
              ),
            );
          }
          // Past the last step: what the limits take back is nobody's step.
          at = -1;
          if (before) await this.caps?.checkGrowth(before, tx);
          return answers;
        }),
      );
      return { ok: true, results };
    } catch (e) {
      const failure = packageFailure(e, call);
      // Only a reason the step itself was not saved is an answer.
      if (failure instanceof AppError && at >= 0)
        return {
          ok: false,
          step: at,
          message: failure.message,
          ...(failure instanceof PackageRefusalError
            ? { code: failure.refusal }
            : {}),
        };
      throw failure;
    } finally {
      this.caps?.invalidate();
    }
  }

  /**
   * Who asks for a package operation, and which one: checked before any
   * transaction is opened, so a caller who may not run it never waits on the
   * write lock or starts a write.
   */
  private async askedPackageOperation(
    recipeId: unknown,
    name: unknown,
    approved: unknown,
  ): Promise<AskedPackageOperation> {
    if (typeof recipeId !== 'string' || typeof name !== 'string')
      throw new AppError('Name the package and the action to run.');
    const caller = currentOpPrincipal();
    const userId = caller.userId;
    if (caller.kind !== 'user' || !userId)
      throw new PermissionDeniedError(
        'permission denied: a signed-in user is needed',
      );
    const definition = await this.packageSurface(recipeId);
    const operation = definition.operations.find((o) => o.name === name);
    // An unknown name and one the caller may not run answer alike.
    if (!operation || !this.mayRunPackageOperation(caller, operation))
      throw new PermissionDeniedError(`permission denied: ${name}`);
    if (operation.effect === 'destructive' && approved !== true)
      throw new EngineError(
        `${operation.description} cannot be undone. Confirm it first.`,
        'refused',
      );
    return {
      recipeId,
      name,
      caller,
      definition,
      operation,
      context: { tenantId: this.tenantId, actor: { type: 'user', id: userId } },
    };
  }

  /**
   * A package's operations for one caller, working on a transaction the
   * engine holds open. An unexpected failure under it is left in `call`.
   */
  private surfaceOn(
    tx: Handle,
    call: PackageCall,
    { recipeId, caller, context }: AskedPackageOperation,
  ): Promise<PackageSurface> {
    // An operation that needs another recipe's (a sale that takes stock) runs
    // it on this same transaction, through the door.
    return this.door.surface(
      recipeId,
      {
        context,
        permissions: caller.permissions,
        // Decided here, never by the package: the permission of the
        // operation asked for, the source and any it calls.
        may: (asked) => this.mayRunPackageOperation(caller, asked),
        // The surface answers anything it did not expect with one closed
        // message. An engine failure under it (a lost claim, a busy
        // database) keeps its own.
        around: async (_call, run) => {
          try {
            return await run();
          } catch (e) {
            if ((e as { name?: string } | null)?.name !== 'OperationError')
              call.unexpected ??= e;
            throw e;
          }
        },
      },
      tx,
    );
  }

  /**
   * Have the package do one operation on `tx`, and name the person who ran
   * it there. What it answered when it refused is left in `call` for
   * {@link packageFailure}.
   */
  private async runPackageOperation(
    tx: Handle,
    call: PackageCall,
    { recipeId, name, operation, context }: AskedPackageOperation,
    surface: PackageSurface,
    input: unknown,
  ): Promise<unknown> {
    const result = await surface
      .invoke(name, context, (input ?? {}) as Record<string, unknown>)
      .catch((e: unknown) => {
        call.refusal = e;
        throw e;
      });
    // The person is named here, in the transaction of the writes: a
    // refused operation leaves no row, and neither does one that only
    // read. Whether an accepted request wrote or was a replay is the
    // package's knowledge (see `db/package-operations.ts`).
    if (operation.effect !== 'read')
      await recordPackageOperation(tx, {
        tenantId: this.tenantId,
        appId: this.documentScope().appId,
        recipeId,
        operation: name,
        operationId: replayKey(operation, input),
        userId: context.actor.id,
      });
    return result;
  }

  /**
   * The bindings the app's package recipes declare (a sale that takes stock
   * binds `stock`), with the settings the owner approved for each. Owner only
   * (`authorize.ts`).
   */
  async packageBindings(): Promise<PackageBindingInfo[]> {
    await this.readyCoreTables();
    return this.door.bindings(this.db);
  }

  /**
   * Save the settings the owner approves for one binding of a package recipe
   * (for a sale that takes stock: the location and the unit per product). The
   * recipe's own package decides whether they are valid and whether they name
   * things this app has; the engine only keeps them. Owner only.
   */
  async approvePackageBinding(
    recipeId: unknown,
    bindingId: unknown,
    settings?: unknown,
  ): Promise<PackageBindingInfo> {
    if (typeof recipeId !== 'string' || typeof bindingId !== 'string')
      throw new AppError('Name the feature and what it works with.');
    const caller = currentOpPrincipal();
    const userId = caller.userId;
    if (caller.kind !== 'user' || !userId)
      throw new PermissionDeniedError(
        'permission denied: a signed-in user is needed',
      );
    if (!this.def.recipes.includes(recipeId))
      throw new AppError(`'${recipeId}' is not on in this app.`);
    await this.readyCoreTables();
    return this.locked(() =>
      this.tx(async (tx) => {
        const answer = await this.door.acceptBinding(
          tx,
          recipeId,
          bindingId,
          settings,
          { tenantId: this.tenantId, actor: { type: 'user', id: userId } },
        );
        if (answer.status === 'missing')
          throw new AppError(`'${recipeId}' has nothing like that to set up.`);
        if (answer.status !== 'accepted')
          throw new AppError(
            'Those settings are not valid for this app. Check what they name.',
          );
        await savePackageBinding(tx, {
          tenantId: this.tenantId,
          appId: this.documentScope().appId,
          recipeId,
          bindingId,
          settings: answer.settings,
          userId,
        });
        return {
          recipe: recipeId,
          binding: bindingId,
          needsSettings: true,
          settings: answer.settings,
        };
      }),
    );
  }

  /** The worker queue serializes all app calls, including ordinary record edits.
   * The embedded write transaction also pairs stock and draft writes with the
   * durable receipt so a validation failure, crash or retry cannot split them. */
  async postSale(id: unknown, input?: unknown): Promise<SalePostingResult> {
    if (this.database.kind !== 'sqlite' || !this.def.salePosting)
      throw new AppError('Sale posting is unavailable for this app.');
    const binding = this.def.salePosting;
    const submission =
      input === undefined ? undefined : parseSaleSubmission(input);
    const saleId = submission?.id ?? id;
    if (typeof saleId !== 'string' || !saleId || saleId.length > 200)
      throw new AppError('A sale id is required.');
    const { sale, line, stock } = binding;
    return this.locked(async () => {
      try {
        return await withEmbeddedWriteTransaction(this.db, true, async (tx) => {
          const head = await readSaleHead(tx, sale, saleId);
          if (submission && head && head.fingerprint !== submission.fingerprint)
            throw new AppError(
              'This sale id was already used for different details.',
            );
          if (head?.gross !== null && head?.gross !== undefined) {
            if (!Number.isSafeInteger(head.gross) || head.gross <= 0)
              throw new AppError('This sale has an invalid posted total.');
            return { id: saleId, gross: head.gross, alreadyPosted: true };
          }
          if (!head && !submission) throw new AppError('Sale not found.');
          if (submission) {
            if (head) throw new AppError('This sale id already names a draft.');
            if (
              Object.hasOwn(submission.data, sale.gross) ||
              Object.hasOwn(submission.data, sale.request)
            )
              throw new AppError('Posted sale fields are read-only.');
            await this.caps?.checkAdd(
              {
                [sale.model]: 1,
                [line.model]: submission.lines.length,
              },
              tx,
              true,
            );
            await this.create(
              sale.model,
              submission.data,
              { id: saleId, capChecked: true },
              tx,
            );
            for (const item of submission.lines)
              await this.create(
                line.model,
                {
                  [line.sale]: saleId,
                  [line.product]: item.product,
                  [line.quantity]: item.quantity,
                  [line.unitPrice]: item.unitPrice,
                },
                { capChecked: true },
                tx,
              );
          }
          return postStoredSale(
            tx,
            binding,
            saleId,
            (product, onHand) =>
              this.update(stock.model, product, { [stock.onHand]: onHand }, tx),
            submission?.fingerprint,
          );
        });
      } finally {
        this.caps?.invalidate();
      }
    });
  }

  // ---------- methods ----------

  async runMethod(
    model: string,
    method: string,
    id: string | null,
    params: Row = {},
  ) {
    const md = this.modelDef(model).methods?.[method];
    if (!md) throw new AppError(`no method ${model}.${method}()`);
    for (const [p, pd] of Object.entries(md.params ?? {}))
      if (pd.required && params[p] == null)
        throw new AppError(`param ${p} is required`);
    this.requireMethodReads();
    this.caps?.checkMethodRun();
    // One method at a time per app: the worker handles calls concurrently on
    // one connection, so two runs would otherwise act on the same stale read.
    return this.exclusive(() =>
      this.runMethodLocked(model, method, id, params, md),
    );
  }

  /**
   * The caller of the running operation, or null for the system and the owner
   * (who see everything). A method run with no operation principal is refused
   * (NoPrincipalError): every route into `runMethod` (the op worker, core's
   * generated REST and MCP dispatch) runs inside `runAsPrincipal`, and the
   * engine runs no methods of its own, so there is no internal caller to mark.
   */
  private methodCaller(): EnginePrincipal | null {
    const p = currentOpPrincipal();
    return p.kind === 'system' || holds(p, OWNER_SLUG) ? null : p;
  }

  /**
   * Reference resolution outside a method (direct create/update) keeps the
   * engine's own unscoped work (boot, data migrations) unrestricted: there a
   * missing scope is the engine, not a caller.
   */
  private limitedCaller(): EnginePrincipal | null {
    try {
      return this.methodCaller();
    } catch {
      return null;
    }
  }

  /**
   * A method reads every model's rows, so a caller short of `list` on any of
   * them is refused before anything runs. Nothing is filtered: a method run on
   * partial data would give a wrong answer without saying so. The message
   * names no model.
   */
  private requireMethodReads() {
    const p = this.methodCaller();
    if (!p) return;
    if (
      Object.keys(this.def.models).some(
        (m) => !holds(p, slugFor(this.def, m, 'list')),
      )
    )
      throw new PermissionDeniedError(
        'permission denied: you may not run this method; nothing ran',
      );
  }

  /** The caller needs `<table>.create|update|delete` on every model a method writes. */
  private requireWriteSlugs(writes: Write[]) {
    const p = this.methodCaller();
    if (!p) return;
    for (const w of writes)
      if (
        !Object.hasOwn(this.def.models, w.model) ||
        !holds(p, slugFor(this.def, w.model, w.op))
      )
        throw new PermissionDeniedError(
          'permission denied: this method may not make those changes; none were applied',
        );
  }

  /** Run `work` after every earlier call has finished; a failure never blocks the next. */
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.methodQueue.then(work);
    this.methodQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Every model's rows, or an error when one has more than a method may read. */
  private async methodData(db: Handle): Promise<Record<string, Row[]>> {
    const data: Record<string, Row[]> = {};
    for (const m of Object.keys(this.def.models)) {
      const rows = await this.list(m, METHOD_READ_LIMIT + 1, db);
      if (rows.length > METHOD_READ_LIMIT)
        throw new AppError(
          `${m} has more than ${METHOD_READ_LIMIT} records, more than a method can read; no method ran (reduce ${m} or run this method on fewer records)`,
        );
      data[m] = rows;
    }
    return data;
  }

  /**
   * Run method code where this worker's mode says, and read the reply as
   * hostile input. `in-process` loads the sandbox on first use; `host` asks
   * the host's executor; `refused` runs nothing.
   */
  private async runCode(
    code: string,
    input: {
      record: Row | null;
      params: Row;
      data: Record<string, Row[]>;
    },
  ): Promise<MethodOutput> {
    const { mode, run } = this.methods;
    if (mode === 'refused') throw methodRunnerNotConfigured();
    const inputJson = JSON.stringify(input);
    if (mode === 'in-process')
      return parseMethodReply(
        await inProcessMethodExecutor.run({ code, inputJson }),
      );
    if (!run) throw methodRunnerNotConfigured();
    if (inputJson.length > SANDBOX_LIMITS.maxInputBytes)
      throw new AppError('there is too much data for a method to read');
    // From outside this thread: nothing in it is trusted, not even `__proto__`.
    const text = await run({ code, inputJson });
    try {
      return parseMethodReply(text, { forbidProto: true });
    } catch (e) {
      // A reply that is no answer at all is the executor's failure (a 503,
      // nothing ran as far as we can tell), never the method's own: a
      // well-formed `{ok:false}` stays the method's error below.
      if (e instanceof MalformedReplyError)
        throw methodRunnerUnavailable(
          'the method runner sent an unusable reply',
        );
      throw e;
    }
  }

  private async runMethodLocked(
    model: string,
    method: string,
    id: string | null,
    params: Row,
    md: MethodDef,
  ) {
    for (let attempt = 0; ; attempt++) {
      const data = await this.methodData(this.db);
      const record = id ? await this.get(model, id) : null;
      let out: MethodOutput;
      try {
        out = await this.runCode(md.code, { record, params, data });
      } catch (e) {
        // The executor could not run it at all (a 503, nothing ran): keep its
        // own error. Anything else is the method's failure.
        if (e instanceof EngineError && e.code === 'unavailable') throw e;
        throw new AppError((e as Error).message);
      }
      let writes: Write[];
      try {
        writes = validateWrites(
          out.writes,
          Object.fromEntries(
            Object.keys(this.def.models).map((m) => [
              m,
              { fields: this.fieldsOf(m) },
            ]),
          ),
          SANDBOX_LIMITS.maxWrites,
        );
        // Slugs before any existence check (checkWrites repeats this), so a
        // refusal for an ungranted model never depends on its records.
        this.requireWriteSlugs(writes);
        await this.checkWrites(writes);
      } catch (e) {
        if (e instanceof PermissionDeniedError) throw e;
        throw new AppError(
          `method ${model}.${method}() proposed bad writes, none applied: ${(e as Error).message}`,
        );
      }
      if (!writes.length)
        return { result: out.result, writes: [], applied: 0, snapshot: null };
      // Snapshot first (VACUUM cannot run inside a transaction). It is kept
      // for undo; a failed method no longer needs it, nothing is left behind.
      const snapshot = await this.snapshot(`method-${model}.${method}`);
      try {
        // Re-read and write in ONE transaction. If anything changed since the
        // sandbox read (an edit outside methods), run the method again on the
        // current data. A serializable database would retry the same way.
        // The transaction takes core's per-database write queue first (as an
        // ordinary model save does), so a concurrent create/update/delete can
        // never hold the queue while waiting on this transaction's lock.
        const applied = await this.locked(async () => {
          try {
            return await withEmbeddedWriteTransaction(
              this.db,
              isEmbeddedDatabase(this.db),
              async (tx: Handle) => {
                // Take the same locks before the method's table locks.
                await this.lockTransactionMutations(
                  tx,
                  writes.map(({ model }) => model),
                );
                // A server has other connections: hold their writes off until this
                // transaction ends, so the re-read below stays true (the embedded
                // databases have the one connection already).
                if (this.database.kind === 'postgres')
                  for (const table of [
                    ...new Set(
                      Object.entries(this.def.models).map(([m, md]) =>
                        tableFor(m, md),
                      ),
                    ),
                  ].sort())
                    await tx.query(this.dialect.writeLock(table));
                const now = await this.methodData(tx);
                const nowRecord = id ? await this.get(model, id, tx) : null;
                if (
                  JSON.stringify([now, nowRecord]) !==
                  JSON.stringify([data, record])
                )
                  return null;
                await this.checkWrites(writes, tx);
                const adds: Record<string, number> = {};
                for (const w of writes)
                  if (w.op === 'create')
                    adds[w.model] = (adds[w.model] ?? 0) + 1;
                for (const w of writes)
                  if (w.op === 'delete')
                    adds[w.model] = (adds[w.model] ?? 0) - 1;
                if (this.caps) await this.caps.checkAdd(adds, tx, true);
                let n = 0;
                for (const w of writes) {
                  if (w.op === 'create')
                    await this.create(
                      w.model,
                      w.data ?? {},
                      { capChecked: true },
                      tx,
                    );
                  else if (w.op === 'update')
                    await this.update(w.model, String(w.id), w.data ?? {}, tx);
                  else await this.remove(w.model, String(w.id), tx);
                  n++;
                }
                return n;
              },
            );
          } finally {
            this.caps?.invalidate();
          }
        });
        if (applied === null) {
          if (attempt >= METHOD_RETRIES)
            throw new AppError(
              `method ${model}.${method}() could not run: the data kept changing underneath it, nothing was applied; try again`,
            );
          continue;
        }
        return { result: out.result, writes, applied, snapshot };
      } catch (e) {
        if (e instanceof AppError && /kept changing/.test(e.message)) throw e;
        if (e instanceof AppLimitError) throw e;
        if (e instanceof PermissionDeniedError) throw e;
        throw new AppError(
          `method ${model}.${method}() failed, none of its ${writes.length} writes were applied: ${(e as Error).message}`,
        );
      }
    }
  }

  /** Run capped writes one at a time (no-op without a row cap). */
  private locked<T>(fn: () => Promise<T>): Promise<T> {
    return this.caps ? this.caps.withWriteLock(fn, this.db) : fn();
  }

  /** Reads only: records exist, required fields are present, references resolve. */
  private async checkWrites(writes: Write[], db: Handle = this.db) {
    this.requireWriteSlugs(writes);
    for (const w of writes) {
      if (w.op === 'create')
        await this.coerce(w.model, w.data ?? {}, true, true, db);
      else {
        if (!(await (await this.collection(w.model, db)).get(String(w.id))))
          throw new AppError(`no ${w.model} ${w.id}`);
        if (w.op === 'update')
          await this.coerce(
            w.model,
            w.data ?? {},
            false,
            true,
            db,
            String(w.id),
          );
      }
    }
  }
}

function toIso(v: unknown) {
  return v instanceof Date ? v.toISOString() : (v ?? null);
}

export type { MethodOutput };
