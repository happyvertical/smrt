/**
 * Request-scoped session permission context helpers
 * @packageDocumentation
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { getPackageConfig } from '@happyvertical/smrt-config';
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { Membership } from '../models/Membership.js';
import {
  postgresPrincipalSettings,
  resolvePostgresSessionIdValue,
} from '../postgres-settings.js';
import { PermissionResolver } from './PermissionResolver.js';
import {
  type SessionContext,
  SessionService,
  type SessionServiceOptions,
} from './SessionService.js';

interface QueryableDatabase extends DatabaseInterface {
  beginTransaction?: () => Promise<TransactionDatabase>;
  url: string;
}

interface TransactionDatabase extends QueryableDatabase {
  commit: () => Promise<void>;
  isActive: () => boolean;
  rollback: () => Promise<void>;
}

export interface SessionPermissionRuntimeContext {
  database?: QueryableDatabase;
  permissions: string[];
  permissionSet: Set<string>;
  /**
   * Who the context acts for. Absent means a user (a session or a bound user
   * principal); `'guest'` is the unauthenticated guest of a tenant (#5196):
   * `userId` is `null`, nothing resolves per user, and no bypass or system
   * context exists.
   */
  callerKind?: 'user' | 'guest';
  membership: SessionContext['membership'];
  postgresRls: boolean;
  session: SessionContext | null;
  sessionId: string | null;
  superAdminBypass: boolean;
  systemContext: boolean;
  tenantId: string | null;
  user: SessionContext['user'] | null;
  userId: string | null;
}

export interface SessionPermissionRuntimeOptions extends SmrtClassOptions {
  enterTenantContext?: boolean;
  postgresRls?: boolean;
  /** The request's cookie or bearer value, never a session row id. */
  sessionToken?: string | null;
  sessionService?: SessionService;
  superAdminBypass?: boolean;
  systemContext?: boolean;
}

/**
 * Options for {@link withPrincipalPermissionContext}.
 *
 * Where {@link SessionPermissionRuntimeOptions} sources the principal from a
 * loaded session, this sources it directly from a `(userId, tenantId)` pair —
 * used to run work AS a bound principal (e.g. an agent persona's `runAsUserId`)
 * with that principal's *live* resolved permissions.
 */
export interface PrincipalPermissionRuntimeOptions extends SmrtClassOptions {
  /** Enter tenant context so tenant auto-filtering applies on every adapter. */
  enterTenantContext?: boolean;
  /**
   * Raw membership row for the `(userId, tenantId)` pair, forwarded to
   * {@link PermissionResolver.resolvePermissions}. Only consulted when
   * `permissions` is not supplied. Pass `null` to assert "no direct membership"
   * (enabling opt-in ancestor inheritance); leave `undefined` to let the
   * resolver look it up.
   */
  membership?: Membership | null;
  /**
   * Pre-resolved permission slugs. When omitted, the principal's permissions
   * are resolved LIVE via {@link PermissionResolver.resolvePermissions} so role
   * changes reflect on the next call.
   */
  permissions?: string[];
  /** Opt into Postgres RLS transaction wrapping (defaults to package config). */
  postgresRls?: boolean;
  /** Reuse an initialized resolver instead of creating one per call. */
  resolver?: PermissionResolver;
  /**
   * Id of the session this principal run was bound from, when the host has
   * one. **Server-set only** — never derive it from browser or user input.
   * Surfaced verbatim as `context.sessionId` (default `null`); it is an
   * UNVERIFIED label, not an authenticated session: it is never published to
   * the `smrt.session_id` RLS GUC (which stays empty for principal runs) and
   * never feeds permission resolution. No `session` object is
   * loaded or fabricated: `context.session` stays `null`.
   */
  sessionId?: string | null;
  /** Tenant the principal acts within. `null` resolves to no permissions. */
  tenantId: string | null;
  /** The user whose live permissions bound this execution. */
  userId: string;
}

/**
 * Options for the guest variant of {@link withPrincipalPermissionContext}
 * (#5196): an unauthenticated caller acting in one tenant with a guest
 * permission set the host already resolved (`GuestPermissionResolver`).
 *
 * A guest has no user: `userId` is `null`, `permissions` is required (it is
 * never resolved per user), and no session, bypass or system context exists.
 * It runs only under active PostgreSQL row-level security; otherwise the
 * context carries no tenant and no permissions.
 */
