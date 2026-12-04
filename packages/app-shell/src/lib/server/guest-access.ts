// Fail-closed guest admission, rate limiting, and per-tenant CORS/CSRF allow-list
// for the hosted app shell (#5197 G1, G2, G3).
//
// Why this lives in app-shell instead of web-registry `createGuestAdmitter`:
// user-app models exist only inside per-tenant `AppWorker` threads and per-app
// PostgreSQL schemas (`app_<32hex>`), never in the web process's ObjectRegistry.
// This module composes `#5196`'s `TenantGuestGrant` + ancestor DENY chain +
// `assertGuestRuntimeActive` + `BoundedSlidingWindowRateLimiter` (`denyWhenFull:
// true`) with the shell's `GuestModelConfig` creation stamps, `TenantAllowedOrigin`
// allow-list, and dual (`shell.db` + `app_<32hex>`) forced-RLS catalog probes.

import {
  chunkArray,
  classifyDatabaseError,
  clientKeyFor,
  createGuestCreateLimiter,
  GUEST_MAX_LIST_LIMIT,
  type GuestCreateLimiter,
  type GuestCreateLimiterOptions,
  IN_LIST_CHUNK_SIZE,
} from '@happyvertical/smrt-core';
import {
  BoundedSlidingWindowRateLimiter,
  HttpBadRequestError,
  HttpPayloadTooLargeError,
  isJsonContentType,
  readBoundedBody,
} from '@happyvertical/smrt-core/http';

const DEFAULT_GUEST_MAX_BODY_BYTES = 16 * 1024;

import {
  isTenancyEnabled,
  withSystemContext,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import {
  assertGuestRuntimeActive,
  type GuestRlsTablePosture,
  getCurrentSessionPermissionContext,
  PermissionCollection,
  PermissionResolver,
  TenantCollection,
  TenantGuestGrantCollection,
  TenantPermissionOverrideCollection,
  TenantStatus,
} from '@happyvertical/smrt-users';
import { postgresPrincipalSettings } from '@happyvertical/smrt-users/postgres-settings';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import {
  type AppDefinition,
  EngineError,
  PermissionDeniedError,
  type RequestCapRefusal,
  type RequestCapReservation,
  routeFor,
  tableFor,
} from '../../engine/index.ts';
import {
  GuestModelConfigCollection,
  guestModelIneligibleReason,
  validateGuestAllowedFields,
} from '../objects/GuestModelConfig.ts';
import {
  allowedOriginId,
  normalizeAllowedOrigin,
  TenantAllowedOriginCollection,
} from '../objects/TenantAllowedOrigin.ts';
import {
  appSchemaName,
  getAppDatabaseProvider,
  getConfiguredSessionCookieName,
  getGuestBaseDb,
  getGuestTenantBaseDomain,
  getShellDb,
  getTrustedProxyHops,
  hostFor,
  safeId,
  shellProfile,
} from './host.ts';
import { recordLimitNotice } from './limit-notices.ts';
import {
  guestPrincipalFor,
  mintVerifiedGuest,
  PolicyError,
  type VerifiedGuest,
} from './owner.ts';
import { requestCapGate } from './request-cap.ts';
import { requestMeter } from './request-metering.ts';
import {
  isPostgresHandle,
  SHELL_PROTECTED_EXTERNAL_MODELS,
  SHELL_TENANT_MODELS,
  shellRlsState,
  wrapTransactionDb,
} from './shell-tenancy.ts';
import { ShellVersionStore } from './version-store.ts';

export { GUEST_MAX_LIST_LIMIT };

const ROOT_LIKE_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const RESERVED_SUBDOMAINS = new Set(['www', 'api', 'app', 'admin']);
const SCOPED_SESSION_COOKIE = /^smrt_[0-9a-f]{24}_sid$/i;

export interface GuestEventLike {
  request: Request;
  url: URL;
  locals: {
    user?: { id?: unknown } | null;
    session?: unknown;
    sessionId?: unknown;
    smrtAuth?: unknown;
    tenantId?: unknown;
    selectedTenantId?: unknown;
    permissions?: unknown;
  };
  cookies?: {
    get(name: string): string | undefined;
  };
  getClientAddress?: () => string;
}

export interface GuestRateLimitOptions {
  create?: GuestCreateLimiterOptions;
  read?: {
    perClient?: number;
    perTenant?: number;
    windowMs?: number;
    maxEntries?: number;
  };
}

function buildReadLimiter(
  options: GuestRateLimitOptions['read'] = {},
): GuestCreateLimiter {
  const windowMs = options.windowMs ?? 60_000;
  const maxEntries = options.maxEntries ?? 10_000;
  return {
    client: new BoundedSlidingWindowRateLimiter({
      maxEvents: options.perClient ?? 120,
      windowMs,
      maxEntries,
      denyWhenFull: true,
    }),
    tenant: new BoundedSlidingWindowRateLimiter({
      maxEvents: options.perTenant ?? 1_200,
      windowMs,
      maxEntries,
      denyWhenFull: true,
    }),
  };
}

let createLimiter: GuestCreateLimiter = createGuestCreateLimiter();
let readLimiter: GuestCreateLimiter = buildReadLimiter();
const postureInFlight = new Map<string, Promise<boolean>>();
const appProbeHandles = new Map<string, Promise<DatabaseInterface>>();

/** Tests: override guest rate limit thresholds and reset state. */
export function configureGuestRateLimits(
  options: GuestRateLimitOptions = {},
): void {
  createLimiter = createGuestCreateLimiter(options.create);
  readLimiter = buildReadLimiter(options.read);
}

/** Tests & shell reset: clear rate limiters, in-flight probes, and probe handles. */
export async function resetGuestAccess(): Promise<void> {
  createLimiter = createGuestCreateLimiter();
  readLimiter = buildReadLimiter();
  postureInFlight.clear();
  const handles = [...appProbeHandles.values()];
  appProbeHandles.clear();
  for (const pending of handles) {
    const db = await pending.catch(() => null);
    await db?.close?.().catch(() => {});
  }
}

/**
 * True when ANY session cookie or authenticated session marker is present on
 * `event` (valid member, valid non-member, expired, or tampered cookie). A
 * cookie-bearing request NEVER falls back to guest and NEVER bypasses
 * `assertSameOrigin`.
 */
export function hasSessionCookie(event: GuestEventLike): boolean {
  const locals = event.locals;
  if (
    locals?.user ||
    locals?.session ||
    locals?.sessionId ||
    locals?.smrtAuth === true
  )
    return true;
  const configuredName = getConfiguredSessionCookieName();
  const rawHeader = event.request.headers.get('cookie');
  if (rawHeader) {
    for (const part of rawHeader.split(';')) {
      const eq = part.indexOf('=');
      const name = (eq >= 0 ? part.slice(0, eq) : part).trim();
      if (!name) continue;
      if (
        name === 'sid' ||
        SCOPED_SESSION_COOKIE.test(name) ||
        (configuredName !== undefined && name === configuredName)
      )
        return true;
    }
  }
  if (event.cookies?.get) {
    if (event.cookies.get('sid') !== undefined) return true;
    if (
      configuredName !== undefined &&
      event.cookies.get(configuredName) !== undefined
    )
      return true;
  }
  return false;
}

function stripPort(hostHeader: string): string {
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.startsWith('[')) {
    const close = trimmed.indexOf(']');
    return close >= 0 ? trimmed.slice(0, close + 1) : trimmed;
  }
  return trimmed.split(':')[0] ?? '';
}

