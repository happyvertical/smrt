/**
 * High-performance REST API generator for smrt objects using Node.js HTTP server
 *
 * Server/handler creation and manifest digest helpers stay synchronous; full
 * CRUD/action/sync/SSE request dispatch loads on demand (#5216).
 */

import http from 'node:http';
import type { SmrtCollection } from '../collection';
import { ConfigurationError } from '../errors';
import type { SmrtObject } from '../object';
import { ObjectRegistry } from '../registry';
import { isFrameworkBaseClass } from '../registry/framework-base-classes.js';
import { isInheritanceOnlyRegistration } from '../registry/inheritance-only-model.js';
import type {
  ApiCustomRouteConfig,
  RegisteredClass,
  RegisteredField,
  SmrtObjectConstructor,
} from '../registry/types';
import {
  assertPrincipalScopeUsable,
  livePrincipalRecord,
} from '../request-principal-scope';
import type {
  FieldDefinition,
  MethodDefinition,
  SmartObjectDefinition,
  SmartObjectManifest,
} from '../scanner/types';
import {
  DISPLAY_LABEL_FIELD,
  resolveDisplayLabelProjection,
} from '../ui-metadata';
import { computeWebManifestHash } from '../vite-plugin/web-collections';
import type { PlaybookPreflightProvider } from './preflight-route';
import type { RequestMeterSink } from './request-metering';
import {
  type APIRequestInfo,
  type APIRequestPrincipal,
  modelRoutePolicy,
  operationPermissionOf,
  type RequestPrincipal,
  type ResolvedRequestPrincipal,
} from './request-principal';
import type {
  APIGeneratorHost,
  APIGeneratorImpl,
  CollectionSegmentEntry,
} from './rest-impl.js';
import { type AuthorizeDecision, authorize } from './route-authz';
import {
  createRouteLimiter,
  type RouteLimiter,
  type RouteLimitsConfig,
} from './route-limits';

/** The permission this server asks for, for a host that maps its own names. */
export { operationPermissionOf };