export interface GuestPrincipalPermissionRuntimeOptions
  extends SmrtClassOptions {
  callerKind: 'guest';
  /** Enter tenant context so tenant auto-filtering applies on every adapter. */
  enterTenantContext?: boolean;
  /** The guest permission set; the ceiling is already applied. */
  permissions: string[];
  /** Opt into Postgres RLS transaction wrapping (defaults to package config). */
  postgresRls?: boolean;
  /** The tenant the guest acts in. Required. */
  tenantId: string;
  /** A guest has no user. */
  userId: null;
}

/**
 * The controls shared by both permission-context entry points that influence
 * transaction wrapping and tenant-context entry.
 */
interface PermissionRuntimeControls {
  enterTenantContext?: boolean;
  /** Guest entry (#5196): refuse to carry any permission without active RLS. */
  guest?: boolean;
  postgresRls?: boolean;
  systemContext?: boolean;
}

type PermissionRuntimeDatabaseConfig =
  | SmrtClassOptions['db']
  | SmrtClassOptions['persistence'];

declare global {
  // eslint-disable-next-line no-var
  var __smrtGetRequestPermissionContext:
    | (() => SessionPermissionRuntimeContext | undefined)
    | undefined;
  // `__smrtGetRequestScopedDatabase` is declared canonically by
  // @happyvertical/smrt-core (see DatabaseConfig in core/src/database.ts).
  // Redeclaring it here with the package-private QueryableDatabase type broke
  // consumer type-checking (#2342); QueryableDatabase extends DatabaseInterface
  // and so already satisfies the canonical DatabaseConfig signature.
}

// globalThis key for the shared AsyncLocalStorage. Bundler pipelines can
// evaluate this module more than once from a single copy on disk; a
// module-local storage would strand context entered through one instance
// (the `globalThis.__smrtGetRequestPermissionContext` getter below only helps
// readers reach the FIRST instance's storage — a second instance running
// `.run()` would still be invisible). Symbol.for() resolves identically in
// every instance, so all of them share the one storage.
const PERMISSION_STORAGE_KEY = Symbol.for(
  'smrt:session-permission-context-storage',
);

function resolvePermissionContextStorage(): AsyncLocalStorage<SessionPermissionRuntimeContext> {
  const root = globalThis as typeof globalThis & {
    [PERMISSION_STORAGE_KEY]?: AsyncLocalStorage<SessionPermissionRuntimeContext>;
  };
  root[PERMISSION_STORAGE_KEY] ??=
    new AsyncLocalStorage<SessionPermissionRuntimeContext>();
  return root[PERMISSION_STORAGE_KEY];
}

const requestPermissionContextStorage = resolvePermissionContextStorage();

export function getCurrentSessionPermissionContext():
  | SessionPermissionRuntimeContext
  | undefined {
  return requestPermissionContextStorage.getStore();
}

export function getRequestScopedDatabase(): QueryableDatabase | undefined {
  return getCurrentSessionPermissionContext()?.database;
}

globalThis.__smrtGetRequestPermissionContext ??=
  getCurrentSessionPermissionContext;
globalThis.__smrtGetRequestScopedDatabase ??= getRequestScopedDatabase;

function isProbablyPostgres(
  configDb: SmrtClassOptions['db'],
  database: QueryableDatabase,
): boolean {
  if (
    configDb &&
    typeof configDb === 'object' &&
    !('query' in configDb) &&
    'type' in configDb &&
    configDb.type === 'postgres'
  ) {
    return true;
  }

  if (typeof database.url === 'string' && database.url.startsWith('postgres')) {
    return true;
  }

  return (database.constructor?.name || '').toLowerCase().includes('postgres');
}

export { resolvePostgresSessionIdValue };

async function setPostgresSessionVariables(
  database: QueryableDatabase,
  context: SessionPermissionRuntimeContext,
): Promise<void> {
  // `name` is one of the six fixed constants of `postgresPrincipalSettings`.
  for (const [name, value] of postgresPrincipalSettings(context))
    await database.query(`SELECT set_config('${name}', $1, true)`, value);
}

function isModuleNotFoundError(error: unknown): boolean {
  return (
    error instanceof Error &&
    ((error as NodeJS.ErrnoException).code === 'ERR_MODULE_NOT_FOUND' ||
      /Cannot find package '@happyvertical\/smrt-tenancy'/.test(error.message))
  );
}