function resolveRequestHostname(event: GuestEventLike): string {
  const hops = getTrustedProxyHops();
  if (hops >= 1) {
    const forwarded = event.request.headers.get('x-forwarded-host');
    if (forwarded) {
      const parts = forwarded
        .split(',')
        .map((entry) => stripPort(entry))
        .filter((entry) => entry.length > 0);
      if (parts.length >= hops) return parts[parts.length - hops];
    }
  }
  const hostHeader = event.request.headers.get('host');
  if (hostHeader) {
    const parsed = stripPort(hostHeader);
    if (parsed) return parsed;
  }
  return event.url.hostname.toLowerCase();
}

function extractSingleSubdomainSlug(
  hostname: string,
  baseDomain: string,
): string | null {
  if (
    !hostname ||
    !baseDomain ||
    ROOT_LIKE_HOSTS.has(hostname) ||
    hostname.startsWith('[') ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) ||
    hostname === baseDomain
  )
    return null;
  const suffix = `.${baseDomain}`;
  if (!hostname.endsWith(suffix)) return null;
  const candidate = hostname.slice(0, -suffix.length);
  if (
    !candidate ||
    candidate.includes('.') ||
    RESERVED_SUBDOMAINS.has(candidate)
  )
    return null;
  return candidate;
}

/** Whether the deployment satisfies static cloud + PostgreSQL + domain gates for guests. */
export async function isGuestHostingAvailable(): Promise<boolean> {
  try {
    if ((await shellProfile()) !== 'cloud') return false;
    if (isTenancyEnabled() !== true) return false;
    if (!getGuestTenantBaseDomain()) return false;
    if (!getAppDatabaseProvider()) return false;
    const sessionCtx = getCurrentSessionPermissionContext();
    if (sessionCtx && sessionCtx.postgresRls !== true) return false;
    const baseDb = await getGuestBaseDb();
    return isPostgresHandle(baseDb);
  } catch {
    return false;
  }
}

/**
 * Run a system-scoped read on `baseDb`, publishing `smrt.system_context=true`
 * inside a short transaction on PostgreSQL so `smrt-users` table policies
 * (when enabled alongside shell policies) permit the admission lookup.
 */
async function withSystemRlsRead<T>(
  baseDb: DatabaseInterface,
  fn: (db: DatabaseInterface) => Promise<T>,
): Promise<T> {
  return withSystemContext(async () => {
    if (isPostgresHandle(baseDb) && typeof baseDb.transaction === 'function') {
      return baseDb.transaction(async (tx) => {
        const settings = postgresPrincipalSettings({
          tenantId: null,
          userId: null,
          session: null,
          sessionId: null,
          permissions: [],
          superAdminBypass: false,
          systemContext: true,
        });
        for (const [name, value] of settings) {
          await tx.query('SELECT set_config(?, ?, true)', [name, value]);
        }
        return fn(wrapTransactionDb(baseDb, tx));
      });
    }
    return fn(baseDb);
  });
}

