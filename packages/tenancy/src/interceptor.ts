/**
 * Tenant Interceptor - Core enforcement mechanism
 *
 * Registers with GlobalInterceptors in smrt-core to automatically:
 * - Filter queries by tenant ID
 * - Validate tenant context on save/delete
 * - Block or audit raw SQL on tenant-scoped classes
 *
 * @see https://github.com/happyvertical/smrt/issues/675
 */

import { createLogger } from '@happyvertical/logger';
import type { SmrtObject } from '@happyvertical/smrt-core';
import {
  boundMemberTenancy,
  type CollectionInterceptor,
  type DispatchBus,
  GlobalInterceptors,
  type InterceptorContext,
  type ListOptions,
  type QueryInterceptResult,
  type QueryOptions,
  type RequestTenantContextHooks,
  resolveGetStringFilter,
  resolveWhereKey,
  setAiUsageTenantResolver,
  setDispatchTenantResolver,
  setRequestTenantContextHooks,
  setTenantEntryPointRunner,
  setTenantPolicySource,
  setTenantScopedClassResolver,
  type TenantPolicyLookup,
  whereColumnName,
} from '@happyvertical/smrt-core';
import {
  enterTenantContext,
  getCurrentTenant,
  getTenantId,
  hasLocalTenantBinding,
  isSuperAdminBypass,
  isSystemContext,
  requiresLocalTenantContext,
  runInPrincipalContext,
  TenantContextError,
  TenantIsolationError,
  withSystemContext,
  withTenant,
} from './context.js';
import {
  isTenancyEnabled,
  setTenancyEnabled,
  tenantPolicyGeneration,
} from './enabled-state.js';
import { runTenantScopedEntryPoint } from './entry-point.js';
import {
  getTenantScopedConfig,
  isTenantScopedClass,
  type TenantScopedConfig,
} from './registry.js';

import { assertTenantReadAllowed } from './tenant-global-queries.js';
import { getTenantGlobalReadScope } from './tenant-global-read-scope.js';
import { getTenantHierarchyReadScope } from './tenant-hierarchy-read-scope.js';

function assertHierarchyReadScope(
  tenancyIdentity: string,
  operation: 'list' | 'get' | 'query' | 'save' | 'delete',
): ReturnType<typeof getTenantHierarchyReadScope> {
  const scope = getTenantHierarchyReadScope();
  if (!scope) return undefined;
  const actor = getCurrentTenant();
  if (
    !actor ||
    actor.tenantId !== scope.actorTenantId ||
    actor.userId !== scope.actorUserId
  ) {
    throw new TenantIsolationError(
      'Tenant hierarchy read scope actor changed or is unavailable',
    );
  }
  // Point reads retain their ordinary predicate, but cannot switch actors.
  if (operation === 'get') return scope;
  if (operation !== 'list') {
    throw new TenantIsolationError(
      `Tenant hierarchy read scope does not permit ${operation}`,
    );
  }
  if (!scope.collections.includes(tenancyIdentity)) {
    throw new TenantIsolationError(
      `Tenant hierarchy read scope does not allow ${tenancyIdentity}`,
    );
  }
  return scope;
}

const logger = createLogger({ level: 'info' });

/**
 * Values of every direct filter on the tenant column in one condition record,
 * or `null` when the record has none.
 *
 * A filter key is caller spelling: `tenantId`, `tenant_id`, `TenantId` and
 * `tenantId =` all resolve to the same column, and core filters on the
 * resolved column. So the tenant filter is recognised by resolved column, not
 * by the literal `tenantField` key, and every spelling present is returned for
 * validation. A scalar contributes itself; an array (core's IN shorthand,
 * #1495) contributes each element.
 *
 * Keys with an explicit non-equality operator (`tenantId !=`, `tenantId in`)
 * are not direct filters: the caller's tenant predicate is still added beside
 * them, so they can only narrow the result.
 */
function directTenantFilterValues(
  condition: Record<string, unknown>,
  tenantField: string,
): unknown[] | null {
  const tenantColumn = whereColumnName(tenantField);
  let values: unknown[] | null = null;
  for (const key of Object.keys(condition)) {
    const resolved = resolveWhereKey(key);
    if (
      resolved.column !== tenantColumn ||
      resolved.path !== null ||
      resolved.operator !== '='
    ) {
      continue;
    }
    const value = condition[key];
    values ??= [];
    if (Array.isArray(value)) values.push(...value);
    else values.push(value);
  }
  return values;
}

/**
 * Policy controlling what happens when raw SQL is executed against a
 * tenant-scoped class without an explicit bypass.
 *
 * - `'throw'` — Raises a `TenantIsolationError` (most secure; default).
 * - `'warn'`  — Logs a `console.warn` but allows the query to proceed (useful
 *               during migration periods).
 * - `'allow'` — Silently allows the query; not recommended for production.
 *
 * @see TenantInterceptorOptions.rawQueryPolicy
 * @see enableTenancy
 */