/**
 * The tenancy package, or `undefined` when it is not installed. Only the
 * import is guarded: an error the caller's callback throws is never read as
 * a missing package, so the callback runs at most once.
 */
async function loadTenancy(): Promise<
  typeof import('@happyvertical/smrt-tenancy') | undefined
> {
  try {
    return await import('@happyvertical/smrt-tenancy');
  } catch (error) {
    if (isModuleNotFoundError(error)) return undefined;
    throw error;
  }
}

async function runWithOptionalTenantContext<T>(
  controls: PermissionRuntimeControls,
  context: SessionPermissionRuntimeContext,
  fn: () => Promise<T>,
): Promise<T> {
  if (controls.systemContext) {
    const tenancy = await loadTenancy();
    return tenancy ? await tenancy.withSystemContext(fn) : await fn();
  }

  if (!controls.enterTenantContext || !context.tenantId) {
    return await fn();
  }

  const tenancy = await loadTenancy();
  if (!tenancy) return await fn();
  return await tenancy.withTenant(
    {
      database: context.database,
      permissions: context.permissionSet,
      superAdminBypass: context.superAdminBypass,
      tenantId: context.tenantId,
      user: context.user ?? undefined,
      userId: context.userId ?? undefined,
    },
    fn,
  );
}

/**
 * Shared runtime: given an already-resolved principal `spec` and the base
 * database, optionally open a Postgres RLS transaction, publish the principal
 * onto the DB session (`set_config(..., is_local=true)`), and run `fn` inside
 * the request-scoped ALS store (and optional tenant context).
 *
 * Both {@link withSessionPermissionContext} (principal from a loaded session)
 * and {@link withPrincipalPermissionContext} (principal from a `userId` +
 * live-resolved permissions) funnel through here, so the transaction lifecycle
 * and the exact DB-session publication stay identical no matter which door the
 * principal entered through.
 */
async function runWithinPermissionRuntime<T>(
  controls: PermissionRuntimeControls,
  configuredDb: PermissionRuntimeDatabaseConfig,
  baseDatabase: QueryableDatabase,
  spec: {
    permissions: string[];
    membership: SessionContext['membership'];
    session: SessionContext | null;
    sessionId: string | null;
    superAdminBypass: boolean;
    systemContext: boolean;
    tenantId: string | null;
    user: SessionContext['user'] | null;
    userId: string | null;
  },
  fn: (context: SessionPermissionRuntimeContext) => Promise<T>,
): Promise<T> {
  const config = getPackageConfig<{
    permissions?: { postgres?: { enabled?: boolean } };
  }>('users', {});
  const usePostgresRls =
    (controls.postgresRls ?? config.permissions?.postgres?.enabled ?? false) &&
    isProbablyPostgres(configuredDb, baseDatabase);

  let transaction: TransactionDatabase | undefined;
  let rolledBack = false;
  if (usePostgresRls) {
    if (!baseDatabase.beginTransaction) {
      throw new Error(
        'Postgres RLS requires a database adapter that supports beginTransaction().',
      );
    }
    transaction = await baseDatabase.beginTransaction();
  }

  // A guest is only ever admitted by row-level security. If the connection
  // is not (or cannot be) in the RLS transaction, the guest context carries
  // no tenant and no permission: nothing the database would not enforce.
  const guestWithoutRls = controls.guest === true && !usePostgresRls;
  const permissions = guestWithoutRls ? [] : spec.permissions;
  const runtimeContext: SessionPermissionRuntimeContext = {
    database: transaction ?? baseDatabase,
    ...(controls.guest ? { callerKind: 'guest' as const } : {}),
    permissions,
    permissionSet: new Set(permissions),
    membership: spec.membership,
    postgresRls: usePostgresRls,
    session: spec.session,
    sessionId: spec.sessionId,
    superAdminBypass: spec.superAdminBypass,
    systemContext: spec.systemContext,
    tenantId: guestWithoutRls ? null : spec.tenantId,
    user: spec.user,
    userId: spec.userId,
  };

  try {
    if (transaction) {
      await setPostgresSessionVariables(transaction, runtimeContext);
    }

    return await requestPermissionContextStorage.run(runtimeContext, async () =>
      runWithOptionalTenantContext(controls, runtimeContext, () =>
        fn(runtimeContext),
      ),
    );
  } catch (error) {
    if (transaction) {
      const active = transaction.isActive ? transaction.isActive() : true;
      if (active) {
        rolledBack = true;
        await transaction.rollback();
      }
    }
    throw error;
  } finally {
    if (transaction && !rolledBack) {
      const active = transaction.isActive ? transaction.isActive() : true;
      if (active) {
        await transaction.commit();
      }
    }
  }
}