/**
 * Resolve the active tenant addressed by the request's subdomain, or `null`
 * when any hosting or subdomain gate fails.
 */
export async function resolveAddressedTenant(
  event: GuestEventLike,
): Promise<{ tenantId: string; baseDb: DatabaseInterface } | null> {
  try {
    if ((await shellProfile()) !== 'cloud') return null;
    if (isTenancyEnabled() !== true) return null;
    const baseDomain = getGuestTenantBaseDomain();
    if (!baseDomain) return null;
    if (!getAppDatabaseProvider()) return null;
    const sessionCtx = getCurrentSessionPermissionContext();
    if (sessionCtx && sessionCtx.postgresRls !== true) return null;
    const baseDb = await getGuestBaseDb();
    if (!isPostgresHandle(baseDb)) return null;

    const hostname = resolveRequestHostname(event);
    const slug = extractSingleSubdomainSlug(hostname, baseDomain);
    if (!slug) return null;

    const tenantId = await withSystemRlsRead(baseDb, async (txDb) => {
      const tenants = await TenantCollection.create({ db: txDb });
      const tenant = await tenants.findBySlug(slug);
      if (!tenant || tenant.status !== TenantStatus.ACTIVE || !tenant.id)
        return null;
      return safeId(tenant.id, 'the tenant');
    });
    if (!tenantId) return null;

    const selected = event.locals?.selectedTenantId;
    if (selected !== undefined && selected !== null && selected !== tenantId)
      return null;

    return { tenantId, baseDb };
  } catch {
    return null;
  }
}

const rowsOf = (r: unknown): Array<Record<string, unknown>> =>
  ((Array.isArray(r) ? r : (r as { rows?: unknown[] })?.rows) ?? []) as Array<
    Record<string, unknown>
  >;

async function probeRolePosture(
  db: Pick<DatabaseInterface, 'query'>,
  roleName?: string,
): Promise<{ rolsuper: boolean; rolbypassrls: boolean } | null> {
  const rows = rowsOf(
    roleName
      ? await db.query(
          'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = ?',
          [roleName],
        )
      : await db.query(
          'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
        ),
  );
  if (rows.length !== 1) return null;
  const { rolsuper, rolbypassrls } = rows[0];
  if (typeof rolsuper !== 'boolean' || typeof rolbypassrls !== 'boolean')
    return null;
  return { rolsuper, rolbypassrls };
}

async function verifyShellRlsPosture(
  baseDb: DatabaseInterface,
): Promise<boolean> {
  const role = await probeRolePosture(baseDb);
  if (!role || role.rolsuper || role.rolbypassrls) return false;
  const states = await shellRlsState(baseDb as never);
  const expectedCount =
    SHELL_TENANT_MODELS.length + SHELL_PROTECTED_EXTERNAL_MODELS.length;
  if (states.length !== expectedCount) return false;
  return states.every((s) => s.rls && s.forced && s.policies === 4);
}

async function appDatabaseHandleFor(appSchema: string): Promise<{
  kind: 'postgres' | 'pglite';
  db: DatabaseInterface;
  appRole?: string;
} | null> {
  const provider = getAppDatabaseProvider();
  if (!provider) return null;
  const cfg = provider.config(appSchema);
  if (cfg.kind === 'sqlite') return null;
  if (cfg.kind === 'pglite') {
    const db = await getDatabase({
      type: 'pglite',
      client: cfg.client,
    } as never);
    return { kind: 'pglite', db, appRole: cfg.roles?.app };
  }
  const url = cfg.connection.url;
  if (!url) return null;
  let pending = appProbeHandles.get(url);
  if (!pending) {
    pending = getDatabase({
      type: 'postgres',
      url,
      max: 1,
      cache: false,
    } as never).catch((error: unknown) => {
      appProbeHandles.delete(url);
      throw error;
    });
    appProbeHandles.set(url, pending);
  }
  return { kind: 'postgres', db: await pending, appRole: cfg.roles?.app };
}

/**
 * Verify PostgreSQL role (`NOSUPERUSER NOBYPASSRLS`) and forced-RLS posture on
 * BOTH `shell.db` (including `_smrt_tenant_guest_grants`) AND the tenant app's
 * `app_<32hex>` schema tables live against `pg_roles` / `pg_class` / `pg_policy`.
 * Concurrent simultaneous checks for the same signature share one in-flight
 * catalog read; completed results are never cached across subsequent requests so
 * dropping `FORCE ROW LEVEL SECURITY` or granting `BYPASSRLS` fails closed at once.
 */