export type RawQueryPolicy = 'throw' | 'warn' | 'allow';

/**
 * Configuration options accepted by `createTenantInterceptor()` and
 * `enableTenancy()`.
 *
 * All options are optional; reasonable defaults are applied.  The callback
 * hooks (`onRawQuery`, `onMissingContext`, `onIsolationViolation`) are useful
 * for logging and alerting without altering the enforcement behaviour.
 *
 * @see createTenantInterceptor
 * @see enableTenancy
 */
export interface TenantInterceptorOptions {
  /**
   * Policy for raw SQL queries on tenant-scoped classes
   * - 'throw': Throw error (most secure, default)
   * - 'warn': Log warning but allow (for migration)
   * - 'allow': Silently allow (not recommended for production)
   * @default 'throw'
   */
  rawQueryPolicy?: RawQueryPolicy;

  /**
   * Called when a raw query is attempted on a tenant-scoped class
   * Useful for logging/auditing
   */
  onRawQuery?: (
    className: string,
    sql: string,
    context: InterceptorContext,
  ) => void;

  /**
   * Called when tenant context is missing for a tenant-scoped operation
   */
  onMissingContext?: (
    className: string,
    operation: string,
    context: InterceptorContext,
  ) => void;

  /**
   * Called when an isolation violation is detected
   */
  onIsolationViolation?: (
    className: string,
    expectedTenantId: string,
    actualTenantId: string,
    context: InterceptorContext,
  ) => void;

  /**
   * DispatchBus instance for emitting provisioning events on lifecycle changes.
   * When provided along with directoryClasses, afterSave/afterDelete hooks
   * emit dispatches like `directory.membership.created`.
   */
  dispatchBus?: DispatchBus;

  /**
   * Class names to emit directory dispatches for on save/delete lifecycle events.
   * Only classes listed here will trigger dispatch emissions.
   * @example ['Tenant', 'Membership', 'User']
   */
  directoryClasses?: string[];
}

const DEFAULT_OPTIONS: TenantInterceptorOptions = {
  rawQueryPolicy: 'throw',
};

function getTenancyIdentity(
  className: string,
  context: InterceptorContext,
): string {
  return context.qualifiedClassName ?? className;
}

/**
 * The tenancy configuration the interceptor applies to a class: inside a
 * request whose tenancy was resolved (#5375), the policy bound to that
 * request for the route model and every STI member it serves, never a fresh
 * lookup that may have changed since admission; otherwise the live
 * registration.
 */
function effectiveConfig(
  tenancyIdentity: string,
): TenantScopedConfig | undefined {
  const bound = boundMemberTenancy(tenancyIdentity);
  if (!bound) return getTenantScopedConfig(tenancyIdentity);
  if (bound.state === 'unscoped') return undefined;
  // A failed lookup, or a scoped policy missing its mode or field, is never
  // read as "not scoped".
  if (bound.state !== 'scoped' || !bound.mode || !bound.field) {
    throw new TenantIsolationError(
      `The tenancy of ${tenancyIdentity} could not be resolved`,
    );
  }
  return {
    mode: bound.mode,
    field: bound.field,
    autoFilter: true,
    autoPopulate: bound.autoPopulate,
    allowSuperAdminBypass: bound.allowSuperAdminBypass,
  };
}

/** The tenancy policy source core reads on request paths (#5375). */
function tenantPolicyOf(key: string): TenantPolicyLookup {
  try {
    const config = getTenantScopedConfig(key);
    return config
      ? {
          kind: 'resolved',
          policy: {
            mode: config.mode,
            field: config.field,
            allowSuperAdminBypass: config.allowSuperAdminBypass === true,
            autoPopulate: config.autoPopulate !== false,
          },
        }
      : { kind: 'absent' };
  } catch (error) {
    return {
      kind: 'failed',
      reason:
        (error instanceof Error ? error.message : '') || 'policy lookup failed',
    };
  }
}

/**
 * Whether an active super-admin bypass applies to this class (#2973).
 *
 * The ambient `withSuperAdminBypass()` flag only lifts tenant enforcement for
 * classes that opt in with `allowSuperAdminBypass: true`. Classes that leave
 * it at the `false` default — or whose config cannot be resolved — keep their
 * full tenant boundary (fail closed).
 */
function isSuperAdminBypassAllowed(tenancyIdentity: string): boolean {
  if (!isSuperAdminBypass()) return false;
  return effectiveConfig(tenancyIdentity)?.allowSuperAdminBypass === true;
}

/**
 * Extract a plain-object snapshot of an instance for dispatch payloads.
 *
 * Prefers `toJSON()` when available (all real SmrtObject instances) because
 * it returns only data fields and excludes internal handles like `_db`, `_ai`,
 * and `_fs` which may contain circular references (e.g. connection pools with
 * Timeout objects).
 *
 * @see https://github.com/happyvertical/smrt/issues/946
 */