export interface APIConfig {
  basePath?: string;
  enableCors?: boolean;
  /**
   * Explicit CORS origin allowlist (#1540). Required when `enableCors` is true —
   * the generator never emits `Access-Control-Allow-Origin: *`. A request's
   * `Origin` is echoed only when it appears here.
   */
  allowedOrigins?: string[];
  /**
   * Opt into credentialed CORS (#1861). When true, CORS responses to an
   * allow-listed origin also carry `Access-Control-Allow-Credentials: true`, so
   * a cross-origin browser client may send cookies (the only auth an
   * `EventSource` can carry — it cannot set an `Authorization` header). Requires
   * `enableCors` + a non-empty `allowedOrigins`: credentials are NEVER paired
   * with a wildcard origin, and the origin is still echoed only when it is
   * explicitly allow-listed. Fail-closed default (`false`): same-origin only,
   * even when CORS is otherwise enabled, so a plain `enableCors` never silently
   * starts flowing cookies cross-origin.
   */
  allowCredentials?: boolean;
  customRoutes?: Record<string, (req: Request) => Promise<Response>>;
  authMiddleware?: (
    objectName: string,
    action: string,
  ) => (req: Request) => Promise<Request | Response>;
  port?: number;
  hostname?: string;
  /**
   * Live `_events` route options. `maxSubscribers` caps active SSE streams per
   * process (#1860); over-cap connections receive a retryable 503. Set to 0
   * for no cap.
   */
  eventsRoute?: {
    maxSubscribers?: number;
  };
  /**
   * The build's web-collection SHAPE digest (#1764) — the same value the
   * generated `@happyvertical/smrt-virt-web` module exports. When supplied it is
   * folded into every read ETag via {@link computeTableVersionEtag}, so a
   * shape-only deploy (no table write) busts every read validator, closing
   * the documented v2 staleness gap. When omitted, APIGenerator computes the
   * same digest from the runtime registry on first read (#1862). The generated
   * SvelteKit routes bake the same constant in directly rather than going
   * through this runtime server.
   */
  manifestHash?: string;
  /**
   * Browser-plane playbook preflight provider (#2590), wired from
   * `@happyvertical/smrt-playbooks`. When omitted the `_preflight` route is not
   * served at all.
   *
   * The provider receives only the requested key, the caller's published
   * permission slugs, the database handle, and the boolean
   * `appAuthConfigured`. It never receives {@link APIConfig.authMiddleware},
   * which preflight must never invoke.
   */
  playbookPreflight?: PlaybookPreflightProvider;
  /**
   * The tenant each request acts for.
   *
   * Every operation on a tenant-scoped model runs inside the tenant gate, the
   * same one the in-process MCP generator uses. The gate needs to know, per
   * request, which tenant the caller belongs to; the generator cannot derive
   * that from a `Request`, so the host says. It is called once for every
   * admitted request (and once per sync item), whatever the model, after
   * `authMiddleware` admitted it, with the request that middleware returned:
   * the runtime exposure gate and STI create targets read the same tenant.
   * Return `{}` for a caller with no tenant; do not throw.
   *
   * - `{ tenantId }` runs the operation inside that tenant.
   * - `{ allowCrossTenant: true }` runs it across tenants. Only for a
   *   principal that is explicitly cross-tenant (an operator).
   * - Neither: a read of an optional-mode model serves global rows only, and
   *   every write is refused with 403 (401 for an anonymous caller).
   *
   * Take the tenant from the principal your authentication verified, never
   * from request input. When omitted, the fixed {@link APIContext.tenantId} /
   * {@link APIContext.allowCrossTenant} are used, which suits a server that
   * serves one tenant. A host that already runs the handler inside a tenant
   * context (`withTenant(...)`) needs neither: an active context is kept, and
   * the exposure gate reads it too. Naming a different tenant than that
   * context is refused with 403.
   *
   * When {@link APIConfig.resolvePrincipal} is also configured, the principal
   * decides and `resolveTenant` is not called.
   *
   * @example
   * ```typescript
   * new APIGenerator({
   *   authMiddleware: () => async (req) => (await verify(req)) ? req : deny(),
   *   resolveTenant: async (req) => ({ tenantId: (await sessionOf(req)).tenantId }),
   * });
   * ```
   */
  resolveTenant?: (
    req: Request,
  ) =>
    | APIRequestTenant
    | null
    | undefined
    | Promise<APIRequestTenant | null | undefined>;
  /**
   * Who each request acts for, decided by the host (#5195).
   *
   * Called once per incoming request, before custom routes, with the request
   * as received. The answer is carried to every check the request reaches:
   * CRUD, custom actions, each `sync/apply` item, subtype re-checks, and the
   * `_changes`, `_events`, `_inference` and `_preflight` routes. Return `null`
   * for an anonymous caller. A throw is answered with a 500 that carries no
   * detail.
   *
   * When configured, the server enforces from the principal, and from nothing
   * in the request:
   *
   * - **Sign-in.** A route that is not `@smrt({ api: { public } })` needs
   *   `authenticated` (401 otherwise); `public: 'read'` opens reads only.
   *   `_changes` and `_events` are never public.
   * - **Operation permissions.** Create, update and delete need
   *   `<collection>.<action>`, a mutating custom action
   *   `<collection>.<method>` (or its `operationPermissions` alias), each
   *   `sync/apply` item `<collection>.<op>`, and a row that is a subtype of
   *   the route's model its own model's slug too. A missing permission is 403
   *   `PERMISSION_DENIED`. `api.public: true` models need none, as on the
   *   generated SvelteKit routes. `superAdminBypass` stands in only on a
   *   model whose `tenantScoped` opts in with `allowSuperAdminBypass`.
   * - **Tenant.** Every operation runs in the request tenancy resolved for
   *   `tenantId` (#5375), or across tenants for `allowCrossTenant`; with
   *   neither, a read of an optional-mode model serves global rows only and
   *   a write to a tenant-scoped model is refused (403, 401 anonymous). A
   *   write body naming a tenant other than `tenantId` (`tenantId`,
   *   `tenant_id`, or the model's ownership field) is 403 `TENANT_MISMATCH`;
   *   query filters on the tenant are removed unless `allowCrossTenant`. A
   *   tenant context the host already entered must name the same tenant
   *   (403 otherwise).
   * - **Field reads.** Read redaction, query field checks and `_preflight`
   *   use `permissions`; {@link APIContext.permissions} and
   *   {@link APIContext.user} are not read.
   *
   * `authMiddleware`, when also set, runs as an extra check after these and
   * may still refuse. Takes precedence over {@link APIConfig.resolveTenant},
   * which is then not called. Without `resolvePrincipal` the tenant comes from
   * `resolveTenant` or the fixed {@link APIContext.tenantId} /
   * {@link APIContext.allowCrossTenant}, {@link APIContext.permissions}
   * apply to every request, and `authMiddleware` alone decides
   * authentication and authorization.
   *
   * Take the principal from what your trusted authentication verified, never
   * from request input the caller controls.
   *
   * @example
   * ```typescript
   * new APIGenerator({
   *   resolvePrincipal: async (req) => {
   *     const session = await verify(req);
   *     return session
   *       ? {
   *           tenantId: session.tenantId,
   *           allowCrossTenant: false,
   *           authenticated: true,
   *           userId: session.userId,
   *           permissions: session.permissions,
   *         }
   *       : null;
   *   },
   * });
   * ```
   */
  resolvePrincipal?: (
    req: Request,
  ) =>
    | APIRequestPrincipal
    | null
    | undefined
    | Promise<APIRequestPrincipal | null | undefined>;
  /**
   * Called with the request's principal once right after it is resolved, and
   * once per `sync/apply` item after that item was authorized, with the
   * route, model and action. Returning a `Response` answers the request with
   * it. For a sync item it rejects that item only, before any of it is
   * applied (`auth_required` for a 401, the retryable `rate_limited` for a
   * 429, otherwise `forbidden`), and the batch goes on. A throw is a 500 with no detail (a sync item:
   * `write_failed`). Without `resolvePrincipal` it receives the fixed
   * {@link APIContext} principal.
   */
  onRequest?: (
    principal: RequestPrincipal,
    info: APIRequestInfo,
  ) => undefined | Response | Promise<undefined | Response>;
  /**
   * Route-level rate limits (#5198): a caller over its limit gets a 429 with
   * `Retry-After` before `onRequest`, authorization or any database access.
   * Counted per tenant and caller, and per tenant when `tenant` is set; the
   * tenant, user and `callerKind` are the resolved principal's, the client
   * IP only stands in for a caller with no user id. Without it the
   * process-wide limits (`configureRouteLimits`) apply, the ones the
   * generated SvelteKit routes read; with neither nothing is limited.
   * The tenant is the one the request is served in (`resolvePrincipal`, else
   * `resolveTenant`, else the fixed context); `tenant` limits need one of
   * them and are refused at construction without. `resolveTenant` is host code
   * and runs once more for the limiter, before `authMiddleware`; prefer
   * `resolvePrincipal`. A tenant-wide bucket can be
   * drained by anonymous traffic addressed to that tenant, so the per-client
   * limits are the primary defence and `tenant` a backstop.
   */
  routeLimits?: RouteLimitsConfig;
  /**
   * Request metering (#5199): called once per request with the decided
   * principal's tenant and caller kind, after the route limits decide and
   * before `onRequest`, authorization or any database access. It never blocks
   * the request, and a throw is swallowed. Without it the process-wide sink
   * (`setRequestMeterSink`, which the generated SvelteKit routes read) applies.
   */
  requestMeter?: RequestMeterSink;
}