export async function withSessionPermissionContext<T>(
  options: SessionPermissionRuntimeOptions,
  fn: (context: SessionPermissionRuntimeContext) => Promise<T>,
): Promise<T> {
  const {
    enterTenantContext: _enterTenantContext,
    postgresRls: _postgresRls,
    sessionToken: _sessionToken,
    sessionService: _sessionService,
    superAdminBypass: _superAdminBypass,
    systemContext: _systemContext,
    ...sessionServiceOptions
  } = options;
  const sessionService =
    options.sessionService ??
    (await SessionService.create({
      ...sessionServiceOptions,
    } as SessionServiceOptions));
  const configuredDb =
    (sessionServiceOptions as SessionServiceOptions).db ??
    (sessionServiceOptions as SessionServiceOptions).persistence;
  const session =
    options.sessionToken === undefined || options.sessionToken === null
      ? null
      : await sessionService.loadSessionContextByToken(options.sessionToken);
  const baseDatabase = sessionService.getDatabase() as QueryableDatabase;
  // A session under a permission ceiling (#3276) is capped by policy that
  // bypass and system context would void, so it never receives either —
  // whatever the host asked for on this request.
  // A session refused for its tenant (#6044) loads as null, so its ceiling is
  // unknown here: it gets neither.
  const refused =
    !session &&
    !!options.sessionToken &&
    !!(options.superAdminBypass || options.systemContext) &&
    (await sessionService.isSessionTenantRefusedByToken(options.sessionToken));
  const ceilinged = Array.isArray(session?.permissionCeiling);
  const restricted = refused || ceilinged;
  const superAdminBypass = !restricted && (options.superAdminBypass ?? false);
  const systemContext = !restricted && (options.systemContext ?? false);

  return runWithinPermissionRuntime(
    {
      enterTenantContext: options.enterTenantContext,
      postgresRls: options.postgresRls,
      systemContext,
    },
    configuredDb,
    baseDatabase,
    {
      permissions: session?.permissions ?? [],
      membership: session?.membership ?? null,
      session,
      sessionId: session?.sessionId ?? null,
      superAdminBypass,
      systemContext,
      tenantId: session?.tenantId ?? null,
      user: session?.user ?? null,
      userId: session?.user.id ?? null,
    },
    fn,
  );
}

/**
 * Run `fn` AS a bound principal — a `(userId, tenantId)` pair rather than a
 * session — inside a session-permission context carrying that principal's
 * **live** resolved permissions.
 *
 * This is the door-agnostic mechanism behind "execute as principal": it does
 * NOT introduce a new authorization layer. It resolves the principal's
 * permissions through the standard {@link PermissionResolver} cascade (unless
 * the caller passes a pre-resolved set) and publishes `(smrt.user_id,
 * smrt.tenant_id, smrt.permissions[])` onto the DB session exactly like
 * {@link withSessionPermissionContext}, so the manifest-derived Postgres RLS
 * policies bound every query on that session per-`(table, action)`.
 *
 * A principal run never bypasses: `super_admin_bypass` and `system_context`
 * are always published as `false`. Resolution runs on the base connection
 * BEFORE any RLS transaction opens (identical ordering to session loading), so
 * the trusted cascade is never bounded by the not-yet-published principal.
 *
 * With RLS off (SQLite/dev) the same permission set is still resolved and
 * carried, but the DB has no per-operation teeth — callers relying on this on a
 * non-Postgres adapter must additionally assert the catalog permission for the
 * `(collection, action)` at their tool/exec seam (see
 * `assertOperationPermission`).
 */