async function verifyGuestPosture(
  baseDb: DatabaseInterface,
  tenantId: string,
  appId: string,
  def: AppDefinition,
): Promise<boolean> {
  const sessionCtx = getCurrentSessionPermissionContext();
  if (
    isTenancyEnabled() !== true ||
    (sessionCtx !== undefined && sessionCtx.postgresRls !== true)
  )
    return false;

  const appSchema = appSchemaName(tenantId, appId);
  const appTables = [
    ...new Set(Object.entries(def.models).map(([m, md]) => tableFor(m, md))),
  ].sort();
  if (appTables.length === 0) return false;
  const expectedApp = appTables.map((t) => `${appSchema}.${t}`);
  const signature = `${tenantId}:${appSchema}:${expectedApp.join(',')}`;

  let inflight = postureInFlight.get(signature);
  if (!inflight) {
    inflight = (async () => {
      try {
        if (!(await verifyShellRlsPosture(baseDb))) return false;
        const appConn = await appDatabaseHandleFor(appSchema);
        if (!appConn) return false;
        let effectiveRole: { rolsuper: boolean; rolbypassrls: boolean } | null =
          null;
        if (appConn.kind === 'postgres') {
          const loginRole = await probeRolePosture(appConn.db);
          if (!loginRole || loginRole.rolsuper || loginRole.rolbypassrls)
            return false;
          effectiveRole = loginRole;
          if (appConn.appRole) {
            const workerRole = await probeRolePosture(
              appConn.db,
              appConn.appRole,
            );
            if (!workerRole || workerRole.rolsuper || workerRole.rolbypassrls)
              return false;
            effectiveRole = workerRole;
          }
        } else {
          // On PGlite (`DISCARD ALL` resets `session_user` to `postgres`), the
          // broker enforces RLS only when `roles.app` is configured and
          // `NOSUPERUSER NOBYPASSRLS`. Fail closed if `appRole` is absent.
          if (!appConn.appRole) return false;
          const workerRole = await probeRolePosture(
            appConn.db,
            appConn.appRole,
          );
          if (!workerRole || workerRole.rolsuper || workerRole.rolbypassrls)
            return false;
          effectiveRole = workerRole;
        }
        const placeholders = appTables.map(() => '?').join(', ');
        const found = rowsOf(
          await appConn.db.query(
            `SELECT c.relname AS relname,
                    c.relrowsecurity AS row_security,
                    c.relforcerowsecurity AS force_row_security,
                    (SELECT count(DISTINCT p.polcmd)
                       FROM pg_policy p
                      WHERE p.polrelid = c.oid
                        AND p.polcmd IN ('r', 'a', 'w', 'd')) AS policy_count
               FROM pg_class c
               JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = ? AND c.relname IN (${placeholders}) AND c.relkind IN ('r', 'p')`,
            [appSchema, ...appTables],
          ),
        );
        if (found.length !== appTables.length) return false;
        const ceilingTables: GuestRlsTablePosture[] = [];
        for (const row of found) {
          const relname = String(row.relname ?? '');
          const rowSecurity = row.row_security;
          const forceRowSecurity = row.force_row_security;
          const policyCount = Number(row.policy_count);
          if (
            !relname ||
            typeof rowSecurity !== 'boolean' ||
            typeof forceRowSecurity !== 'boolean' ||
            !Number.isInteger(policyCount) ||
            policyCount < 4
          )
            return false;
          ceilingTables.push({
            table: `${appSchema}.${relname}`,
            rowSecurity,
            forceRowSecurity,
            policyCount,
          });
        }
        const verdict = assertGuestRuntimeActive({
          postgresRls: true,
          tenancyEnabled: isTenancyEnabled(),
          rolePosture: effectiveRole,
          ceilingTables,
          expectedCeilingTables: expectedApp,
          auditRequired: false,
        });
        return verdict.active;
      } catch {
        return false;
      }
    })();
    postureInFlight.set(signature, inflight);
  }

  try {
    return await inflight;
  } finally {
    if (postureInFlight.get(signature) === inflight)
      postureInFlight.delete(signature);
  }
}

/**
 * Resolve `TenantGuestGrant` slugs minus verified-chain `TenantPermissionOverride`
 * DENYs (mirroring `GuestPermissionResolver`'s uncached live resolution).
 */
async function resolveTenantGrantedGuestSlugs(
  baseDb: DatabaseInterface,
  tenantId: string,
): Promise<Set<string>> {
  return withSystemRlsRead(baseDb, async (txDb) => {
    const empty = new Set<string>();
    let granted: string[];
    try {
      const grants = await TenantGuestGrantCollection.create({ db: txDb });
      granted = await grants.getGrantedSlugs(tenantId);
    } catch (error) {
      if (classifyDatabaseError(error).kind === 'invalid_input') return empty;
      throw error;
    }
    if (granted.length === 0) return empty;

    const resolver = await PermissionResolver.create({ db: txDb });
    let chain: Awaited<
      ReturnType<PermissionResolver['getTenantInheritanceChain']>
    >;
    try {
      chain = await resolver.getTenantInheritanceChain(tenantId);
    } catch {
      return empty;
    }
    if (chain.length === 0) return empty;
    if (chain[chain.length - 1].tenant.id !== tenantId) return empty;
    if (chain[0].tenant.parentTenantId) return empty;
    for (let i = 0; i < chain.length; i++) {
      const { tenant } = chain[i];
      if (!tenant.id || !tenant.isActive()) return empty;
      if (i > 0 && tenant.parentTenantId !== chain[i - 1].tenant.id)
        return empty;
    }
    const chainIds = chain.map((entry) => entry.tenant.id as string);

    const overrides = await TenantPermissionOverrideCollection.create({
      db: txDb,
    });
    const byTenant = await overrides.getOverridesByEffectBatch(chainIds);
    const deniedIds = new Set<string>();
    for (const res of byTenant.values())
      for (const id of res.deniedPermissionIds) deniedIds.add(id);

    const deniedSlugs = new Set<string>();
    if (deniedIds.size > 0) {
      const perms = await PermissionCollection.create({ db: txDb });
      for (const chunk of chunkArray([...deniedIds], IN_LIST_CHUNK_SIZE)) {
        const rows = await perms.list({
          where: { 'id in': chunk },
          select: ['id', 'slug'],
          limit: chunk.length,
        });
        for (const r of rows)
          if (typeof r.slug === 'string' && r.slug) deniedSlugs.add(r.slug);
      }
    }
    return new Set(granted.filter((slug) => !deniedSlugs.has(slug)));
  });
}