export type {
  APIRequestInfo,
  APIRequestPrincipal,
  APIRequestRoute,
  RequestPrincipal,
} from './request-principal';

/** The tenant one request acts for; see {@link APIConfig.resolveTenant}. */
export interface APIRequestTenant {
  /** Tenant the caller belongs to. */
  tenantId?: string | null;
  /** The caller is explicitly cross-tenant (an operator). */
  allowCrossTenant?: boolean;
  /**
   * Whether the caller is signed in. Decides between 403 and 401 when the
   * gate refuses. Defaults to whether an `authMiddleware` admitted the
   * request.
   */
  authenticated?: boolean;
}

export interface APIContext {
  tenantId?: string;
  /**
   * The server's fixed principal is explicitly cross-tenant. Used with
   * `tenantId` when neither {@link APIConfig.resolvePrincipal} nor
   * {@link APIConfig.resolveTenant} is configured.
   */
  allowCrossTenant?: boolean;
  db?: unknown;
  ai?: unknown;
  user?: {
    id: string;
    username?: string;
    roles?: string[];
  };
  /**
   * Resolved permission slugs held by the caller. Ignored when
   * {@link APIConfig.resolvePrincipal} is configured.
   */
  permissions?: Iterable<string>;
}

function registeredFieldsToManifest(
  fields: Map<string, RegisteredField>,
): Record<string, FieldDefinition> {
  const result: Record<string, FieldDefinition> = {};
  for (const [name, field] of fields) {
    if (!field || typeof field.type !== 'string') continue;
    const defaultValue =
      field.default !== undefined ? field.default : field._meta?.default;
    result[name] = {
      type: field.type as FieldDefinition['type'],
      ...(field.required !== undefined ? { required: field.required } : {}),
      ...(defaultValue !== undefined ? { default: defaultValue } : {}),
      ...(field.related !== undefined ? { related: field.related } : {}),
      ...(field.transient !== undefined ? { transient: field.transient } : {}),
      ...(field.sensitive !== undefined ? { sensitive: field.sensitive } : {}),
      ...(field.readonly !== undefined ? { readonly: field.readonly } : {}),
      ...(field.readPermission !== undefined
        ? { readPermission: field.readPermission }
        : {}),
      ...(field._meta !== undefined ? { _meta: field._meta } : {}),
      ...((field.sensitive ?? field._meta?.sensitive) === true
        ? { sensitive: true }
        : {}),
      ...((field.transient ?? field._meta?.transient) === true
        ? { transient: true }
        : {}),
    };
  }
  return result;
}

