// Process-wide holders: where the shell gets its database, its data root and
// the app hosts (the user app's runtime). Everything server-side reaches
// them through here, so tests can configure a temp directory and a SQLite
// database without SvelteKit.
//
// TWO profiles (`ShellContext.profile`, the app-runtime profile):
//
// - `local` (the desktop and every test that does not say otherwise): ONE
//   owner and ONE app. The live host's `dataDir` is `<data root>/user-app`, a
//   plain directory inside the app-runtime data root, so the encrypted backup
//   that seals the root also seals app.db, snapshots and archives. No
//   symlinks. An open draft is a second host over `<data root>/user-app-draft`,
//   made and removed only by the engine (`forkDraft` / `discard`).
// - `cloud`: MANY owners, each with their own app. Every holder below is keyed
//   by the TENANT of the request (read from the verified session's tenant
//   context, never from a header, URL or body). The tenant's app is the
//   `App` row of that tenant (the tenant-to-app mapping), its data lives in
//   `<root>/tenants/<tenant id>/<app id>` and its draft copy next to it in
//   `<app id>-draft`, both validated ids under the configured root. A request
//   with no tenant refuses (401); nothing falls back to "the" app.
//
// TWO copies, never a "current" one: `getHost()` is the LIVE host, always;
// the draft host is reachable only through `hostFor('draft')` /
// `getDraftSlot()`, which callers reach by naming the copy (see target.ts).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCurrentTenant, withTenant } from '@happyvertical/smrt-tenancy';
import { TenantCollection } from '@happyvertical/smrt-users';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { AppClaim, DatabaseConfig } from '../../engine/db/index.ts';
import { useWindowsBuiltinSqlite } from '../../engine/db/sqlite-storage.ts';
import { CapacityError } from '../../engine/errors.ts';
import {
  AppHost,
  type AppLimits,
  type DowngradeToSqliteResult,
  discardOrphanDraft,
  downgradeUserAppToSqlite,
  EngineError,
  HOSTED_YOUNG_MB,
  type HostOptions,
  isMigratedToPostgres,
  type LimitNotice,
  type MethodCodeGate,
  type MethodExecutor,
  type MigrateToPostgresResult,
  migrateUserAppToPostgres,
  refusedMethodExecutor,
  selectWorker,
  suppliedWorkerMode,
  type WorkerLimits,
  type WorkerModeInfo,
} from '../../engine/index.ts';
import { AppDraftCollection } from '../objects/AppDraft.ts';
import { AppImportCollection } from '../objects/AppImport.ts';
import { ApprovalCollection } from '../objects/Approval.ts';
import { ChangeBatchCollection } from '../objects/ChangeBatch.ts';
import { ChangeCardCollection } from '../objects/ChangeCard.ts';
import {
  CLOUD_WORKBOOK_HOLD,
  CloudWorkbookImportCollection,
} from '../objects/CloudWorkbookImport.ts';
import { versionSummary } from '../ui/command-summary.ts';
import { DEFAULT_OP_DEADLINE_MS } from './app-limits-env.ts';
import { publish, setTenantScopedEvents } from './events.ts';
import {
  HOST_OVERHEAD,
  HostLifecycle,
  type HostLifecyclePolicy,
  type HostMetrics,
} from './host-lifecycle.ts';
import { recordLimitNotice } from './limit-notices.ts';
import { offeredPackages, setOfferedPackages } from './offered-packages.ts';
import { assertOwner, PolicyError } from './owner.ts';
import {
  bindAmbientShellScope,
  isPostgresHandle,
  requireShellTenancy,
  tenantBoundDb,
} from './shell-tenancy.ts';
import type { Target } from './target.ts';
import { DraftVersionStore, ShellVersionStore } from './version-store.ts';

/** Where the open draft's copy lives under the data root (local profile). */
export const DRAFT_DIRNAME = 'user-app-draft';

/** The runtime profile the shell runs under. */
export type ShellProfile = 'local' | 'cloud';

/** The open draft as the shell holds it. */
export interface DraftSlot {
  id: string;
  name: string;
  /** The draft's data directory. */
  dir: string;
  /** The draft host; null when it could not be opened (see `problem`). */
  host: AppHost | null;
  /** Why `host` is null, or null. */
  problem: string | null;
  /** A workflow owns this draft until its proof passes. */
  hold?: string | null;
  holdReason?: 'workbook_import' | 'cloud_workbook_import';
}

export interface ShellContext {
  /** The shell's database (shell.db: users, App, AppVersion, Approval). */
  db: () => Promise<DatabaseInterface>;
  /** The app-runtime data root. */
  dataRoot: () => Promise<string>;
  /**
   * The runtime's secrets master key (created once on the local profile and
   * kept in its vault key store; `SMRT_SECRET_MASTER_KEY` always wins). Never
   * logged or sent anywhere.
   */
  secretMasterKey?: () => Promise<string | null>;
  /**
   * Desktop only: whether this person, in this tenant, is the owner of this
   * installation now (app-runtime's `mcpTokens.isOwnerSession`): they hold
   * `installation.owner` in the main tenant. The owner role of another tenant
   * is not enough. The owner check of every route follows it. Absent (tests):
   * no phone is served, and that check asks for the tenant's owner role.
   */
  installationOwner?: (person: {
    userId: string;
    tenantId: string;
  }) => Promise<boolean>;
  /** Override the app worker entry (tests; defaults to the engine's own). */
  workerUrl?: URL | string;
  /** V8 limits of each app worker thread (engine default when absent). */
  workerLimits?: WorkerLimits;
  /**
   * Cloud only (#5503): the per-app caps (`AppLimits`) of one tenant's app,
   * passed to its live host and to a draft host reopened after a restart (a
   * draft forked from live inherits them from the engine). Called each time an
   * app opens, so a change of plan applies on the next open. Absent, or
   * returning undefined: no caps. The desktop never calls it.
   */
  appLimits?: (
    tenantId: string,
  ) => AppLimits | undefined | Promise<AppLimits | undefined>;
  /**
   * Cloud only (#5194): whether a tenant may run app-authored method code
   * (the `app.methods` entitlement). Handed to the tenant's live host and to a
   * draft host reopened after a restart (a draft forked from live inherits it
   * from the engine); asked by the engine on each call, so a change of plan
   * applies at once. Absent: method code always runs, with no lookup. The
   * desktop never has one.
   */
  methodCode?: MethodCodeGate;
  /**
   * Desktop only: asked before each write to the person's live app (#4810),
   * which runs in a worker the runtime's own write gate cannot see
   * (`vault-follow.ts`). A throw refuses the write. The cloud never has one.
   */
  admitAppWrite?: () => Promise<void>;
  /**
   * Cloud only: where a tenant's method code runs. Absent: nowhere, so a cloud
   * tenant's app NEVER runs method code in this process, whatever its database
   * (the engine's own default covers PostgreSQL; this covers a cloud app on
   * SQLite too). The desktop never has one: it keeps the in-process sandbox.
   */
  methodExecutor?: () => MethodExecutor | undefined;
  /**
   * How many apps one process keeps open (#5192): idle eviction, a cap on
   * open apps, a cap on concurrent wakes. Honoured by the `cloud` profile only;
   * absent (the desktop, every test that does not choose) the host is opened
   * once and kept, exactly as before.
   */
  lifecycle?: HostLifecyclePolicy;
  /**
   * The app-runtime profile. Absent means `local` (the desktop, and every
   * test that does not choose). A function that throws or rejects leaves the
   * shell unusable: it never falls back to `local`.
   */
  profile?: () => ShellProfile | Promise<ShellProfile>;
  /**
   * Cloud only: where each app's DATA lives on PostgreSQL, one schema per app
   * (the engine's layout). `config(schema)` is the app's database config;
   * `provision(schema)` creates the schema (idempotent), because the engine
   * never creates one. Absent: the app's data is a SQLite file in its
   * directory under the data root (tests, and a deployment with no server
   * for the apps yet). The desktop ignores it: it never leaves SQLite.
   *
   * With separate runtime and admin credentials (#5188, `app-database.ts`),
   * `config(schema)` names the runtime login in `connection`, the admin
   * credentials in `admin` and the app roles in `roles`, and `provision`
   * also creates and grants those roles and refuses a runtime login that is
   * too powerful.
   */
  appDatabase?: {
    config: (schema: string) => DatabaseConfig;
    provision: (schema: string) => Promise<void>;
  };
  /** Cloud only (#5197 G1): `TENANT_BASE_DOMAIN` for subdomain guest resolution. */
  tenantBaseDomain?: () => string | undefined;
  /** Cloud only (#5197 G1): trusted reverse-proxy hops for client IP / host (default 0). */
  trustedProxyHops?: () => number;
  /** Session cookie name so guest admission refuses any cookie-bearing request. */
  sessionCookieName?: () => string | undefined;
  /**
   * The SMRT packages whose recipes an app here may turn on (package names),
   * and where they are found (`offered-packages.ts`). The product decides;
   * the shell names none. Absent: what the environment says
   * (`SMRT_APP_SHELL_PACKAGES`), which is nothing unless a product set it.
   */
  packages?: readonly string[];
  packagesFrom?: URL | string;
  /**
   * Document intake (`documents.ts`): the owner adds PDFs, kept and read on
   * this computer. The product decides; off unless it says so. Absent: what
   * the environment says (`SMRT_APP_SHELL_DOCUMENTS=1`). Desktop only.
   */
  documents?: boolean;
}