/**
 * Resolve the exact allow-listed `Origin` for a session-less guest request on a
 * guest-capable record route, or `null` when cross-site access is not allowed.
 */
export async function resolveGuestCorsOrigin(
  event: GuestEventLike,
): Promise<string | null> {
  if (hasSessionCookie(event)) return null;
  const rawOrigin = event.request.headers.get('origin');
  if (!rawOrigin) return null;
  let normalized: string;
  try {
    normalized = normalizeAllowedOrigin(rawOrigin);
  } catch {
    return null;
  }
  const addressed = await resolveAddressedTenant(event);
  if (!addressed) return null;
  const { tenantId, baseDb } = addressed;
  try {
    if (!(await verifyShellRlsPosture(baseDb))) return null;
    const hit = await withTenant(
      { tenantId, permissions: new Set<string>() },
      async () => {
        const shellDb = await getShellDb();
        const col = await TenantAllowedOriginCollection.create({ db: shellDb });
        const [row] = await col.list({
          where: { id: allowedOriginId(tenantId, normalized) },
          limit: 1,
        });
        return row?.tenantId === tenantId && row.origin === normalized
          ? normalized
          : null;
      },
    );
    return hit;
  } catch {
    return null;
  }
}

/** Attach CORS headers to a guest response (NEVER `Access-Control-Allow-Credentials`). */
export function withGuestCors(
  response: Response,
  corsOrigin: string | null,
  hadOriginHeader = false,
): Response {
  if (!corsOrigin && !hadOriginHeader) return response;
  const headers = new Headers(response.headers);
  headers.delete('access-control-allow-credentials');
  headers.set('vary', 'Origin');
  if (corsOrigin) headers.set('access-control-allow-origin', corsOrigin);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** `OPTIONS` preflight handler for guest-capable record routes (#5197 G3). */
export async function guestPreflight(event: GuestEventLike): Promise<Response> {
  const allowedOrigin = await resolveGuestCorsOrigin(event);
  if (!allowedOrigin) {
    return new Response(
      JSON.stringify({ error: 'cross-origin request refused' }),
      {
        status: 403,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'no-store',
          vary: 'Origin',
        },
      },
    );
  }
  return new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': allowedOrigin,
      'access-control-allow-methods': 'GET, HEAD, POST, OPTIONS',
      'access-control-allow-headers': 'Content-Type',
      'access-control-max-age': '600',
      'cache-control': 'no-store',
      vary: 'Origin',
    },
  });
}

function denyAnonymous(): never {
  throw new PolicyError(401, 'sign in first');
}

interface EvaluatedGuestState {
  version: number;
  modelStamps: Map<string, string>;
  engineSlugs: string[];
  createFields: Map<string, readonly string[]>;
  host: Awaited<ReturnType<typeof hostFor>>;
}