function registeredMethodsToManifest(
  methods: Map<string, MethodDefinition> | undefined,
): Record<string, MethodDefinition> {
  return Object.fromEntries(methods ?? []);
}

function pluralizeRuntimeCollectionName(className: string): string {
  const lower = className.toLowerCase();
  if (lower.endsWith('y')) return `${lower.slice(0, -1)}ies`;
  if (lower.endsWith('s') || lower.endsWith('x') || lower.endsWith('z')) {
    return `${lower}es`;
  }
  if (lower.endsWith('ch') || lower.endsWith('sh')) return `${lower}es`;
  return `${lower}s`;
}

function runtimeObjectDefinition(
  key: string,
  info: RegisteredClass,
): SmartObjectDefinition {
  const className = info.name || key;
  const config = ObjectRegistry.getConfig(key);
  const inheritanceOnly = isInheritanceOnlyRegistration(info);
  const displayLabelProjection = resolveDisplayLabelProjection(
    config.display?.label,
  );
  return {
    ...(config.writeThrough
      ? { writeThroughFields: ObjectRegistry.getWriteThroughFields(key) }
      : {}),
    ...(displayLabelProjection
      ? { displayLabelProjection, displayLabelField: DISPLAY_LABEL_FIELD }
      : {}),
    className,
    name: className.toLowerCase(),
    collection: info.collection || pluralizeRuntimeCollectionName(className),
    filePath: info.sourceFilePath || '',
    fields: registeredFieldsToManifest(info.inheritedFields || info.fields),
    methods: registeredMethodsToManifest(info.inheritedMethods || info.methods),
    // Replacement selection needs physical identity even when the provider's
    // decorator leaves its table name implicit.
    decoratorConfig: inheritanceOnly
      ? config
      : {
          ...info.config,
          ...(info.schema?.tableName
            ? { tableName: info.schema.tableName }
            : {}),
        },
    ...(info.qualifiedName ? { qualifiedName: info.qualifiedName } : {}),
    ...(info.packageName ? { packageName: info.packageName } : {}),
    ...(info.visibility ? { visibility: info.visibility } : {}),
    ...(info.extends ? { extends: info.extends } : {}),
    ...(info.extendsTypeArg ? { extendsTypeArg: info.extendsTypeArg } : {}),
    ...(info.tools ? { tools: info.tools } : {}),
  };
}

/**
 * Compute the runtime REST web-manifest hash from the registered object graph
 * (#1862). This mirrors the Vite/SvelteKit source (`computeWebManifestHash`)
 * but builds the manifest from `ObjectRegistry` for APIGenerator deployments.
 */