/** Everything the shell holds for one app (one tenant's, or the local one). */
interface Holder {
  key: string;
  /** Cloud: the tenant of the app. Local: null. Directories and events use it. */
  tenantId: string | null;
  /**
   * The tenant the stores pin to: `tenantId` in cloud; on the desktop the
   * installation's one tenant (null when there is not exactly one), so a
   * store's reads and writes always sit in the same tenant whatever context
   * the caller (a request, an import job) happens to be in.
   */
  pin: string | null;
  hostPromise: Promise<AppHost> | null;
  hostRef: AppHost | null;
  storeRef: ShellVersionStore | null;
  slotRef: DraftSlot | null;
  /** Where the draft copy goes (known once the live host is open). */
  draftDir: string | null;
  /** Cloud on PostgreSQL: the live app's database config (its schema); else null (SQLite files). */
  database: DatabaseConfig | null;
  /** Lifecycle (cloud with a policy): calls inside the app right now. */
  leases: number;
  /** Lifecycle: hosts handed out by `getHost()` whose hand-out lease is running. */
  handouts: number;
  /** Lifecycle: when the app was last asked for or finished a call (ms). */
  lastUsed: number;
  /** Lifecycle: the live host as handed to callers (counts their calls). */
  leasedRef: AppHost | null;
  /**
   * Lifecycle: this app holds one of the places under the cap. Taken
   * atomically in `makeRoom`, before the wake queue; a request that is merely
   * waiting for a place or a wake slot holds none.
   */
  reserved: boolean;
  /** Lifecycle: set while the app is being closed; a wake waits for it. */
  evicting: Promise<void> | null;
  /** Cloud: when the live host finished opening (ms, lifecycle clock); null while closed. Metering only. */
  openedAt: number | null;
}

let context: ShellContext | null = null;
let syncDb: DatabaseInterface | null = null;
let profileCache: ShellProfile | null = null;
const holders = new Map<string, Holder>();
const lifecycle = new HostLifecycle();

export function configureShell(next: ShellContext): void {
  context = next;
  setOfferedPackages(
    next.packages
      ? { packages: next.packages, packagesFrom: next.packagesFrom }
      : undefined,
  );
  profileCache = null;
  lifecycle.configure(next.lifecycle);
}

function requireContext(): ShellContext {
  if (!context)
    throw new Error('the shell is not configured (call configureShell first)');
  return context;
}

/** The profile this process runs under (resolved once, then cached). */
export async function shellProfile(): Promise<ShellProfile> {
  if (profileCache) return profileCache;
  const resolve = requireContext().profile;
  const value = resolve ? await resolve() : 'local';
  if (value !== 'local' && value !== 'cloud')
    throw new Error('the shell profile is not known');
  // Cloud only: every shell model in `required` mode before anything reads it.
  if (value === 'cloud') requireShellTenancy();
  profileCache = value;
  setTenantScopedEvents(value === 'cloud');
  return value;
}

/** The cached profile once `shellProfile()` has resolved; null before. */
export function shellProfileSync(): ShellProfile | null {
  return profileCache;
}

/**
 * Refuse a surface that only exists on the desktop (the loopback owner link,
 * the data-root lease, an engine that runs a program or signs in on the
 * server's own machine). In the cloud profile it is a 404, as if the route did
 * not exist.
 */
export async function requireLocalProfile(what: string): Promise<void> {
  if ((await shellProfile()) !== 'local')
    throw new EngineError(
      `${what} is not available in the hosted app`,
      'not_found',
    );
}

/** Whether this person owns this desktop installation now; read live. */
export async function isLocalInstallationOwner(person: {
  userId: string;
  tenantId: string;
}): Promise<boolean> {
  if ((await shellProfile()) !== 'local') return false;
  return (await requireContext().installationOwner?.(person)) === true;
}

/**
 * Whether the running shell can ask who owns the installation: the desktop,
 * whose one app belongs to the installation. `smrt.ts` always configures it.
 */
export async function hasInstallationOwners(): Promise<boolean> {
  return (
    (await shellProfile()) === 'local' &&
    requireContext().installationOwner !== undefined
  );
}

/**
 * Whether the product turned document intake on. Says nothing about the
 * profile: `documents.ts` also asks for the desktop.
 */
export function documentsConfigured(): boolean {
  return (
    context?.documents ?? process.env.SMRT_APP_SHELL_DOCUMENTS?.trim() === '1'
  );
}

/** The counterpart: a surface that only exists in the cloud profile. */
export async function requireCloudProfile(what: string): Promise<void> {
  if ((await shellProfile()) !== 'cloud')
    throw new EngineError(`${what} is not available here`, 'not_found');
}

/**
 * The shell's database. In the hosted app it is handed out only inside a
 * tenant's own context: the shell models are scoped to a tenant by that
 * context, so a path that reached the database with none would read every
 * tenant's rows. It refuses instead (401).
 */
export async function getShellDb(): Promise<DatabaseInterface> {
  const cloud = (await shellProfile()) === 'cloud';
  if (cloud) requestTenant();
  const base = await requireContext().db();
  // Cloud on PostgreSQL: every operation carries the tenant to the database's
  // row-level security (shell-tenancy.ts). SQLite (tests) has no policies.
  const db = cloud && isPostgresHandle(base) ? tenantBoundDb(base) : base;
  syncDb = db;
  return db;
}

async function hasCloudWorkbookStorage(
  db: DatabaseInterface,
  database: DatabaseConfig | null,
): Promise<boolean> {
  return (
    database?.kind === 'postgres' &&
    (db as { engine?: string }).engine === 'postgres' &&
    (await db.tableExists('cloud_workbook_imports'))
  );
}

/** Optional workbook state on the currently open cloud app. */
export async function getCloudWorkbookDb(): Promise<DatabaseInterface | null> {
  if ((await shellProfile()) !== 'cloud') return null;
  await getHost();
  const db = await getShellDb();
  const { database } = await currentHolder();
  return (await hasCloudWorkbookStorage(db, database)) ? db : null;
}

/**
 * The database for the sign-in flow, which runs before any tenant context
 * exists. Cloud profile only, and only `accounts.ts` / `cloud-auth.ts` (the
 * global user, tenant and membership tables) may use it: the shell's own
 * tenant-scoped models go through {@link getShellDb}.
 */