async function evaluateLiveGuestState(
  baseDb: DatabaseInterface,
  tenantId: string,
): Promise<EvaluatedGuestState | null> {
  const grantedSlugs = await resolveTenantGrantedGuestSlugs(baseDb, tenantId);
  if (grantedSlugs.size === 0) return null;

  const state = await withTenant(
    { tenantId, permissions: new Set<string>() },
    async () => {
      const shellDb = await getShellDb();
      const store = new ShellVersionStore(shellDb, tenantId);
      const appRow = await store.appRow();
      const storeVersion = await store.current();
      const { def, stamps } = await store.modelStamps();
      if (!def || storeVersion === null) return null;
      const configs = await (
        await GuestModelConfigCollection.create({ db: shellDb })
      ).list({ limit: 10000 });
      const host = await hostFor('live');
      return {
        appId: appRow.id as string,
        host,
        def: host.def,
        version: host.version,
        storeVersion,
        stamps,
        configs: configs.filter((c) => c.tenantId === tenantId),
      };
    },
  );
  if (!state || state.version !== state.storeVersion) return null;

  const configByModel = new Map(
    state.configs.map((c) => [c.modelName, c] as const),
  );
  const engineSlugs: string[] = [];
  const createFields = new Map<string, readonly string[]>();
  const modelStamps = new Map<string, string>();

  for (const [model, md] of Object.entries(state.def.models)) {
    if (guestModelIneligibleReason(state.def, model) !== null) continue;
    const cfg = configByModel.get(model);
    const stamp = state.stamps.get(model);
    if (!cfg || stamp === undefined || cfg.modelStamp !== stamp) continue;
    const table = tableFor(model, md);
    let grantedAny = false;
    if (grantedSlugs.has(`${table}.read`)) {
      engineSlugs.push(`${table}.list`, `${table}.get`, `${table}.count`);
      grantedAny = true;
    }
    if (grantedSlugs.has(`${table}.create`)) {
      try {
        const fields = validateGuestAllowedFields(
          state.def,
          model,
          cfg.getAllowedFields(),
        );
        engineSlugs.push(`${table}.create`);
        createFields.set(model, Object.freeze(fields));
        grantedAny = true;
      } catch {
        // Invalid or stale field list grants nothing (fail closed).
      }
    }
    if (grantedAny) modelStamps.set(model, stamp);
  }
  if (engineSlugs.length === 0) return null;

  if (!(await verifyGuestPosture(baseDb, tenantId, state.appId, state.def)))
    return null;

  // Re-check that the live host did not advance while posture was probed.
  const latestHost = await withTenant(
    { tenantId, permissions: new Set<string>() },
    async () => hostFor('live'),
  );
  if (latestHost.version !== state.version) return null;

  return {
    version: state.version,
    modelStamps,
    engineSlugs,
    createFields,
    host: latestHost,
  };
}

/**
 * Admit a session-less guest caller on a record route (#5197 G1). Any failing
 * gate yields `PolicyError(401, 'sign in first')`, identical to an anonymous
 * request on an unknown or unconfigured workspace.
 */
export async function admitShellGuest(
  event: GuestEventLike,
  precheckedCorsOrigin: string | null = null,
): Promise<VerifiedGuest> {
  if (hasSessionCookie(event)) denyAnonymous();

  const addressed = await resolveAddressedTenant(event);
  if (!addressed) denyAnonymous();
  const { tenantId, baseDb } = addressed;

  try {
    const corsOrigin =
      precheckedCorsOrigin ??
      (event.request.headers.has('origin') &&
      event.request.headers.get('origin') !== event.url.origin
        ? await resolveGuestCorsOrigin(event)
        : null);

    const evaluated = await evaluateLiveGuestState(baseDb, tenantId);
    if (!evaluated) denyAnonymous();

    return mintVerifiedGuest({
      tenantId,
      version: evaluated.version,
      modelStamps: evaluated.modelStamps,
      slugs: evaluated.engineSlugs,
      createFields: evaluated.createFields,
      corsOrigin,
    });
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    denyAnonymous();
  }
}

function socketAddressOf(
  getClientAddress: (() => string) | undefined,
): string | undefined {
  try {
    return getClientAddress?.();
  } catch {
    return undefined;
  }
}

function tooManyResponse(
  tenantId: string,
  retryAfterSeconds: number,
  corsOrigin: string | null,
): Response {
  try {
    recordLimitNotice(tenantId, {
      kind: 'route',
      detail: { reason: 'guest_rate' },
      message:
        'Requests to your app are over the rate limit, so some were refused. They can try again shortly.',
    });
  } catch {}
  return withGuestCors(
    new Response(
      JSON.stringify({ error: 'too many requests', code: 'rate_limited' }),
      {
        status: 429,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'no-store',
          'retry-after': String(Math.max(1, Math.ceil(retryAfterSeconds))),
        },
      },
    ),
    corsOrigin,
  );
}

async function reserveGuestCap(
  tenantId: string,
): Promise<RequestCapReservation | null> {
  const gate = requestCapGate();
  if (!gate) return null;
  try {
    return await gate.check(tenantId);
  } catch {
    return null;
  }
}

function periodCapResponse(
  tenantId: string,
  capped: RequestCapRefusal,
  corsOrigin: string | null,
  hadOrigin: boolean,
  at?: number,
): Response {
  noteGuestRequest(tenantId, false, 'period_cap', at);
  try {
    recordLimitNotice(tenantId, {
      kind: 'period',
      cap: 'maxRequests',
      message: capped.message,
      ...(capped.window
        ? {
            detail: {
              reason: 'plan_requests',
              used: capped.used,
              limit: capped.limit,
              resetsAt: capped.resetsAt,
            },
          }
        : {}),
    });
  } catch {}
  return withGuestCors(
    new Response(
      JSON.stringify({
        error: capped.message,
        code: 'app_limit',
        cap: 'maxRequests',
        limit: capped.limit,
        current: capped.used,
        requested: 1,
        resetsAt: capped.resetsAt,
      }),
      {
        status: 429,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'no-store',
        },
      },
    ),
    corsOrigin,
    hadOrigin,
  );
}

export function noteGuestRequest(
  tenantId: string,
  limited: boolean,
  refused: string | null,
  at?: number,
): void {
  requestMeter().note({
    tenantId,
    callerKind: 'guest',
    limited,
    refused,
    ...(at !== undefined ? { at } : {}),
  });
}