export function getRuntimeManifest(
  classes: Iterable<[string, RegisteredClass]> = ObjectRegistry.getAllClasses(),
): SmartObjectManifest {
  const objects: SmartObjectManifest['objects'] = {};
  const seen = new Set<RegisteredClass>();
  for (const [key, info] of classes) {
    if (info.generatedFields?.error || seen.has(info)) continue;
    seen.add(info);
    const manifestKey = info.qualifiedName || key;
    objects[manifestKey] = runtimeObjectDefinition(key, info);
    for (const previous of info.replacedQualifiedNames ?? []) {
      const declaration = ObjectRegistry.getDeclaredClass(previous);
      if (declaration)
        objects[previous] = {
          ...runtimeObjectDefinition(previous, declaration),
          replacedBy: manifestKey,
        };
    }
  }
  return { version: 'runtime', timestamp: 0, objects };
}

export function computeRuntimeWebManifestHash(
  classes: Iterable<[string, RegisteredClass]> = ObjectRegistry.getAllClasses(),
): string {
  return computeWebManifestHash(getRuntimeManifest(classes));
}

const MODEL_SCOPE = Symbol('smrt.rest.modelScope');
type ScopedAPIConfig = APIConfig & { [MODEL_SCOPE]?: ReadonlySet<string> };

function ambiguousSegmentError(
  ambiguous: Map<string, CollectionSegmentEntry>,
): ConfigurationError {
  const segments = Object.fromEntries(
    [...ambiguous].map(([segment, entry]) => [
      segment,
      [...entry.models.keys()],
    ]),
  );
  const listed = Object.entries(segments)
    .map(([segment, models]) => `'${segment}' (${models.join(', ')})`)
    .join('; ');
  return new ConfigurationError(
    `REST collection segment resolves to more than one model: ${listed}. ` +
      'Give each model a distinct `collection`, or serve one of them with `api: false`.',
    'REST_COLLECTION_SEGMENT_AMBIGUOUS',
    { segments },
  );
}

/** The registry key policy lookups use: the qualified name when there is one. */
function registryKeyOf(info: RegisteredClass): string {
  return info.qualifiedName || info.name;
}

/**
 * High-performance API generator
 */
export class APIGenerator {
  private config: APIConfig;
  private collections = new Map<string, SmrtCollection<SmrtObject>>();
  private context: APIContext;
  private runtimeManifestHash: string | undefined;
  private manifestGeneration = -1;
  private readonly modelScope: ReadonlySet<string> | undefined;
  private readonly routeLimiter: RouteLimiter | undefined;
  private segmentIndex:
    | { generation: number; entries: Map<string, CollectionSegmentEntry> }
    | undefined;
  private delegate?: APIGeneratorImpl;
  private delegatePromise?: Promise<APIGeneratorImpl>;

  constructor(config: APIConfig = {}, context: APIContext = {}) {
    this.config = {
      basePath: '/api/v1',
      // Security defaults (#1540): bind to loopback and keep CORS off unless an
      // explicit origin allowlist is supplied. No `Access-Control-Allow-Origin: *`.
      enableCors: false,
      port: 3000,
      hostname: '127.0.0.1',
      ...config,
    };
    this.context = context;
    // A tenant-wide limit needs a tenant to bucket by; refuse the
    // configuration rather than silently skip the limit (#5198).
    if (
      this.config.routeLimits?.tenant &&
      !this.config.resolvePrincipal &&
      !this.config.resolveTenant &&
      !this.context.tenantId
    ) {
      throw new Error(
        'routeLimits.tenant needs a tenant to bucket by: configure resolvePrincipal, resolveTenant or a fixed context tenantId',
      );
    }
    this.routeLimiter = this.config.routeLimits
      ? createRouteLimiter(this.config.routeLimits)
      : undefined;
    // A server that resolves principals needs a usable principal scope.
    if (this.config.resolvePrincipal) assertPrincipalScopeUsable();
    this.modelScope = (config as ScopedAPIConfig)[MODEL_SCOPE];
    // A server given its models (`createRestServer(objects)`) must be able to
    // serve each of them: two of them on one collection segment is a
    // configuration error now. Without a list, auto-discovery spans the whole
    // registry, which may hold models the host never serves (a run-time
    // subclass reached through `registerCollection`, a dependency's model), so
    // an ambiguous segment is refused when a request names it.
    if (this.modelScope) {
      const ambiguous = new Map(
        [...this.collectionSegmentIndex()].filter(
          ([, entry]) => entry.models.size > 1,
        ),
      );
      if (ambiguous.size > 0) throw ambiguousSegmentError(ambiguous);
    }
  }