function serializeInstance(
  instance: SmrtObject,
  className: string,
): Record<string, unknown> {
  // Documented exception to the "never call toJSON() directly" convention
  // (docs/content/standards.md §7): the interceptor must serialize whatever
  // instance is handed to it, including workspace stubs and plain-object
  // doubles used in unit tests whose classes may not extend SmrtObject and
  // therefore have no `transformJSON()` hook. Using `toJSON()` here is a
  // duck-typed fallback — when present, it strips framework-internal handles
  // for us; when absent, we fall through to manual key iteration below.
  const maybeToJSON = (instance as { toJSON?: unknown }).toJSON;
  if (typeof maybeToJSON === 'function') {
    return {
      className,
      ...(maybeToJSON.call(instance) as Record<string, unknown>),
    };
  }

  // Fallback for plain-object stubs (e.g. in unit tests):
  // skip functions and framework-internal properties
  const result: Record<string, unknown> = { className };
  const record = instance as unknown as Record<string, unknown>;
  for (const key of Object.keys(instance)) {
    const value = record[key];
    if (typeof value !== 'function') {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Create a `CollectionInterceptor` that enforces tenant isolation on all
 * `SmrtCollection` operations.
 *
 * The returned interceptor hooks into the smrt-core `GlobalInterceptors`
 * pipeline at priority 100 (runs before all other interceptors) and
 * handles the following lifecycle hooks:
 *
 * | Hook          | Behaviour |
 * |---------------|-----------|
 * | `beforeList`  | Injects tenant filter into `WHERE`; validates explicit filters. |
 * | `beforeGet`   | Resolves string lookups (id vs slug) and adds the tenant predicate. |
 * | `beforeSave`  | Auto-populates `tenantId`; validates existing values. |
 * | `beforeDelete`| Validates the instance's `tenantId` matches context. |
 * | `beforeQuery` | Enforces `rawQueryPolicy` on raw SQL calls. |
 * | `afterSave`   | Emits `directory.<class>.created/updated` via `dispatchBus`. |
 * | `afterDelete` | Emits `directory.<class>.deleted` via `dispatchBus`. |
 *
 * Use `enableTenancy()` to register the interceptor globally.  Call this
 * directly only when you need multiple interceptor instances (e.g., for
 * isolated tests or feature flags).
 *
 * @param options - Configuration for the interceptor.
 * @returns A `CollectionInterceptor` ready to be registered with
 *   `GlobalInterceptors.register()`.
 *
 * @example
 * ```typescript
 * import { createTenantInterceptor } from '@happyvertical/smrt-tenancy';
 * import { GlobalInterceptors } from '@happyvertical/smrt-core';
 *
 * const interceptor = createTenantInterceptor({ rawQueryPolicy: 'warn' });
 * GlobalInterceptors.register(interceptor);
 * ```
 *
 * @see enableTenancy
 * @see TenantInterceptorOptions
 */
export function createTenantInterceptor(
  options: TenantInterceptorOptions = {},
): CollectionInterceptor {
  const opts = { ...DEFAULT_OPTIONS, ...options };

  return {
    name: 'smrt-tenancy',
    priority: 100, // High priority - should run first

    /**
     * Before list: Add tenant filter to queries
     */
    beforeList(
      className: string,
      listOptions: ListOptions,
      context: InterceptorContext,
    ): ListOptions | undefined {
      // Check if this class is tenant-scoped
      const tenancyIdentity = getTenancyIdentity(className, context);
      if (!effectiveConfig(tenancyIdentity)) {
        return; // Not tenant-scoped, pass through
      }

      const hierarchyReadScope = assertHierarchyReadScope(
        tenancyIdentity,
        'list',
      );
      // A hierarchy capability remains bounded even inside an opted-in bypass.
      // Super-admin bypass applies only to classes that opt in (#2973).
      if (!hierarchyReadScope && isSuperAdminBypassAllowed(tenancyIdentity)) {
        return; // Bypass enabled and allowed for this class, pass through
      }

      // Check for system context (explicit bypass via withSystemContext)
      if (isSystemContext()) {
        return; // System context bypasses tenant checks
      }

      const config = effectiveConfig(tenancyIdentity);
      const tenantContext = getCurrentTenant();
      if (hierarchyReadScope) {
        const tenantField = config?.field || 'tenantId';
        const where = listOptions.where || {};
        const groups = Array.isArray(where) ? where : [[where]];
        if (!groups.length || groups.some((group) => !group.length)) {
          throw new Error('Invalid DNF where clause for tenant hierarchy list');
        }
        const allowed = new Set<unknown>(hierarchyReadScope.tenantIds);
        if (hierarchyReadScope.includeGlobal) allowed.add(null);
        for (const group of groups) {
          for (const condition of group) {
            const values = directTenantFilterValues(condition, tenantField);
            if (values?.some((value) => !allowed.has(value))) {
              throw new TenantIsolationError(
                `Tenant hierarchy read scope rejected an out-of-scope ${tenantField} filter`,
              );
            }
          }
        }
        return {
          ...listOptions,
          // SQL IN does not match NULL. Preserve each caller conjunction in
          // both branches so global rows cannot bypass the caller's filters.
          where: groups.flatMap((group) => {
            const scoped = [
              ...group,
              { [tenantField]: hierarchyReadScope.tenantIds },
            ];
            return hierarchyReadScope.includeGlobal
              ? [scoped, [...group, { [tenantField]: null }]]
              : [scoped];
          }),
        };
      }
      const globalReadTenant = getTenantGlobalReadScope();
      if (globalReadTenant !== undefined) {
        // Recheck if nested code changed actors after entering the capability.
        assertTenantReadAllowed(globalReadTenant, 'tenant/global list');
        const tenantField = config?.field || 'tenantId';
        const where = listOptions.where || {};
        const groups = Array.isArray(where) ? where : [[where]];
        if (!groups.length || groups.some((group) => !group.length)) {
          throw new Error('Invalid DNF where clause for tenant/global list');
        }
        return {
          ...listOptions,
          where: groups.flatMap((group) => [
            [...group, { [tenantField]: globalReadTenant }],
            [...group, { [tenantField]: null }],
          ]),
        };
      }

      // If no tenant context and mode is 'required', throw
      if (!tenantContext) {
        if (config?.mode === 'required' || requiresLocalTenantContext()) {
          opts.onMissingContext?.(className, 'list', context);
          throw new TenantContextError(
            `Tenant context required for listing ${className}. ` +
              `Use withTenant() or configure TenantContext middleware.`,
          );
        }
        return; // Mode is 'optional', allow without filtering
      }

      // Add tenant filter to where clause
      const tenantField = config?.field || 'tenantId';
      const where = listOptions.where || {};

      // Preserve DNF predicates (outer OR, inner AND) by applying the tenant
      // predicate to every branch. Flattening this shape into an object would
      // make one branch escape tenant scope, so validate direct tenant filters
      // branch-by-branch before adding the current tenant where absent.
      if (Array.isArray(where)) {
        if (
          where.length === 0 ||
          where.some((andGroup) => andGroup.length === 0)
        ) {
          throw new Error(
            'Invalid DNF where clause: every OR branch must contain at least one condition',
          );
        }
        const scopedWhere = where.map((andGroup) => {
          const directValues = andGroup.flatMap(
            (condition) =>
              directTenantFilterValues(condition, tenantField) ?? [],
          );
          const offendingIndex = directValues.findIndex(
            (value) => value !== tenantContext.tenantId,
          );
          if (offendingIndex !== -1) {
            const offending = directValues[offendingIndex];
            opts.onIsolationViolation?.(
              className,
              tenantContext.tenantId,
              String(offending),
              context,
            );
            throw new TenantIsolationError(
              `Tenant isolation violation in ${className} query: ` +
                `context tenant is '${tenantContext.tenantId}' but query filters by '${String(offending)}'`,
              {
                tenantId: tenantContext.tenantId,
                attemptedTenantId: String(offending),
              },
            );
          }
          return directValues.length > 0
            ? andGroup
            : [...andGroup, { [tenantField]: tenantContext.tenantId }];
        });
        return { ...listOptions, where: scopedWhere };
      }

      // Check if tenant filter is already present, under any spelling of the
      // key that resolves to the tenant column.
      const filterValues = directTenantFilterValues(where, tenantField);
      if (filterValues) {
        // Validate it matches context. The filter may be a scalar
        // (`tenantId: 'x'`) or an IN-style array (`tenantId: ['x']`) —
        // smrt-core auto-converts array values to SQL IN clauses, so an
        // array containing only the context tenant is a valid filter.
        // See https://github.com/happyvertical/smrt/issues/1495
        // findIndex (not find) so a literal null/undefined filter value is
        // still flagged as a violation rather than mistaken for "not found"
        const offendingIndex = filterValues.findIndex(
          (value) => value !== tenantContext.tenantId,
        );
        if (offendingIndex !== -1) {
          const offending = filterValues[offendingIndex];
          opts.onIsolationViolation?.(
            className,
            tenantContext.tenantId,
            String(offending),
            context,
          );
          throw new TenantIsolationError(
            `Tenant isolation violation in ${className} query: ` +
              `context tenant is '${tenantContext.tenantId}' but query filters by '${String(offending)}'`,
            {
              tenantId: tenantContext.tenantId,
              attemptedTenantId: String(offending),
            },
          );
        }
        return; // Filter already correct
      }

      // Inject tenant filter
      return {
        ...listOptions,
        where: {
          ...where,
          [tenantField]: tenantContext.tenantId,
        },
      };
    },

    /**
     * Before get: Add tenant filter to single record fetches
     */
    beforeGet(
      className: string,
      filter: string | Record<string, unknown>,
      context: InterceptorContext,
    ): string | Record<string, unknown> | undefined {
      const tenancyIdentity = getTenancyIdentity(className, context);
      if (!effectiveConfig(tenancyIdentity)) {
        return;
      }

      const hierarchyReadScope = assertHierarchyReadScope(
        tenancyIdentity,
        'get',
      );

      if (!hierarchyReadScope && isSuperAdminBypassAllowed(tenancyIdentity)) {
        return;
      }

      // Check for system context (explicit bypass via withSystemContext)
      if (isSystemContext()) {
        return; // System context bypasses tenant checks
      }

      const config = effectiveConfig(tenancyIdentity);
      const tenantContext = getCurrentTenant();

      if (!tenantContext) {
        if (config?.mode === 'required' || requiresLocalTenantContext()) {
          opts.onMissingContext?.(className, 'get', context);
          throw new TenantContextError(
            `Tenant context required for getting ${className}. ` +
              `Use withTenant() or configure TenantContext middleware.`,
          );
        }
        return;
      }

      const tenantField = config?.field || 'tenantId';

      // If filter is a string, resolve it exactly the way core's `get()` would
      // (UUID -> id lookup, anything else -> slug/context natural key) and add
      // the tenant predicate to whichever shape it resolves to. Rewriting every
      // string to `{ id: filter }` broke get-by-slug under a tenant context:
      // null on SQLite, a uuid cast error on PostgreSQL (#2365).
      if (typeof filter === 'string') {
        return {
          ...resolveGetStringFilter(filter),
          [tenantField]: tenantContext.tenantId,
        };
      }

      // Add tenant filter to object when no key filters the tenant column
      // directly, under any spelling.
      const filterValues = directTenantFilterValues(filter, tenantField);
      if (!filterValues) {
        return {
          ...filter,
          [tenantField]: tenantContext.tenantId,
        };
      }

      // Validate existing filter. Like beforeList, accept scalar or
      // IN-style array filters (smrt-core auto-converts arrays to SQL IN).
      // See https://github.com/happyvertical/smrt/issues/1495
      // findIndex (not find) so a literal null/undefined filter value is
      // still flagged as a violation rather than mistaken for "not found"
      const offendingIndex = filterValues.findIndex(
        (value) => value !== tenantContext.tenantId,
      );
      if (offendingIndex !== -1) {
        const offending = filterValues[offendingIndex];
        opts.onIsolationViolation?.(
          className,
          tenantContext.tenantId,
          String(offending),
          context,
        );
        throw new TenantIsolationError(
          `Tenant isolation violation in ${className} get: ` +
            `context tenant is '${tenantContext.tenantId}' but query filters by '${String(offending)}'`,
          {
            tenantId: tenantContext.tenantId,
            attemptedTenantId: String(offending),
          },
        );
      }

      return;
    },

    /**
     * Before query: Handle raw SQL on tenant-scoped classes
     */
    beforeQuery(
      className: string,
      queryOptions: QueryOptions,
      context: InterceptorContext,
    ): QueryInterceptResult | undefined {
      const tenancyIdentity = getTenancyIdentity(className, context);
      if (!effectiveConfig(tenancyIdentity)) {
        return;
      }

      assertHierarchyReadScope(tenancyIdentity, 'query');

      if (requiresLocalTenantContext() && !getCurrentTenant()) {
        opts.onMissingContext?.(className, 'query', context);
        throw new TenantContextError(
          'Local raw queries require an active tenant operation.',
        );
      }

      // Check for explicit bypass flag
      if (queryOptions.allowRawOnTenantScoped) {
        opts.onRawQuery?.(className, queryOptions.sql, context);
        return; // Explicitly allowed
      }

      if (isSuperAdminBypassAllowed(tenancyIdentity)) {
        opts.onRawQuery?.(className, queryOptions.sql, context);
        return;
      }

      // Check for system context (explicit bypass via withSystemContext)
      if (isSystemContext()) {
        opts.onRawQuery?.(className, queryOptions.sql, context);
        return;
      }

      // Handle based on policy
      const message =
        `Raw SQL query attempted on tenant-scoped class ${className}. ` +
        `Use list()/get() for automatic tenant filtering, or call ` +
        `query() with { allowRawOnTenantScoped: true } if you're handling ` +
        `tenant filtering manually.`;

      opts.onRawQuery?.(className, queryOptions.sql, context);

      switch (opts.rawQueryPolicy) {
        case 'throw':
          throw new TenantIsolationError(message);

        case 'warn':
          logger.warn(`[smrt-tenancy] WARNING: ${message}`);
          return;
        default:
          return;
      }
    },

    /**
     * Before save: Validate tenant ID is set and matches context
     */
    bulkMutation: {
      // Directory dispatch observes individual writes and remains sequential.
      // Custom error callbacks may observe partial progress, so also fall back.
      compatible: (className: string) =>
        !(opts.dispatchBus && opts.directoryClasses?.includes(className)) &&
        !opts.onMissingContext &&
        !opts.onIsolationViolation,
    },

    beforeSave(instance: SmrtObject, context: InterceptorContext): void {
      // Use context.className which is always correct
      // (instance.constructor.name may not match for proxies or plain objects in tests)
      const className = context.className;

      // Stash isNew flag for afterSave dispatch detection
      if (opts.directoryClasses?.includes(className)) {
        const id = (instance as unknown as Record<string, unknown>).id;
        context.metadata = {
          ...context.metadata,
          _directoryIsNew: id === undefined || id === null,
        };
      }

      const tenancyIdentity = getTenancyIdentity(className, context);
      if (!effectiveConfig(tenancyIdentity)) {
        return;
      }

      assertHierarchyReadScope(tenancyIdentity, 'save');

      if (isSuperAdminBypassAllowed(tenancyIdentity)) {
        return;
      }

      // Check for system context (explicit bypass via withSystemContext)
      if (isSystemContext()) {
        return; // System context bypasses tenant checks
      }

      const config = effectiveConfig(tenancyIdentity);
      const tenantField = config?.field || 'tenantId';
      const instanceRecord = instance as unknown as Record<string, unknown>;
      const instanceTenantId = instanceRecord[tenantField];

      const tenantContext = getCurrentTenant();

      // Check if tenant context is required
      if (!tenantContext) {
        if (config?.mode === 'required' || requiresLocalTenantContext()) {
          opts.onMissingContext?.(className, 'save', context);
          throw new TenantContextError(
            `Tenant context required for saving ${className}. ` +
              `Use withTenant() or configure TenantContext middleware.`,
          );
        }
        return; // Mode is 'optional'
      }

      // Auto-populate tenant ID if not set
      if (!instanceTenantId && config?.autoPopulate !== false) {
        instanceRecord[tenantField] = tenantContext.tenantId;
        return;
      }

      // Validate tenant ID matches context
      if (
        (instanceTenantId || requiresLocalTenantContext()) &&
        instanceTenantId !== tenantContext.tenantId
      ) {
        const attemptedTenantId = String(instanceTenantId);
        opts.onIsolationViolation?.(
          className,
          tenantContext.tenantId,
          attemptedTenantId,
          context,
        );
        throw new TenantIsolationError(
          `Tenant isolation violation: cannot save ${className} with ` +
            `tenantId '${attemptedTenantId}' in context of tenant '${tenantContext.tenantId}'`,
          {
            tenantId: tenantContext.tenantId,
            attemptedTenantId,
          },
        );
      }
    },

    /**
     * Before delete: Validate instance belongs to current tenant
     */
    beforeDelete(instance: SmrtObject, context: InterceptorContext): void {
      // Use context.className which is always correct
      const className = context.className;

      const tenancyIdentity = getTenancyIdentity(className, context);
      if (!effectiveConfig(tenancyIdentity)) {
        return;
      }

      assertHierarchyReadScope(tenancyIdentity, 'delete');

      if (isSuperAdminBypassAllowed(tenancyIdentity)) {
        return;
      }

      // Check for system context (explicit bypass via withSystemContext)
      if (isSystemContext()) {
        return; // System context bypasses tenant checks
      }

      const config = effectiveConfig(tenancyIdentity);
      const tenantField = config?.field || 'tenantId';
      const instanceTenantId = (instance as unknown as Record<string, unknown>)[
        tenantField
      ];

      const tenantContext = getCurrentTenant();

      if (!tenantContext) {
        if (config?.mode === 'required' || requiresLocalTenantContext()) {
          opts.onMissingContext?.(className, 'delete', context);
          throw new TenantContextError(
            `Tenant context required for deleting ${className}. ` +
              `Use withTenant() or configure TenantContext middleware.`,
          );
        }
        return;
      }

      // Validate tenant ID matches
      if (
        (instanceTenantId || requiresLocalTenantContext()) &&
        instanceTenantId !== tenantContext.tenantId
      ) {
        const attemptedTenantId = String(instanceTenantId);
        opts.onIsolationViolation?.(
          className,
          tenantContext.tenantId,
          attemptedTenantId,
          context,
        );
        throw new TenantIsolationError(
          `Tenant isolation violation: cannot delete ${className} with ` +
            `tenantId '${attemptedTenantId}' in context of tenant '${tenantContext.tenantId}'`,
          {
            tenantId: tenantContext.tenantId,
            attemptedTenantId,
          },
        );
      }
    },

    /**
     * After save: Emit directory dispatch for configured classes
     */
    async afterSave(
      instance: SmrtObject,
      context: InterceptorContext,
    ): Promise<void> {
      if (
        !opts.dispatchBus ||
        !opts.directoryClasses?.includes(context.className)
      )
        return;

      const instanceId = (instance as unknown as Record<string, unknown>).id;
      const sourceId = typeof instanceId === 'string' ? instanceId : undefined;
      const rawIsNew = context.metadata?._directoryIsNew;
      const isNew =
        typeof rawIsNew === 'boolean' ? rawIsNew : instanceId == null;
      const event = isNew
        ? `directory.${context.className.toLowerCase()}.created`
        : `directory.${context.className.toLowerCase()}.updated`;

      await opts.dispatchBus.emit(
        event,
        serializeInstance(instance, context.className),
        {
          source: 'smrt-tenancy',
          sourceId,
        },
      );
    },

    /**
     * After delete: Emit directory dispatch for configured classes
     */
    async afterDelete(
      instance: SmrtObject,
      context: InterceptorContext,
    ): Promise<void> {
      if (
        !opts.dispatchBus ||
        !opts.directoryClasses?.includes(context.className)
      )
        return;

      const instanceId = (instance as unknown as Record<string, unknown>).id;
      await opts.dispatchBus.emit(
        `directory.${context.className.toLowerCase()}.deleted`,
        serializeInstance(instance, context.className),
        {
          source: 'smrt-tenancy',
          sourceId: typeof instanceId === 'string' ? instanceId : undefined,
        },
      );
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Registration Functions
// ─────────────────────────────────────────────────────────────────────────────

// The enabled flag lives in `enabled-state.ts` (a leaf module) so `entry-point.ts`
// can read it without importing this module — breaking the otherwise-circular
// interceptor ↔ entry-point dependency.
let registeredInterceptor: CollectionInterceptor | null = null;

/**
 * The request tenant context lent to core, so request paths (the generated
 * routes, sync items, tool calls) enter the caller's tenant and read the
 * active one without importing this package. Lent when this package is
 * loaded, whether or not tenancy is enabled: a route that carries a complete
 * principal (`api.principalContext`) into this context store does so for a
 * model with no tenancy too, and an active context must agree with the
 * request's principal either way. Extra fields of an active context being
 * refreshed (its database, metadata, bypass flag) are kept. The super-admin
 * bypass applies only while tenancy is enabled, by the interceptor's own
 * rule: to a class that opts in, never inside a bounded hierarchy read scope.
 */
const requestTenantContextHooks: RequestTenantContextHooks = {
  enter: (context) =>
    enterTenantContext({
      ...(context as unknown as Record<string, unknown>),
      tenantId: context.tenantId,
      ...(context.userId ? { userId: context.userId } : {}),
      permissions: new Set(context.permissions ?? []),
    }),
  current: () =>
    requiresLocalTenantContext() ? undefined : getCurrentTenant(),
  run: (context, fn) =>
    withTenant(
      {
        ...(context as unknown as Record<string, unknown>),
        tenantId: context.tenantId,
        ...(context.userId ? { userId: context.userId } : {}),
        permissions: new Set(context.permissions ?? []),
      } as Parameters<typeof withTenant>[0],
      fn,
    ),
  isSuperAdminBypass: (className) =>
    isTenancyEnabled() &&
    !getTenantHierarchyReadScope() &&
    isSuperAdminBypassAllowed(className),
};
setRequestTenantContextHooks(requestTenantContextHooks);

/**
 * Enable tenant enforcement globally
 *
 * Call this once at application startup to enable automatic tenant isolation.
 *
 * @param options - Configuration options
 *
 * @example
 * ```typescript
 * // In your app initialization
 * import { enableTenancy } from '@happyvertical/smrt-tenancy';
 *
 * enableTenancy({
 *   rawQueryPolicy: 'throw',
 *   onMissingContext: (className, operation) => {
 *     console.error(`Missing tenant context for ${operation} on ${className}`);
 *   }
 * });
 * ```
 */
export function enableTenancy(options: TenantInterceptorOptions = {}): void {
  if (isTenancyEnabled()) {
    logger.warn(
      '[smrt-tenancy] Tenancy is already enabled. Call disableTenancy() first to reconfigure.',
    );
    return;
  }

  registeredInterceptor = createTenantInterceptor(options);
  GlobalInterceptors.register(registeredInterceptor);

  // Wire the DispatchBus tenant-scope resolver (S5 #1398). Core cannot depend
  // on tenancy, so it reads the active tenant through this injected hook; the
  // bus stamps/filters dispatches by the active tenant only while tenancy is
  // enabled. Mirrors the GlobalInterceptors inversion above.
  setDispatchTenantResolver(() => getTenantId());

  // Wire the fail-closed tenant gate for generated in-process entry points
  // (#1554). Core's MCPGenerator invokes this runner around tenant-scoped MCP
  // execution; without it (tenancy disabled) that surface passes through
  // unchanged. Core's CLIGenerator used to invoke it too but was retired as
  // unused public API (#2664); the shipped local CLI transport
  // (packages/cli/src/cli-generator.ts) has never called it.
  setTenantEntryPointRunner(runTenantScopedEntryPoint);

  // Wire the tenant-scoped-class resolver so core-side fail-closed read guards
  // (generated REST read scope, #1782) recognize `@TenantScoped()`-decorated
  // classes, which record their config only in the tenancy registry.
  setTenantScopedClassResolver((className) => isTenantScopedClass(className));

  // Attribute AI usage from per-call clients to the ambient tenant when the
  // caller and the instance name none (#3077).
  setAiUsageTenantResolver(() => getTenantId());

  // The policy source core's request tenancy resolver reads (#5375): the
  // effective configuration of a class (failure-preserving), the system,
  // bypass and hierarchy probes, and the context runners.
  setTenantPolicySource({
    policyOf: tenantPolicyOf,
    systemContextActive: () => isSystemContext(),
    superAdminBypassActive: () => isSuperAdminBypass(),
    hierarchyReadCollections: () => getTenantHierarchyReadScope()?.collections,
    hierarchyReadScopeKey: () => {
      const scope = getTenantHierarchyReadScope();
      return scope
        ? JSON.stringify([
            [...scope.collections].sort(),
            [...scope.tenantIds].sort(),
            scope.includeGlobal === true,
          ])
        : undefined;
    },
    // A host-resolved request principal (#5195): a frozen projection that
    // replaces the active context, on this package's own storage.
    runForPrincipal: (context, fn) => runInPrincipalContext(context, fn),
    generation: () => tenantPolicyGeneration(),
    // Extra fields of a context core refreshes (its database, metadata) are
    // kept; tenant, user and permissions are core's.
    runInContext: (context, fn) =>
      context === 'system'
        ? withSystemContext(fn)
        : withTenant(
            {
              ...(context as unknown as Record<string, unknown>),
              tenantId: context.tenantId,
              ...(context.userId ? { userId: context.userId } : {}),
              permissions: new Set(context.permissions ?? []),
            } as Parameters<typeof withTenant>[0],
            fn,
          ),
  });

  // The request tenant context hooks are lent at load (below); while tenancy
  // is enabled they also answer the super-admin bypass.
  setRequestTenantContextHooks(requestTenantContextHooks);

  setTenancyEnabled(true);
}

/**
 * Disable global tenant enforcement.
 *
 * Unregisters the interceptor previously installed by `enableTenancy()` and
 * resets the internal enabled flag so `enableTenancy()` can be called again.
 * Idempotent — safe to call even when tenancy was never enabled.
 *
 * Common use-cases:
 * - Test teardown (via `resetTenancy()`).
 * - Temporarily disabling tenancy before reconfiguring with new options.
 *
 * @example
 * ```typescript
 * afterAll(() => {
 *   disableTenancy();
 * });
 * ```
 *
 * @see enableTenancy
 * @see isTenancyEnabled
 * @see resetTenancy
 */
export function disableTenancy(): void {
  if (hasLocalTenantBinding()) {
    throw new TenantContextError(
      'Tenant enforcement cannot be disabled for a bound local profile.',
    );
  }
  if (!isTenancyEnabled() || !registeredInterceptor) {
    return;
  }

  GlobalInterceptors.unregister(registeredInterceptor);
  // Clear the DispatchBus tenant resolver so the bus reverts to its no-op
  // (pre-tenancy) behavior when tenancy is disabled.
  setDispatchTenantResolver(undefined);
  // Clear the in-process tenant gate so that surface (MCP) passes through
  // (#1554).
  setTenantEntryPointRunner(undefined);
  // Clear the tenant-scoped-class resolver (#1782).
  setTenantScopedClassResolver(undefined);
  // Clear the AI usage ambient-tenant resolver (#3077).
  setAiUsageTenantResolver(undefined);
  // Clear the policy source. The request tenant context stays lent: it is
  // this package's context store, enabled or not, and the bypass hook
  // answers `false` once tenancy is disabled.
  setRequestTenantContextHooks(requestTenantContextHooks);
  setTenantPolicySource(undefined);
  registeredInterceptor = null;
  setTenancyEnabled(false);
}

/**
 * Return `true` if tenant enforcement is currently active.
 *
 * Reflects whether `enableTenancy()` has been called and the interceptor has not
 * yet been removed by `disableTenancy()`. Re-exported from `enabled-state.ts`
 * (the shared leaf module) so the public API surface is unchanged.
 *
 * @see enableTenancy
 * @see disableTenancy
 */
export { isTenancyEnabled };