/** Charge one guest read against the per-client and per-tenant read limiters. */
export function throttleGuestRead(
  event: GuestEventLike,
  guest: VerifiedGuest,
  nowMs: number = Date.now(),
): Response | null {
  let client: string;
  try {
    client = clientKeyFor(
      event.request,
      getTrustedProxyHops(),
      socketAddressOf(event.getClientAddress),
    );
  } catch {
    noteGuestRequest(guest.tenantId, true, 'rate_limited');
    return tooManyResponse(guest.tenantId, 60, guest.corsOrigin);
  }
  const tenantKey = guest.tenantId;
  const clientKey = `${tenantKey}:${client}`;
  const waits = [
    readLimiter.tenant.check(tenantKey, nowMs),
    readLimiter.client.check(clientKey, nowMs),
  ].filter((n): n is number => n !== null);
  if (waits.length > 0) {
    noteGuestRequest(guest.tenantId, true, 'rate_limited');
    return tooManyResponse(
      guest.tenantId,
      Math.max(...waits),
      guest.corsOrigin,
    );
  }
  readLimiter.tenant.record(tenantKey, nowMs);
  readLimiter.client.record(clientKey, nowMs);
  return null;
}

/** Run `fn` inside the verified guest's tenant scope, metering served/forbidden outcomes. */
export async function runGuestRead(
  event: GuestEventLike,
  guest: VerifiedGuest,
  fn: (ctx: {
    host: Awaited<ReturnType<typeof hostFor>>;
    caller: ReturnType<typeof guestPrincipalFor>;
  }) => Promise<Response>,
): Promise<Response> {
  const throttled = throttleGuestRead(event, guest);
  if (throttled) return throttled;
  const reservation = await reserveGuestCap(guest.tenantId);
  const capped = reservation?.refusal ?? null;
  if (capped) {
    try {
      reservation?.release();
    } catch {}
    return periodCapResponse(
      guest.tenantId,
      capped,
      guest.corsOrigin,
      event.request.headers.has('origin'),
      reservation?.at,
    );
  }
  let served = false;
  try {
    const baseDb = await getGuestBaseDb();
    const evaluated = await evaluateLiveGuestState(baseDb, guest.tenantId);
    if (!evaluated || evaluated.version !== guest.version)
      throw new PermissionDeniedError('permission denied');
    const freshGuest = mintVerifiedGuest({
      tenantId: guest.tenantId,
      version: evaluated.version,
      modelStamps: evaluated.modelStamps,
      slugs: evaluated.engineSlugs,
      createFields: evaluated.createFields,
      corsOrigin: guest.corsOrigin,
    });
    const response = await withTenant(
      { tenantId: guest.tenantId, permissions: new Set<string>() },
      async () => {
        const host = evaluated.host;
        const caller = guestPrincipalFor(freshGuest, host.def, host.version);
        return fn({ host, caller });
      },
    );
    served = response.status < 400;
    noteGuestRequest(
      guest.tenantId,
      false,
      response.status === 404
        ? 'not_found'
        : response.status >= 400
          ? 'error'
          : null,
      reservation?.at,
    );
    return withGuestCors(
      response,
      guest.corsOrigin,
      event.request.headers.has('origin'),
    );
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    noteGuestRequest(
      guest.tenantId,
      false,
      code === 'forbidden' || error instanceof PermissionDeniedError
        ? 'forbidden'
        : 'error',
      reservation?.at,
    );
    throw error;
  } finally {
    try {
      if (served) reservation?.commit();
      else reservation?.release();
    } catch {}
  }
}

/**
 * Execute a guest public submission (`POST /api/shell/records/[model]` or
 * `POST /api/app/<route>`): client + tenant rate limits, 16 KiB body cap,
 * `allowedFields` projection, no-read-back INSERT, and empty `201` response.
 */