  /**
   * Register a pre-configured collection instance for API exposure
   *
   * @param name - URL path segment for the collection (e.g., 'products' for /api/products)
   * @param collection - Pre-initialized SmrtCollection instance
   */
  registerCollection(
    name: string,
    collection: SmrtCollection<SmrtObject>,
  ): void {
    this.collections.set(name, collection);
    this.runtimeManifestHash = undefined;
  }

  private async ensureDelegate(): Promise<APIGeneratorImpl> {
    if (this.delegate) return this.delegate;
    if (!this.delegatePromise) {
      this.delegatePromise = import('./rest-impl.js').then(
        ({ APIGeneratorImpl: Impl }) => {
          this.delegate = new Impl(this as unknown as APIGeneratorHost);
          return this.delegate;
        },
      );
    }
    return this.delegatePromise;
  }

  /**
   * Create Node.js HTTP server with all routes
   */
  createServer(): { server: http.Server; url: string } {
    const server = http.createServer(async (req, res) => {
      const delegate = await this.ensureDelegate();
      await delegate.handleNodeRequest(req, res);
    });

    server.listen(this.config.port, this.config.hostname);

    return {
      server,
      url: `http://${this.config.hostname}:${this.config.port}`,
    };
  }

  /**
   * Generate fetch handler function (for serverless environments)
   */
  generateHandler(): (req: Request) => Promise<Response> {
    return async (req) => {
      const delegate = await this.ensureDelegate();
      return delegate.handleFetchRequest(req);
    };
  }

  private decide(
    principal: ResolvedRequestPrincipal,
    model: string,
    op: string,
    options: {
      mutating?: boolean;
      permissionAction?: string;
      body?: unknown;
      signInOnly?: boolean;
    } = {},
  ): AuthorizeDecision | undefined {
    if (!principal.enforced) return undefined;
    const { signInOnly, ...input } = options;
    if (
      !signInOnly &&
      livePrincipalRecord()?.snapshot !== principal.principal
    ) {
      return {
        allow: false,
        status: 403,
        code: 'PERMISSION_DENIED',
        message: 'Permission denied.',
      };
    }
    return authorize({
      principal: {
        tenantId: principal.tenantId,
        allowCrossTenant: principal.allowCrossTenant,
        authenticated: principal.authenticated,
        ...(principal.userId ? { userId: principal.userId } : {}),
        ...(principal.permissions
          ? { permissions: principal.permissions }
          : {}),
        superAdminBypass: principal.superAdminBypass,
      },
      op,
      ...modelRoutePolicy(model),
      ...input,
      ...(signInOnly ? { signInOnly } : {}),
    });
  }

  /**
   * Index every candidate model per collection segment. Two models on one
   * segment are ambiguous: a lookup throws {@link ConfigurationError} instead
   * of picking one by registration order, and `createRestServer(objects)`
   * refuses to start.
   */
  private collectionSegmentIndex(): Map<string, CollectionSegmentEntry> {
    const generation = ObjectRegistry.getGeneration();
    if (this.segmentIndex?.generation === generation) {
      return this.segmentIndex.entries;
    }
    const entries = new Map<string, CollectionSegmentEntry>();
    const entryFor = (segment: string): CollectionSegmentEntry => {
      let entry = entries.get(segment);
      if (!entry) {
        entry = { models: new Map() };
        entries.set(segment, entry);
      }
      return entry;
    };
    for (const [key, info] of ObjectRegistry.getAllClasses()) {
      // The framework's own abstract base classes are scaffolding, not
      // resources — never resolve a request to one of them, regardless of
      // config (#2642).
      if (isFrameworkBaseClass(info.name || key, info.packageName)) continue;
      // The segment IS the canonical manifest `collection` value; match it
      // verbatim (#1794). Classes registered without a `collection`
      // (inline/test stubs) derive the plural segment from the simple name
      // (#951).
      const segment =
        info.collection || this.pluralize((info.name || key).toLowerCase());
      if (info.generatedFields?.error) {
        entryFor(segment).error ??= info.generatedFields.error;
        continue;
      }
      const model = this.segmentModel(info, key, segment);
      if (!model) continue;
      const modelKey = registryKeyOf(model);
      if (this.modelScope && !this.modelScope.has(modelKey)) continue;
      if (ObjectRegistry.getConfig(modelKey).api === false) continue;
      entryFor(segment).models.set(modelKey, model);
    }
    this.segmentIndex = { generation, entries };
    return entries;
  }