export async function getAccountsDb(): Promise<DatabaseInterface> {
  await requireCloudProfile('Sign-in with an account');
  return requireContext().db();
}

/**
 * Base database handle for fail-closed guest admission and catalog posture
 * verification (#5197 G1). Cloud profile only.
 */
export async function getGuestBaseDb(): Promise<DatabaseInterface> {
  await requireCloudProfile('Guest access');
  return requireContext().db();
}

export function getAppDatabaseProvider(): ShellContext['appDatabase'] {
  return context?.appDatabase;
}

export function getGuestTenantBaseDomain(): string | undefined {
  const raw =
    context?.tenantBaseDomain !== undefined
      ? context.tenantBaseDomain()
      : process.env.TENANT_BASE_DOMAIN;
  const trimmed = raw
    ?.trim()
    .toLowerCase()
    .replace(/^\.+|\.+$/g, '');
  return trimmed ? trimmed : undefined;
}

export function getTrustedProxyHops(): number {
  if (context?.trustedProxyHops) {
    const n = context.trustedProxyHops();
    return Number.isSafeInteger(n) && n >= 0 ? n : 0;
  }
  const envRaw = process.env.SMRT_APP_SHELL_TRUSTED_PROXY_HOPS;
  if (!envRaw) return 0;
  const parsed = Number(envRaw.trim());
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

export function getConfiguredSessionCookieName(): string | undefined {
  return context?.sessionCookieName?.();
}

/** The runtime's secrets master key, or null when it supplies none. */
export async function getShellSecretMasterKey(): Promise<string | null> {
  const provide = requireContext().secretMasterKey;
  return provide ? provide() : null;
}

/** The shell database once `getShellDb()` has resolved. For sync thunks. */
export function shellDbSync(): DatabaseInterface {
  if (!syncDb) throw new Error('the shell database is not open yet');
  return syncDb;
}

export function dataRoot(): Promise<string> {
  return requireContext().dataRoot();
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A tenant or app id safe to use as a directory name, or a refusal. */
export function safeId(value: unknown, what: string): string {
  if (typeof value !== 'string' || !ID.test(value))
    throw new Error(`${what} is not a valid id`);
  return value.toLowerCase();
}

/**
 * The directories of one tenant's app under the configured root: the live
 * data and the draft copy beside it. Both are checked to lie inside
 * `<root>/tenants/<tenant id>`; ids are validated, never a path from input.
 */
export function tenantAppDirs(
  root: string,
  tenantId: string,
  appId: string,
): { live: string; draft: string } {
  const tenant = safeId(tenantId, 'the tenant');
  const app = safeId(appId, 'the app');
  const base = resolve(root, 'tenants', tenant);
  const live = join(base, app);
  const draft = join(base, `${app}-draft`);
  for (const dir of [live, draft])
    if (!resolve(dir).startsWith(base + sep))
      throw new Error('the app directory is outside its tenant directory');
  return { live, draft };
}

/**
 * The PostgreSQL schema of one tenant's app: `app_` and 32 hex of
 * sha256(tenant id, app id). Derived from the two validated ids only (never from
 * input), a plain lower-case identifier well inside the 63-byte limit, and
 * never shaped like the copies the engine makes (`assertAppSchema`). Two
 * apps of one tenant, or of two tenants, never share one.
 */
export function appSchemaName(tenantId: string, appId: string): string {
  const tenant = safeId(tenantId, 'the tenant');
  const app = safeId(appId, 'the app');
  const digest = createHash('sha256')
    .update(`${tenant}\0${app}`)
    .digest('hex')
    .slice(0, 32);
  return `app_${digest}`;
}

/**
 * Which worker this shell boots apps from and why (#6349). One resolver with
 * the engine (`selectWorker`); the adapter-node build inlines the engine, so
 * the bundle is also looked for beside the published `engine/worker`.
 */
function workerSelection(): { url: URL | string } & WorkerModeInfo {
  const configured = requireContext().workerUrl;
  if (configured) return { url: configured, ...suppliedWorkerMode(configured) };
  return selectWorker({
    near: [
      import.meta.url,
      () => import.meta.resolve('@happyvertical/smrt-app-shell/engine/worker'),
    ],
    source: () => {
      // From source (dev, tests) the worker sits next to the engine; from a
      // build it is the package's published engine worker.
      const local = new URL('../../engine/app-worker.ts', import.meta.url);
      if (existsSync(fileURLToPath(local))) return local;
      return new URL(
        import.meta.resolve('@happyvertical/smrt-app-shell/engine/worker'),
      );
    },
  });
}

function workerUrl(): URL | string {
  return workerSelection().url;
}

/** `{ mode, reason }` of the worker the shell boots apps from (health payload). */
export function workerModeInfo(): WorkerModeInfo {
  const { mode, reason } = workerSelection();
  return { mode, reason };
}

/**
 * The tenant of the running request, from the verified session's tenant
 * context. Cloud only; a request with none is refused.
 */
function requestTenant(): string {
  const tenantId = getCurrentTenant()?.tenantId;
  if (!tenantId) throw new PolicyError(401, 'sign in first');
  return safeId(tenantId, 'the tenant');
}

function holderOf(key: string, tenantId: string | null): Holder {
  let holder = holders.get(key);
  if (!holder) {
    holder = {
      key,
      tenantId,
      pin: tenantId,
      hostPromise: null,
      hostRef: null,
      storeRef: null,
      slotRef: null,
      draftDir: null,
      database: null,
      leases: 0,
      handouts: 0,
      lastUsed: lifecycle.now(),
      leasedRef: null,
      reserved: false,
      evicting: null,
      openedAt: null,
    };
    holders.set(key, holder);
  }
  return holder;
}

/** The holder of the running request (async: resolves the profile). */
async function currentHolder(): Promise<Holder> {
  if ((await shellProfile()) === 'local') return holderOf('local', null);
  const tenantId = requestTenant();
  return holderOf(tenantId, tenantId);
}

/** The key `currentHolderSync` would use, without creating the holder. */
function currentHolderKeySync(): string {
  const profile = profileCache;
  if (!profile) throw new Error('the shell profile is not resolved yet');
  return profile === 'local' ? 'local' : requestTenant();
}

/** Sync form, for the few sync callers; the profile is cached by then. */
function currentHolderSync(): Holder {
  const profile = profileCache;
  if (!profile) throw new Error('the shell profile is not resolved yet');
  if (profile === 'local') return holderOf('local', null);
  const tenantId = requestTenant();
  return holderOf(tenantId, tenantId);
}

/** Republish a host's events on the bus, tagged with the copy they came from. */
export function wireHostEvents(
  host: AppHost,
  target: Target,
  tenantId: string | null = null,
): void {
  let previous = host.def;
  host.on('changed', (e: { version: number; summary: string }) => {
    const summary = versionSummary(e.summary, previous, host.def);
    previous = host.def;
    publish(
      {
        type: 'changed',
        target,
        version: e.version,
        summary,
      },
      tenantId,
    );
  });
  host.on('records', (e: { model: string | null }) =>
    publish({ type: 'records', target, model: e.model }, tenantId),
  );
  // A cap or limit refused a request: the owner is told (#5198). A draft is the
  // owner's own working copy, so only the live app speaks.
  if (target === 'live')
    host.on('limit', (notice: LimitNotice) =>
      recordLimitNotice(tenantId, notice),
    );
}

/**
 * The profile's young generation default under the operator's limits: cloud
 * 4 MiB ({@link HOSTED_YOUNG_MB}), the desktop the engine's 16. An explicit
 * `youngMb` (process-wide) wins.
 * @internal exported for tests
 */
export function withProfileYoungDefault(
  profile: ShellProfile | null,
  limits: WorkerLimits | undefined,
): WorkerLimits | undefined {
  return profile === 'cloud' ? { youngMb: HOSTED_YOUNG_MB, ...limits } : limits;
}

/**
 * The worker limits with the connection budget (#5464, #5188): every
 * PostgreSQL worker's operations go through the process's one shared pool
 * (`HostLifecycle.brokerPool`), whose connections are reserved once. Only a
 * hosted process (a lifecycle policy, or PostgreSQL for apps) counts; nothing
 * else changes.
 */
function budgetedLimits(): WorkerLimits | undefined {
  const ctx = requireContext();
  // Resolved once, here, never in the worker. Young generation, first set wins:
  // the app's `AppLimits.workerYoungMb` (the engine applies it over this), then
  // the process-wide `ctx.workerLimits.youngMb` (SMRT_APP_SHELL_WORKER_YOUNG_MB),
  // then the profile default: the cloud's hosted 4 MiB, the desktop's engine 16.
  const base = withProfileYoungDefault(shellProfileSync(), ctx.workerLimits);
  // A hosted process with PostgreSQL for its apps always shares one bounded
  // pool (#5188), counted in the budget when there is one; a lifecycle policy
  // alone also keeps the per-host overhead accounting.
  return lifecycleOn() || ctx.appDatabase
    ? {
        // Hosted PostgreSQL: a user's operation never stays open without end
        // (boot, migration and snapshots are not bound by the default).
        ...(ctx.appDatabase
          ? { dataOpDeadlineMs: DEFAULT_OP_DEADLINE_MS }
          : {}),
        ...base,
        connections: lifecycle.workerBudget,
      }
    : base;
}

/**
 * Reserve what a host holds beside its workers' pools (`HOST_OVERHEAD`: the
 * claim and an admin connection) while it is open. Refused at once when the
 * budget has no room; returned on `close`, `discardIfEmpty` that succeeds, and a
 * failed open (`discard` closes). Server PostgreSQL only.
 * @internal exported for tests
 */
export async function withConnections(
  database: DatabaseConfig | null,
  kind: keyof typeof HOST_OVERHEAD,
  open: () => Promise<AppHost>,
): Promise<AppHost> {
  if (database?.kind !== 'postgres' || !lifecycleOn()) return open();
  const release = lifecycle.takeConnections(HOST_OVERHEAD[kind]);
  let host: AppHost;
  try {
    host = await open();
  } catch (e) {
    release();
    throw e;
  }
  const close = host.close.bind(host);
  host.close = async () => {
    try {
      await close();
    } finally {
      release();
    }
  };
  const discardIfEmpty = host.discardIfEmpty.bind(host);
  host.discardIfEmpty = async () => {
    const gone = await discardIfEmpty();
    if (gone) release();
    return gone;
  };
  return host;
}

/**
 * The tenant an app host serves (#5188): every call into it carries a principal
 * of this tenant. Cloud: the holder's tenant. Desktop: the installation's one
 * tenant (the store pin), else the tenant of the request that opens the app.
 * With none the engine's desktop default applies and no owner's call matches.
 */
function hostTenant(tenant: string | null): { tenantId?: string } {
  const id = tenant ?? getCurrentTenant()?.tenantId;
  return id ? { tenantId: id } : {};
}

/** drafts.ts: open a draft worker for the current app under the connection budget. */
export async function withDraftConnections(
  open: () => Promise<AppHost>,
): Promise<AppHost> {
  return withConnections((await currentHolder()).database, 'draft', open);
}

/**
 * Open a draft's host. `autoApprove` (risky changes need no approval) is the
 * draft's alone: the engine refuses it unless `dir` holds its draft marker, so
 * this call can never hand it to the live host.
 */
export function openDraftHost(
  db: DatabaseInterface,
  id: string,
  dir: string,
  pin: string | null = null,
  database: DatabaseConfig | null = null,
  appLimits?: AppLimits,
  /** The live host's claim, lent for the draft's store writes (#5486); never released by the draft. */
  claim?: AppClaim,
  methodCode?: MethodCodeGate,
  methods?: MethodExecutor,
): Promise<AppHost> {
  return withConnections(database, 'draft', () =>
    AppHost.open(dir, {
      autoApprove: true,
      store: new DraftVersionStore(db, id, pin),
      ...(claim ? { claim } : {}),
      ...hostTenant(pin),
      workerUrl: workerUrl(),
      workerLimits: budgetedLimits(),
      ...(appLimits ? { appLimits } : {}),
      ...(methodCode ? { methodCode } : {}),
      ...(methods ? { methods } : {}),
      ...offeredPackages(),
      // A draft on PostgreSQL reopens with the LIVE app's config; its own
      // schema comes from the marker in `dir`.
      ...(database ? { database } : {}),
    }),
  );
}

/**
 * Run `work` on the draft rows. On a live host with a fenced claim it is one
 * claim transaction (#5486): the claim's proof comes first, so a host that lost
 * its claim changes no draft row, whoever holds the app now.
 */
export async function withDraftRows<T>(
  live: AppHost,
  work: (drafts: AppDraftCollection) => Promise<T>,
): Promise<T> {
  if (live.lendableClaim)
    return live.claimTransaction(async (tx) => {
      if (
        (await shellProfile()) === 'cloud' &&
        isPostgresHandle(await getShellDb())
      )
        await bindAmbientShellScope(tx);
      return work(
        await AppDraftCollection.create({ db: tx as DatabaseInterface }),
      );
    });
  return work(await AppDraftCollection.create({ db: await getShellDb() }));
}

/**
 * After the live host is open: settle drafts a restart interrupted, and if one
 * is open, FREEZE live structure again (the freeze is not persisted) and
 * reopen the draft host. A draft whose copy cannot be opened still counts as
 * open (live stays frozen) with `problem` saying why; the owner discards it.
 */
async function adoptDraft(
  holder: Holder,
  db: DatabaseInterface,
  live: AppHost,
  dir: string,
  database: DatabaseConfig | null,
): Promise<void> {
  const drafts = await AppDraftCollection.create({ db });
  const now = new Date().toISOString();
  const rows = await drafts.list({ limit: 1000 });
  // On a host with a claim these writes are one claim transaction (#5486): a
  // host that lost its claim marks no draft discarded, whoever holds it now.
  const discard = async (list: typeof rows, note: string) => {
    if (!list.length) return;
    await withDraftRows(live, async (coll) => {
      for (const r of list) {
        const row = (await coll.get(r.id as string)) ?? r;
        row.status = 'discarded';
        row.note = note;
        row.endedAt = now;
        await row.save();
      }
    });
  };
  await discard(
    rows.filter((r) => r.status === 'starting'),
    'the start did not finish',
  );
  const open = rows
    .filter((r) => r.status === 'open')
    .sort((a, b) => (String(a.createdAt) < String(b.createdAt) ? 1 : -1));
  await discard(open.slice(1), 'another draft was open');
  const row = open[0];
  if (!row) {
    // A copy nothing refers to any more (a crash after a publish or discard
    // was recorded): the engine removes it, and only if it is one of its own.
    if (existsSync(dir))
      try {
        await discardOrphanDraft(
          dir,
          database ?? undefined,
          live.lendableClaim,
        );
      } catch {
        // not removable (no marker, a symlink): left alone, never forced
      }
    return;
  }
  live.setFrozen(true);
  const slot: DraftSlot = {
    id: row.id as string,
    name: row.name,
    dir,
    host: null,
    problem: null,
  };
  const cloud = (await shellProfile()) === 'cloud';
  const pending = cloud
    ? (await hasCloudWorkbookStorage(db, database))
      ? (
          await (
            await CloudWorkbookImportCollection.create({ db })
          ).list({
            where: {
              draftId: slot.id,
              ownerId: row.createdBy,
            },
            select: ['status'],
            limit: 1,
          })
        ).some(
          (entry) => entry.status === 'pending' || entry.status === 'failed',
        )
      : false
    : (
        await (
          await AppImportCollection.create({ db })
        ).list({
          where: { draftId: slot.id },
          limit: 1,
        })
      ).some(
        (entry) => !['review', 'published', 'discarded'].includes(entry.status),
      );
  if (pending) {
    slot.hold = cloud
      ? CLOUD_WORKBOOK_HOLD
      : 'The workbook import is still being checked. Return to Import to finish or discard it.';
    slot.holdReason = cloud ? 'cloud_workbook_import' : 'workbook_import';
  }
  holder.slotRef = slot;
  // SQLite: the copy is a file. PostgreSQL: a schema; the directory (its
  // marker) is what is left to look for here, and opening checks the rest.
  if (!existsSync(database ? dir : join(dir, 'app.db'))) {
    slot.problem = 'the draft copy is missing from the data folder';
    return;
  }
  try {
    const draft = await openDraftHost(
      db,
      slot.id,
      dir,
      holder.pin,
      database,
      await appLimitsOf(holder),
      live.lendableClaim,
      methodCodeOf(holder),
      methodsOf(holder),
    );
    wireHostEvents(draft, 'draft', holder.tenantId);
    slot.host = lifecycleOn() ? leased(holder, draft) : draft;
  } catch (e) {
    // No connections left is the server's state, never a verdict on the
    // draft: refuse the open (openLive closes live), so a retry can adopt it.
    if (e instanceof CapacityError) throw e;
    slot.problem = `the draft cannot be opened: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/** The desktop's one tenant, or null when there is not exactly one. */
async function soleTenantId(db: DatabaseInterface): Promise<string | null> {
  try {
    const tenants = await (await TenantCollection.create({ db })).list({
      limit: 2,
    });
    return tenants.length === 1 ? ((tenants[0].id as string) ?? null) : null;
  } catch {
    return null;
  }
}

/** Where this holder's live data lives, and its draft copy. Creates the live directory. */
async function directoriesFor(
  holder: Holder,
  store: ShellVersionStore,
): Promise<{ live: string; draft: string }> {
  const root = await dataRoot();
  if (holder.tenantId === null)
    return {
      live: join(root, 'user-app'),
      draft: join(root, DRAFT_DIRNAME),
    };
  // The tenant's app: its `App` row is the tenant-to-app mapping. One app per
  // tenant today; the directory is keyed by the app's own id so a tenant can
  // hold several later.
  const app = await store.appRow();
  return tenantAppDirs(root, holder.tenantId, app.id as string);
}

/**
 * Cloud with `appDatabase`: the tenant's app on PostgreSQL, in its own schema
 * (created here, once, before the engine opens it). Otherwise null: the app is
 * a SQLite file in its directory (the desktop, and tests with no server).
 */
async function liveDatabase(
  holder: Holder,
  store: ShellVersionStore,
  liveDir: string,
): Promise<DatabaseConfig | null> {
  const provider = requireContext().appDatabase;
  if (!provider || holder.tenantId === null) return null;
  const app = await store.appRow();
  const schema = appSchemaName(holder.tenantId, app.id as string);
  // An app that already lives in a SQLite file is never opened on a new, empty
  // PostgreSQL schema: its rows would seem to vanish and new writes would
  // diverge from the file. Fail closed until the explicit migration
  // (`migrateOwnAppToPostgres`, #5193) has moved it AND its schema still
  // holds it. A PostgreSQL app keeps no app.db.
  if (
    existsSync(join(liveDir, 'app.db')) &&
    !(await isMigratedToPostgres(liveDir, provider.config(schema)))
  )
    throw new EngineError(
      'this app still lives in a SQLite file; an explicit migration to PostgreSQL is required before it can open',
      'refused',
    );
  await provider.provision(schema);
  return provider.config(schema);
}

/**
 * Refuse while the tenant has an open draft (working copy), waiting changes or
 * an unsettled approval, none of which a move carries (#5193); each is named so
 * the owner knows what to settle. `moving` completes "before ...".
 */
export async function assertNothingPending(
  db: DatabaseInterface,
  tenant: string,
  draft: string,
  moving: 'migrating' | 'receiving an app' | 'going back to the desktop',
): Promise<void> {
  if (existsSync(draft))
    throw new EngineError(
      `an open draft (working copy) exists; apply or discard it before ${moving}`,
      'refused',
    );
  const pending = await withTenant(
    { tenantId: tenant, permissions: new Set<string>() },
    async () => ({
      changes: await hasWaitingChanges(db),
      approvals: await hasUnsettledApprovals(db),
    }),
  );
  if (pending.changes)
    throw new EngineError(
      `changes are waiting; apply or discard them before ${moving}`,
      'refused',
    );
  if (pending.approvals)
    throw new EngineError(
      `an approval is unsettled (pending, accepted, executing, or approved with no result, i.e. a crashed execution); decide it before ${moving}`,
      'refused',
    );
}

/**
 * Migrate one tenant's SQLite app into its PostgreSQL schema (#5193), so the
 * refusal above clears. Idempotent and safe to rerun after any crash; the
 * SQLite file is only read and stays as the backup. Refuses (nothing written)
 * unless: the cloud profile has `appDatabase`, no changes wait and no working
 * copy exists (neither is carried). The tenant, app and
 * schema come from the shell's own rows, never from input.
 *
 * Run by the operator command (`operator.ts`), which verifies the user is the
 * tenant's owner and calls this inside that owner's scope; there is no owner route.
 */
export async function migrateOwnAppToPostgres(): Promise<MigrateToPostgresResult> {
  const provider = requireContext().appDatabase;
  if (!provider)
    throw new EngineError(
      'there is no PostgreSQL database for apps configured',
      'refused',
    );
  // The caller's own tenant, from the verified principal; never an argument.
  const tenant = safeId((await assertOwner()).tenantId, 'the tenant');
  const db = await getShellDb();
  const store = new ShellVersionStore(db, tenant);
  const app = await store.appRow();
  const { live, draft } = tenantAppDirs(
    await dataRoot(),
    tenant,
    app.id as string,
  );
  await assertNothingPending(db, tenant, draft, 'migrating');
  const schema = appSchemaName(tenant, app.id as string);
  return migrateUserAppToPostgres({
    dataDir: live,
    tenantId: tenant,
    database: provider.config(schema),
    versions: await store.list(),
    provision: () => provider.provision(schema),
    ...offeredPackages(),
  });
}

/**
 * Take the signed-in owner's migrated app back to its kept `app.db` (#5193),
 * only while it has taken no writes on PostgreSQL since the migration
 * (`HostedWritesError` otherwise, nothing changed). The same refusals as the
 * move (an open draft, waiting changes, an unsettled approval) apply, and a host
 * holding the app refuses it. Run by the operator command inside the verified
 * owner's scope; the tenant is that owner's, never an argument.
 */
export async function downgradeOwnAppToSqlite(): Promise<DowngradeToSqliteResult> {
  const provider = requireContext().appDatabase;
  if (!provider)
    throw new EngineError(
      'there is no PostgreSQL database for apps configured',
      'refused',
    );
  const tenant = safeId((await assertOwner()).tenantId, 'the tenant');
  const db = await getShellDb();
  const store = new ShellVersionStore(db, tenant);
  const app = await store.appRow();
  const { live, draft } = tenantAppDirs(
    await dataRoot(),
    tenant,
    app.id as string,
  );
  await assertNothingPending(db, tenant, draft, 'going back to the desktop');
  // The tenant's open app in this process goes first (refused while a call is
  // inside it); another process holding it is refused by the engine's claim.
  await closeOwnApp();
  return downgradeUserAppToSqlite({
    dataDir: live,
    database: provider.config(appSchemaName(tenant, app.id as string)),
    versions: await store.list(),
    ...offeredPackages(),
  });
}

/** The hosted PostgreSQL provider for apps, or a refusal when none is configured. */
export function requireAppDatabase(): NonNullable<ShellContext['appDatabase']> {
  const provider = requireContext().appDatabase;
  if (!provider)
    throw new EngineError(
      'there is no PostgreSQL database for apps configured',
      'refused',
    );
  return provider;
}

/**
 * Hosted: close the signed-in tenant's app (live and draft host) and forget its
 * holder, so the next request opens it fresh. For the one operation that
 * installs data under a closed app (`receive-user-app.ts`, #5193). Refused while
 * a call is inside the app.
 */
export async function closeOwnApp(): Promise<void> {
  await shellProfile();
  const holder = holders.get(currentHolderKeySync());
  if (!holder) return;
  if (holder.leases > 0 || holder.handouts > 0 || holder.slotRef?.hold)
    throw new EngineError('the app is in use; try again', 'refused');
  const pending = holder.hostPromise;
  await holder.slotRef?.host?.close().catch(() => {});
  await (holder.hostRef ?? (await pending?.catch(() => null)))
    ?.close()
    .catch(() => {});
  if (holders.get(holder.key) === holder) holders.delete(holder.key);
}

/**
 * Remove a copy nothing refers to (a crash left it), without the draft being
 * open: on PostgreSQL its schema goes too. The engine removes only what is one
 * of its own drafts.
 */
export async function discardStaleDraft(
  dir: string,
  live?: AppHost,
): Promise<void> {
  const database = (await currentHolder()).database;
  await discardOrphanDraft(dir, database ?? undefined, live?.lendableClaim);
}

/** True when an approval is still waiting to be decided or applied. */
async function hasUnsettledApprovals(db: DatabaseInterface): Promise<boolean> {
  const approvals = await ApprovalCollection.create({ db });
  // `approved` without a result is a crashed execution (the store reads it as
  // executing); with a result it is settled.
  for (const status of ['pending', 'accepted', 'executing'])
    if ((await approvals.list({ where: { status }, limit: 1 })).length)
      return true;
  // Every `approved` row by keyset (stable `id` order, `id > last`): a crashed
  // one cannot be skipped or repeated by paging, however the rows were inserted.
  const page = 200;
  let last: string | null = null;
  for (;;) {
    const rows: Awaited<ReturnType<typeof approvals.list>> =
      await approvals.list({
        where: last
          ? { status: 'approved', 'id >': last }
          : { status: 'approved' },
        orderBy: 'id ASC',
        limit: page,
      });
    if (rows.some((row) => !row.result)) return true;
    if (rows.length < page) return false;
    last = rows[rows.length - 1].id as string;
  }
}

/** True when an open or held batch has an active card. */
async function hasWaitingChanges(db: DatabaseInterface): Promise<boolean> {
  const batches = await ChangeBatchCollection.create({ db });
  const cards = await ChangeCardCollection.create({ db });
  for (const status of ['open', 'held']) {
    for (const batch of await batches.list({ where: { status }, limit: 100 })) {
      const active = await cards.list({
        where: { batchId: batch.id as string, status: 'active' },
        limit: 1,
      });
      if (active.length) return true;
    }
  }
  return false;
}

/**
 * Changes waiting freeze live structure even when their working copy is not
 * open (a restart or a crash mid-rebuild): the cards are the truth, the copy
 * is rebuilt lazily by changes.ts.
 */
async function freezeForWaitingChanges(
  db: DatabaseInterface,
  live: AppHost,
): Promise<void> {
  if (await hasWaitingChanges(db)) live.setFrozen(true);
}

/** The caps of a cloud tenant's app (#5503); none on the desktop. */
async function appLimitsOf(holder: Holder): Promise<AppLimits | undefined> {
  const limits = requireContext().appLimits;
  if (!limits || !holder.tenantId) return undefined;
  return (await limits(holder.tenantId)) ?? undefined;
}

/** The method-code gate of a cloud tenant's app (#5194); none on the desktop. */
function methodCodeOf(holder: Holder): MethodCodeGate | undefined {
  return holder.tenantId ? requireContext().methodCode : undefined;
}

/**
 * Where a cloud tenant's method code runs (decision on #5597): never in this
 * process. The configured executor, or none (every method run is refused);
 * the desktop's holder gets nothing here and keeps the in-process sandbox.
 */
function methodsOf(holder: Holder): MethodExecutor | undefined {
  return holder.tenantId
    ? (requireContext().methodExecutor?.() ?? refusedMethodExecutor)
    : undefined;
}

/** Open one holder's live host: the app, its draft, the freeze. */
async function openLive(holder: Holder): Promise<AppHost> {
  const openStarted = lifecycle.now();
  const db = await getShellDb();
  holder.pin ??= await soleTenantId(db);
  const store = new ShellVersionStore(db, holder.pin);
  const dirs = await directoriesFor(holder, store);
  const database = await liveDatabase(holder, store, dirs.live);
  // SQLite on Windows ARM64 creates and verifies the private directory in
  // AppHost.open before touching anything inside it.
  if (database || !useWindowsBuiltinSqlite())
    mkdirSync(dirs.live, { recursive: true, mode: 0o700 });
  const appLimits = await appLimitsOf(holder);
  const host = await withConnections(database, 'live', () =>
    AppHost.open(dirs.live, {
      store,
      ...hostTenant(holder.tenantId ?? holder.pin),
      workerUrl: workerUrl(),
      workerLimits: budgetedLimits(),
      ...(appLimits ? { appLimits } : {}),
      ...(holder.tenantId
        ? {
            onRequest: requestCounter(holder.tenantId),
            requestCap: requestCapOf(holder.tenantId),
          }
        : {}),
      ...(methodCodeOf(holder) ? { methodCode: methodCodeOf(holder) } : {}),
      ...(holder.tenantId
        ? {}
        : { admitWrite: requireContext().admitAppWrite }),
      ...(methodsOf(holder) ? { methods: methodsOf(holder) } : {}),
      ...(database ? { database } : {}),
      ...offeredPackages(),
    }),
  );
  wireHostEvents(host, 'live', holder.tenantId);
  // A lost claim (#5470) leaves a host that refuses everything: forget it, so
  // the next request opens the app again on a fresh claim.
  host.on('claim-lost', () => void dropLostHost(holder, host));
  try {
    await adoptDraft(holder, db, host, dirs.draft, database);
    await freezeForWaitingChanges(db, host);
    // The change an earlier host of this app left unfinished (#5486) was
    // decided by the open: settle the approval that asked for it. A failure
    // fails the open (below), so nothing is served, and no change can overwrite
    // the persisted outcome, until a later open settles it.
    const recovered = host.recoveredChange;
    if (recovered?.request) {
      const approvals = await import('./approvals.ts');
      try {
        await approvals.settleRecoveredChange({
          request: recovered.request,
          outcome: recovered.outcome,
          partial: recovered.partial,
        });
        await host.acknowledgeRecovery(recovered.id);
      } catch (e) {
        const summary = await approvals
          .getApprovalView(recovered.request)
          .then((v) => v?.summary)
          .catch(() => undefined);
        throw new EngineError(
          `the app cannot open yet: the approval ${recovered.request}${summary ? ` ("${summary}")` : ''} has an unsettled outcome from an interrupted change and could not be settled (${e instanceof Error ? e.message : String(e)}). Try again; nothing is lost.`,
          'refused',
        );
      }
    }
  } catch (e) {
    // Never serve live thawed when we could not tell whether a draft is
    // open: fail the open; the next call retries.
    await holder.slotRef?.host?.close().catch(() => {});
    holder.slotRef = null;
    await host.close().catch(() => {});
    throw e;
  }
  // Tables imported before workbook bookkeeping stopped being required.
  await host.repairLegacyImport().catch(() => 0);
  holder.draftDir = dirs.draft;
  holder.database = database;
  holder.storeRef = store;
  holder.hostRef = host;
  holder.openedAt = lifecycle.now();
  meterWake(holder, holder.openedAt - openStarted);
  if (host.lostClaim) void dropLostHost(holder, host);
  return host;
}

/**
 * Wake/idle-close usage samples (#5199): cloud only, on the HOST's tenant,
 * after the fact and never awaited. The desktop has no tenant here, so it
 * never loads the writer. A failure is swallowed: it must not touch the app.
 */
function meterWake(holder: Holder, wakeMs: number): void {
  const tenantId = holder.tenantId;
  if (!tenantId) return;
  void import('./storage-metering.ts')
    .then((m) => m.storageMeter().onWake(tenantId, Math.max(0, wakeMs)))
    .catch(() => {});
}

let loadedRequestMeter: typeof import('./request-metering.ts') | null = null;

/**
 * Request counts (#5199): cloud only, on the HOST's tenant when core reports
 * none. Synchronous once `request-metering.ts` is loaded (and lazy before, so
 * the desktop never imports it); a failure is swallowed.
 */
function requestCounter(
  hostTenant: string,
): (request: {
  tenantId: string | null;
  callerKind: string | null;
  limited: boolean;
  refused: string | null;
  at?: number;
}) => void {
  return (request) => {
    const counted = { ...request, tenantId: request.tenantId ?? hostTenant };
    if (loadedRequestMeter) {
      try {
        loadedRequestMeter.requestMeter().note(counted);
      } catch {}
      return;
    }
    void import('./request-metering.ts')
      .then((m) => {
        loadedRequestMeter = m;
        m.requestMeter().note(counted);
      })
      .catch(() => {});
  };
}

/**
 * The plan's request cap for this tenant's app (#5198): cloud only (a holder
 * with no tenant never gets one). Lazy, so nothing of smrt-subscriptions loads
 * on the desktop; no installed gate (a cloud process that never installed
 * one) admits.
 */
function requestCapOf(
  hostTenant: string,
): NonNullable<HostOptions['requestCap']> {
  return async () => {
    const [capMod, meterMod] = await Promise.all([
      import('./request-cap.ts'),
      loadedRequestMeter
        ? Promise.resolve(loadedRequestMeter)
        : import('./request-metering.ts'),
    ]);
    loadedRequestMeter = meterMod;
    const gate = capMod.requestCapGate();
    return gate
      ? gate.check(hostTenant)
      : { refusal: null, at: Date.now(), commit: () => {}, release: () => {} };
  };
}

function meterClose(holder: Holder, why: 'idle' | 'capacity'): void {
  const tenantId = holder.tenantId;
  const openedAt = holder.openedAt;
  holder.openedAt = null;
  if (!tenantId || openedAt === null) return;
  const awakeMs = lifecycle.now() - openedAt;
  void import('./storage-metering.ts')
    .then((m) => m.storageMeter().onClose(tenantId, awakeMs, why))
    .catch(() => {});
}

/** The LIVE host of the request's app, opened on first use. It is never the draft. */
export async function getHost(): Promise<AppHost> {
  let holder = await currentHolder();
  if (!lifecycleOn()) return openedHost(holder, () => openLive(holder));
  // Hosted with a lifecycle policy: the app may be asleep, or going to sleep.
  for (;;) {
    if (lifecycle.draining)
      throw new EngineError(
        'this server is draining; try again in a moment',
        'refused',
      );
    if (!holder.evicting) break;
    await holder.evicting.catch(() => {});
    holder = await currentHolder(); // the closed holder is gone: a first open
  }
  holder.lastUsed = lifecycle.now();
  // Leased from now: nothing may close this app between its opening and the
  // caller's first call (see `handoutMs`).
  holder.handouts++;
  const endHandout = () => {
    holder.handouts--;
    holder.lastUsed = lifecycle.now();
    lifecycle.changed();
  };
  let live: AppHost;
  try {
    live = await openedHost(holder, async () => {
      // A place first (no wake slot held while waiting for one), then the queue.
      await makeRoom(holder);
      try {
        return await lifecycle.wake(() => openLive(holder));
      } catch (e) {
        holder.reserved = false;
        lifecycle.changed();
        throw e;
      }
    });
  } catch (e) {
    endHandout();
    throw e;
  }
  // The lease lasts until the caller's first call takes over, or `handoutMs`.
  const handed = leased(holder, live);
  setTimeout(endHandout, lifecycle.handoutMs).unref?.();
  lifecycle.startSweeping(() => void sweepIdleHosts());
  return handed;
}

/** The holder's host promise (one open at a time; a failed open is retried). */
function openedHost(
  holder: Holder,
  open: () => Promise<AppHost>,
): Promise<AppHost> {
  holder.hostPromise ??= open();
  const pending = holder.hostPromise;
  pending.catch(() => {
    if (holder.hostPromise === pending) holder.hostPromise = null; // retry
  });
  return pending;
}

/** The live host's version store (a publish names its draft on it). */
export async function getLiveStore(): Promise<ShellVersionStore> {
  await getHost();
  return (await currentHolder()).storeRef as ShellVersionStore;
}

/** The tenant the request's app belongs to: null on the desktop. */
export async function getAppTenantId(): Promise<string | null> {
  return (await currentHolder()).tenantId;
}

/** The tenant a draft's version store pins to (the live store's pin). */
export async function getStorePin(): Promise<string | null> {
  await getHost();
  return (await currentHolder()).pin;
}

/** Where a new draft's copy goes (the live host is open). */
export async function getDraftDir(): Promise<string> {
  await getHost();
  const dir = (await currentHolder()).draftDir;
  if (!dir) throw new Error('the draft directory is not known');
  return dir;
}

/** The request's live host if it is already open (sync, for list_changed wiring). */
export function openHost(): AppHost | null {
  try {
    return currentHolderSync().hostRef;
  } catch {
    return null;
  }
}

/** The open draft (live is open too), or null when there is none. */
export async function getDraftSlot(): Promise<DraftSlot | null> {
  await getHost();
  return (await currentHolder()).slotRef;
}

/** drafts.ts only: record the draft that just opened, or null once it is gone. */
export function setDraftSlot(slot: DraftSlot | null): void {
  // A draft host must never attach to an app that is closing or already
  // closed: nothing would ever close it, and the next open would start a
  // second draft worker on the same directory. Look the holder up WITHOUT
  // creating one: after an eviction `holderOf` would hand back a fresh,
  // unopened holder that looks fine.
  if (slot?.host && lifecycleOn()) {
    const existing = holders.get(currentHolderKeySync());
    if (!existing || existing.evicting) {
      void slot.host.close().catch(() => {});
      throw new EngineError(
        'the app was closed while its draft was starting; try again',
        'refused',
      );
    }
  }
  const holder = currentHolderSync();
  if (slot?.host && lifecycleOn()) slot.host = leased(holder, slot.host);
  holder.slotRef = slot;
}

/**
 * The host for a copy the REQUEST named. `live` is always the live host;
 * `draft` is the draft host or a clear refusal, never live.
 */
export async function hostFor(target: Target): Promise<AppHost> {
  const live = await getHost();
  if (target === 'live') return live;
  const slot = (await currentHolder()).slotRef;
  if (!slot)
    throw new EngineError(
      'there is no draft open; start a draft first (or use the live app)',
      'not_found',
    );
  if (slot.hold) throw new EngineError(slot.hold, 'refused');
  if (!slot.host)
    throw new EngineError(
      `the draft "${slot.name}" cannot be used: ${slot.problem ?? 'it is not open'}. Discard it to carry on.`,
      'refused',
    );
  return slot.host;
}

export async function closeHost(): Promise<void> {
  lifecycle.stopSweeping();
  const all = [...holders.values()];
  holders.clear();
  for (const holder of all) {
    const pending = holder.hostPromise;
    const slot = holder.slotRef;
    if (slot?.host) await slot.host.close().catch(() => {});
    if (pending) await (await pending.catch(() => null))?.close();
  }
}

/** Tests: forget everything. */
export async function resetShell(): Promise<void> {
  await closeHost();
  const { resetGuestAccess } = await import('./guest-access.ts');
  await resetGuestAccess();
  context = null;
  syncDb = null;
  profileCache = null;
  lifecycle.configure(undefined);
  setTenantScopedEvents(false);
}

// ---------- worker lifecycle for many apps (#5192) ----------
//
// Only when the `cloud` profile is configured with a `lifecycle` policy. The
// desktop never takes these paths: its host is the raw one, opened once.
//
// An evicted app is closed completely (live worker, draft worker, the holder
// itself) and the next request opens it from disk exactly as a first open does:
// nothing of the old holder survives into the new one, and holders are keyed
// by tenant, so no app ever reuses another's state. An app is closed only with
// no call inside it, so nothing in flight is cut and every finished write is
// already committed by the worker.

function lifecycleOn(): boolean {
  return lifecycle.configured && profileCache === 'cloud';
}

const proxies = new WeakMap<object, AppHost>();
const proxied = new WeakSet<object>();

/**
 * A host as handed to callers: every call counts as inside the app until it
 * settles, which is what keeps the app awake. Reading `def` or listening for
 * events counts as nothing.
 */
function leased(holder: Holder, host: AppHost): AppHost {
  if (proxied.has(host)) return host;
  const known = proxies.get(host);
  if (known) return known;
  const proxy: AppHost = new Proxy(host, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        holder.leases++;
        let result: unknown;
        try {
          result = value.apply(target, args);
        } catch (e) {
          release(holder);
          throw e;
        }
        if (result === target) {
          release(holder);
          return proxy;
        }
        if (
          result &&
          typeof (result as PromiseLike<unknown>).then === 'function'
        )
          return Promise.resolve(result).finally(() => release(holder));
        release(holder);
        return result;
      };
    },
  });
  proxies.set(host, proxy);
  proxied.add(proxy);
  return proxy;
}

/**
 * Hold the request's app open across a whole workflow (a draft start forks,
 * saves rows and only then attaches the draft): the hand-out leases of the
 * `getHost` calls inside it run out after `handoutMs`, so this lease is what
 * keeps the app from being evicted between its steps. A no-op without a policy.
 */
export async function withAppLease<T>(fn: () => Promise<T>): Promise<T> {
  await shellProfile(); // lifecycleOn() reads the cached profile
  if (!lifecycleOn()) return fn();
  await getHost(); // opened, and handed out: that lease covers the next line
  const holder = await currentHolder();
  holder.leases++;
  try {
    return await fn();
  } finally {
    release(holder);
  }
}

function release(holder: Holder): void {
  holder.leases--;
  holder.lastUsed = lifecycle.now();
  lifecycle.changed();
}

function openCount(except?: Holder): number {
  let n = 0;
  for (const h of holders.values())
    if (h !== except && (h.reserved || h.hostRef)) n++;
  return n;
}

/** May this app be closed now: open, no call inside, no workflow holding its draft. */
function evictable(holder: Holder, minIdleMs: number): boolean {
  return (
    !!holder.hostRef &&
    !holder.evicting &&
    holder.leases === 0 &&
    holder.handouts === 0 &&
    !holder.slotRef?.hold &&
    lifecycle.now() - holder.lastUsed >= minIdleMs
  );
}

/** Close one app and forget its holder. */
function evict(holder: Holder, why: 'idle' | 'capacity'): Promise<void> {
  const done = (async () => {
    const slotHost = holder.slotRef?.host ?? null;
    const live = holder.hostRef;
    // Out of reach first: a request now waits for this close, then opens fresh.
    await slotHost?.close().catch(() => {});
    await live?.close().catch(() => {});
    if (holders.get(holder.key) === holder) holders.delete(holder.key);
    lifecycle.evictions[why]++;
    meterClose(holder, why);
  })();
  holder.evicting = done;
  void done.finally(() => lifecycle.changed());
  return done;
}

/** Close a host whose claim was lost and forget its holder (any profile, with or without a lifecycle policy). */
function dropLostHost(holder: Holder, host: AppHost): Promise<void> {
  if (holder.hostRef !== host || holder.evicting) return Promise.resolve();
  const done = (async () => {
    await holder.slotRef?.host?.close().catch(() => {});
    await host.close().catch(() => {});
    if (holders.get(holder.key) === holder) holders.delete(holder.key);
  })();
  holder.evicting = done;
  void done.finally(() => lifecycle.changed());
  return done;
}

/** Before a wake: take a place under the cap (reserved atomically), closing the app used longest ago if none is free. */
async function makeRoom(waking: Holder): Promise<void> {
  const cap = lifecycle.maxOpen;
  if (cap === null) {
    waking.reserved = true;
    return;
  }
  // On the lifecycle's clock, so a test drives the refusal instead of waiting it out.
  const deadline = lifecycle.now() + lifecycle.capacityWaitMs;
  while (openCount(waking) >= cap) {
    if (lifecycle.draining)
      throw new EngineError('this server is draining', 'refused');
    const closing = [...holders.values()].filter((h) => h.evicting);
    const victim = [...holders.values()]
      .filter((h) => h !== waking && evictable(h, lifecycle.minIdleMs))
      .sort((a, b) => a.lastUsed - b.lastUsed)[0];
    if (victim) {
      await evict(victim, 'capacity').catch(() => {});
      continue;
    }
    // Everything open is busy, held or too recent: wait for one to free up.
    const left = deadline - lifecycle.now();
    if (left <= 0 && !closing.length)
      throw new EngineError(
        'this server has no room for another app right now; try again',
        'refused',
      );
    await lifecycle.waitForChange(Math.min(Math.max(left, 1), 100));
  }
  // The check above and this line run in one step: the place is ours.
  waking.reserved = true;
}

/** Close every app nobody has used for `idleMs`. Runs on a timer; callable. */
export async function sweepIdleHosts(): Promise<number> {
  const idleMs = lifecycle.idleMs;
  if (!lifecycleOn() || idleMs === null) return 0;
  const idle = [...holders.values()].filter((h) => evictable(h, idleMs));
  await Promise.all(idle.map((h) => evict(h, 'idle').catch(() => {})));
  return idle.length;
}

/**
 * Stop taking new apps, let the calls inside the open ones finish (up to
 * `timeoutMs`), then close them all. For recycling the process: a request
 * that arrives meanwhile is refused to be retried elsewhere.
 */
export async function drainShell(
  timeoutMs = 30_000,
): Promise<{ closed: number; busy: number }> {
  lifecycle.draining = true;
  lifecycle.stopSweeping();
  const deadline = Date.now() + timeoutMs;
  // A wake in flight finishes, a call in flight finishes: both are work.
  while (
    [...holders.values()].some(
      (h) => h.leases > 0 || h.handouts > 0 || (h.hostPromise && !h.hostRef),
    ) &&
    Date.now() < deadline
  )
    await lifecycle.waitForChange(50);
  const left = [...holders.values()].filter((h) => h.leases > 0).length;
  const closed = holders.size;
  await closeHost();
  return { closed, busy: left };
}

/**
 * The slots of the process's shared connection pool (the configured policy's,
 * else the default). The method runner's slots are at most half of it, so
 * runs waiting on a runner can never hold every connection.
 */
export function brokerPoolSlots(): number {
  return lifecycle.brokerSlots();
}

/** What this process holds: open apps, wakes, evictions, wake time, memory. */
export function hostMetrics(): HostMetrics {
  return lifecycle.metrics(openCount());
}