export async function withPrincipalPermissionContext<T>(
  options:
    | PrincipalPermissionRuntimeOptions
    | GuestPrincipalPermissionRuntimeOptions,
  fn: (context: SessionPermissionRuntimeContext) => Promise<T>,
): Promise<T> {
  if ((options as { callerKind?: unknown }).callerKind !== undefined) {
    if ((options as { callerKind?: unknown }).callerKind !== 'guest') {
      throw new Error('Unknown principal caller kind.');
    }
    return withGuestPrincipalPermissionContext(
      options as GuestPrincipalPermissionRuntimeOptions,
      fn,
    );
  }
  const userOptions = options as PrincipalPermissionRuntimeOptions;
  const {
    enterTenantContext: _enterTenantContext,
    membership,
    permissions: providedPermissions,
    postgresRls: _postgresRls,
    resolver: providedResolver,
    sessionId: boundSessionId,
    tenantId,
    userId,
    ...serviceOptions
  } = userOptions;

  // Reuse SessionService purely as the blessed database accessor — no session
  // is loaded on this path; the principal comes straight from (userId,
  // tenantId).
  const sessionService = await SessionService.create({
    ...serviceOptions,
  } as SessionServiceOptions);
  const configuredDb =
    (serviceOptions as SessionServiceOptions).db ??
    (serviceOptions as SessionServiceOptions).persistence;
  const baseDatabase = sessionService.getDatabase() as QueryableDatabase;

  // Resolve the bound principal's LIVE permission set unless the caller passed
  // one explicitly. Distinguish "not provided" (`undefined` → resolve live)
  // from "explicitly empty" (`[]` → run with ZERO permissions): a truthy test
  // would treat an intentional empty set as "not provided" and fail open. A
  // missing tenant likewise resolves to no permissions (fail closed).
  let permissions: string[];
  if (providedPermissions !== undefined) {
    permissions = providedPermissions;
  } else if (tenantId) {
    const resolver =
      providedResolver ??
      (await PermissionResolver.create({
        ...serviceOptions,
      } as SmrtClassOptions));
    const resolved = await resolver.resolvePermissions(
      userId,
      tenantId,
      membership === undefined ? {} : { membership },
    );
    permissions = Array.from(resolved.permissions);
  } else {
    permissions = [];
  }

  return runWithinPermissionRuntime(
    {
      enterTenantContext: userOptions.enterTenantContext,
      postgresRls: userOptions.postgresRls,
      systemContext: false,
    },
    configuredDb,
    baseDatabase,
    {
      permissions,
      membership: null,
      session: null,
      sessionId:
        typeof boundSessionId === 'string' && boundSessionId.length > 0
          ? boundSessionId
          : null,
      superAdminBypass: false,
      systemContext: false,
      tenantId: tenantId ?? null,
      user: null,
      userId,
    },
    fn,
  );
}

/**
 * The guest variant of {@link withPrincipalPermissionContext} (#5196). The
 * same transaction lifecycle and transaction-local `set_config(..., true)`
 * publication as every other principal; no per-user resolution, session,
 * bypass or system context. Fails closed on anything malformed: a guest needs
 * a tenant, a `null` user and an explicit permission list.
 */
async function withGuestPrincipalPermissionContext<T>(
  options: GuestPrincipalPermissionRuntimeOptions,
  fn: (context: SessionPermissionRuntimeContext) => Promise<T>,
): Promise<T> {
  const {
    callerKind: _callerKind,
    enterTenantContext,
    permissions,
    postgresRls,
    tenantId,
    userId,
    ...serviceOptions
  } = options;
  if (userId !== null) {
    throw new Error('A guest principal has no user.');
  }
  if (typeof tenantId !== 'string' || tenantId.length === 0) {
    throw new Error('A guest principal requires a tenant.');
  }
  if (
    !Array.isArray(permissions) ||
    !permissions.every((slug) => typeof slug === 'string')
  ) {
    throw new Error('A guest principal requires an explicit permission list.');
  }
  const sessionService = await SessionService.create({
    ...serviceOptions,
  } as SessionServiceOptions);
  const configuredDb =
    (serviceOptions as SessionServiceOptions).db ??
    (serviceOptions as SessionServiceOptions).persistence;
  const baseDatabase = sessionService.getDatabase() as QueryableDatabase;

  return runWithinPermissionRuntime(
    {
      enterTenantContext,
      guest: true,
      postgresRls,
      systemContext: false,
    },
    configuredDb,
    baseDatabase,
    {
      permissions: [...permissions],
      membership: null,
      session: null,
      sessionId: null,
      superAdminBypass: false,
      systemContext: false,
      tenantId,
      user: null,
      userId: null,
    },
    fn,
  );
}