  /**
   * The model a class registered under `segment` serves. Collections and
   * their row models share a URL, and STI subtypes that keep their base's
   * collection resolve to the ancestor that owns it, so every gate, policy
   * check and execution uses the effective row identity, independent of
   * registration order.
   */
  private segmentModel(
    info: RegisteredClass,
    key: string,
    segment: string,
  ): RegisteredClass | null {
    const model = ObjectRegistry.getExposureModel(info.qualifiedName || key);
    if (!model) return null;
    if (!info.collection) return model;
    const modelKey = registryKeyOf(model);
    if (ObjectRegistry.getSTIBase(modelKey)) {
      const owner = ObjectRegistry.getInheritanceChain(modelKey)
        .map((ancestor) => ObjectRegistry.getClass(ancestor))
        .find((ancestor) => ancestor?.collection === segment);
      if (owner) return owner;
    }
    return model;
  }

  /**
   * Simple pluralization (basic implementation)
   */
  private pluralize(word: string): string {
    if (word.endsWith('y')) {
      return `${word.slice(0, -1)}ies`;
    }
    if (word.endsWith('s') || word.endsWith('sh') || word.endsWith('ch')) {
      return `${word}es`;
    }
    return `${word}s`;
  }
}

// REST Server Utilities

export interface RestServerConfig extends APIConfig {
  healthCheck?: {
    enabled?: boolean;
    path?: string;
    customChecks?: (() => Promise<boolean>)[];
  };
}

/**
 * Create a Node HTTP REST server for `objects`.
 *
 * The server serves the models in `objects` and no other registered model:
 * auto-discovery resolves a collection segment only to one of them (an STI
 * base also serves the subtypes that share its collection). A class that is
 * not registered with `@smrt()` is not served, and is reported with a
 * warning.
 *
 * @param objects - The `@smrt()` classes to serve
 * @param context - Fixed request context (database, tenant, permissions)
 * @param config - Server and route configuration
 * @throws {ConfigurationError} when two of `objects` resolve to one segment
 */
export function createRestServer(
  objects: (typeof SmrtObject)[],
  context: APIContext = {},
  config: RestServerConfig = {},
): { server: http.Server; url: string } {
  const scope = new Set<string>();
  for (const obj of objects) {
    // The class a provider exported may have been replaced by an app's
    // same-name class; the replacement serves its rows.
    const registered = ObjectRegistry.getEffectiveClassByConstructor(
      obj as unknown as SmrtObjectConstructor,
    );
    if (!registered) {
      console.warn(`Object ${obj.name} not registered with @smrt decorator`);
      continue;
    }
    // The model that serves the class's rows (a replacement, if any).
    scope.add(
      registryKeyOf(
        ObjectRegistry.getExposureModel(registryKeyOf(registered)) ??
          registered,
      ),
    );
  }

  const generator = new APIGenerator(
    { ...config, [MODEL_SCOPE]: scope } as ScopedAPIConfig,
    context,
  );
  const { server, url } = generator.createServer();

  console.log(`🚀 smrt REST API server running at ${url}`);

  return { server, url };
}

/**
 * Start server with graceful shutdown
 */
export function startRestServer(
  objects: (typeof SmrtObject)[],
  context: APIContext = {},
  config: RestServerConfig = {},
): Promise<() => Promise<void>> {
  return new Promise((resolve) => {
    const { server, url } = createRestServer(objects, context, config);

    // Graceful shutdown function
    const shutdown = (): Promise<void> => {
      return new Promise((shutdownResolve) => {
        console.log('🛑 Shutting down server gracefully...');
        // Node's http.Server#close stops accepting new connections and invokes
        // the callback once in-flight ones drain. (The prior `.stop()` was a
        // Bun-era API absent on http.Server — it would have thrown.)
        server.close(() => {
          console.log('✅ Server shut down complete');
          shutdownResolve();
        });
      });
    };

    // Handle shutdown signals
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);

    resolve(shutdown);
  });
}