export async function runGuestCreate(
  event: GuestEventLike,
  guest: VerifiedGuest,
  modelOrRoute:
    | { kind: 'model'; model: string }
    | { kind: 'route'; route: string },
  nowMs: number = Date.now(),
): Promise<Response> {
  let client: string;
  try {
    client = clientKeyFor(
      event.request,
      getTrustedProxyHops(),
      socketAddressOf(event.getClientAddress),
    );
  } catch {
    noteGuestRequest(guest.tenantId, true, 'rate_limited');
    return tooManyResponse(guest.tenantId, 60, guest.corsOrigin);
  }
  const tenantKey = guest.tenantId;
  const clientKey = `${tenantKey}:${client}`;

  // Pre-read client check so a throttled client cannot stream request bodies.
  const preWait = createLimiter.client.check(clientKey, nowMs);
  if (preWait !== null) {
    noteGuestRequest(guest.tenantId, true, 'rate_limited');
    return tooManyResponse(guest.tenantId, preWait, guest.corsOrigin);
  }

  const badBody = (status: number, message: string): Response => {
    createLimiter.client.record(clientKey, nowMs);
    noteGuestRequest(guest.tenantId, false, 'bad_request');
    return withGuestCors(
      new Response(JSON.stringify({ error: message }), {
        status,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'no-store',
        },
      }),
      guest.corsOrigin,
      event.request.headers.has('origin'),
    );
  };

  if (!isJsonContentType(event.request.headers.get('content-type')))
    return badBody(415, 'send application/json');

  let rawBytes: Uint8Array;
  try {
    rawBytes = await readBoundedBody(
      event.request,
      DEFAULT_GUEST_MAX_BODY_BYTES,
    );
  } catch (error) {
    if (error instanceof HttpPayloadTooLargeError)
      return badBody(413, 'body too large');
    if (error instanceof HttpBadRequestError)
      return badBody(400, error.publicMessage);
    throw error;
  }
  if (rawBytes.byteLength === 0)
    return badBody(400, 'body must be a JSON object');

  let parsed: unknown;
  try {
    parsed = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(rawBytes),
    );
  } catch {
    return badBody(400, 'body is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    return badBody(400, 'body must be a JSON object');

  const waits = [
    createLimiter.tenant.check(tenantKey, nowMs),
    createLimiter.client.check(clientKey, nowMs),
  ].filter((n): n is number => n !== null);
  if (waits.length > 0) {
    noteGuestRequest(guest.tenantId, true, 'rate_limited');
    return tooManyResponse(
      guest.tenantId,
      Math.max(...waits),
      guest.corsOrigin,
    );
  }
  createLimiter.tenant.record(tenantKey, nowMs);
  createLimiter.client.record(clientKey, nowMs);

  const reservation = await reserveGuestCap(guest.tenantId);
  const capped = reservation?.refusal ?? null;
  if (capped) {
    try {
      reservation?.release();
    } catch {}
    return periodCapResponse(
      guest.tenantId,
      capped,
      guest.corsOrigin,
      event.request.headers.has('origin'),
      reservation?.at,
    );
  }

  let served = false;
  try {
    const baseDb = await getGuestBaseDb();
    const evaluated = await evaluateLiveGuestState(baseDb, guest.tenantId);
    if (!evaluated || evaluated.version !== guest.version)
      throw new PermissionDeniedError('permission denied: guest create');
    const freshGuest = mintVerifiedGuest({
      tenantId: guest.tenantId,
      version: evaluated.version,
      modelStamps: evaluated.modelStamps,
      slugs: evaluated.engineSlugs,
      createFields: evaluated.createFields,
      corsOrigin: guest.corsOrigin,
    });
    await withTenant(
      { tenantId: guest.tenantId, permissions: new Set<string>() },
      async () => {
        const host = evaluated.host;
        const caller = guestPrincipalFor(freshGuest, host.def, host.version);
        let model: string | null = null;
        if (modelOrRoute.kind === 'model') {
          model = Object.hasOwn(host.def.models, modelOrRoute.model)
            ? modelOrRoute.model
            : null;
        } else {
          const matches = Object.entries(host.def.models)
            .filter(([m, md]) => routeFor(m, md) === modelOrRoute.route)
            .map(([m]) => m);
          model = matches.length === 1 ? matches[0] : null;
        }
        const admittedStamp = model ? guest.modelStamps.get(model) : undefined;
        const currentStamp = model
          ? freshGuest.modelStamps.get(model)
          : undefined;
        const allowedFields = model
          ? freshGuest.createFields.get(model)
          : undefined;
        if (
          !model ||
          admittedStamp === undefined ||
          currentStamp !== admittedStamp ||
          !allowedFields ||
          allowedFields.length === 0
        )
          throw new PermissionDeniedError('permission denied: guest create');
        await host.guestCreate(
          caller,
          model,
          [...allowedFields],
          parsed as Record<string, unknown>,
        );
      },
    );
    served = true;
    noteGuestRequest(guest.tenantId, false, null, reservation?.at);
    return withGuestCors(
      new Response(null, {
        status: 201,
        headers: { 'cache-control': 'no-store' },
      }),
      guest.corsOrigin,
      event.request.headers.has('origin'),
    );
  } catch (error) {
    if (error instanceof EngineError && error.details?.code === 'app_limit') {
      noteGuestRequest(guest.tenantId, false, 'app_limit', reservation?.at);
      return withGuestCors(
        new Response(
          JSON.stringify({
            error: 'submission limit reached',
            code: 'app_limit',
          }),
          {
            status: 429,
            headers: {
              'content-type': 'application/json',
              'cache-control': 'no-store',
            },
          },
        ),
        guest.corsOrigin,
        event.request.headers.has('origin'),
      );
    }
    const code = (error as { code?: unknown } | null)?.code;
    if (error instanceof PermissionDeniedError || code === 'forbidden') {
      noteGuestRequest(guest.tenantId, false, 'forbidden', reservation?.at);
      return withGuestCors(
        new Response(JSON.stringify({ error: 'permission denied' }), {
          status: 403,
          headers: {
            'content-type': 'application/json',
            'cache-control': 'no-store',
          },
        }),
        guest.corsOrigin,
        event.request.headers.has('origin'),
      );
    }
    noteGuestRequest(guest.tenantId, false, 'error', reservation?.at);
    throw error;
  } finally {
    try {
      if (served) reservation?.commit();
      else reservation?.release();
    } catch {}
  }
}
