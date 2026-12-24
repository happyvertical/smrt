import { getRegistryGeneration } from '../registry/generation.js';
/**
 * High-performance REST API generator for smrt objects using Node.js HTTP server
 *
 * Designed for minimal bundle size and maximum performance
 */

import type http from 'node:http';
import { getTableVersion } from '../change-feed';
import type { ChangeFeedReadAccess } from '../change-feed-authz';
import type { SmrtCollection } from '../collection';
import {
  assertCreateTargetSurface,
  CreateTargetError,
  type FamilyRowOperation,
  familyCreateTargets,
  familyMembersInScope,
  isFamilyRowServed,
  servedFamilyTypes,
  syncCreateSelectsOwnType,
} from '../create-target';
import { resolveDispatchTenantId } from '../dispatch';
import { ConfigurationError } from '../errors';
import { resolveGetStringFilter } from '../interceptors';
import type { PublicJsonOptions, SmrtObject } from '../object';
import { publicSerializerOf, toPublicJSONProjection } from '../public-json';
import { assertQueryAccess, parseRestListWhere } from '../query-access';
import {
  buildDefaultListOrderBy,
  resolveListLimit,
  resolveListOffset,
} from '../query-bounds';
import { ObjectRegistry } from '../registry';
import { isFrameworkBaseClass } from '../registry/framework-base-classes.js';
import type {
  ApiCustomRouteConfig,
  RegisteredClass,
  RegisteredField,
  SmrtObjectConstructor,
} from '../registry/types';
import { resolveRequestActor } from '../request-actor';
import {
  createForRequest,
  type MayReplaceRow,
  mayUpdateMatchedRow,
  writeForRequest,
} from '../request-create';
import {
  applyUpdateInput,
  assertCreateInput,
  assertUpdateInput,
  modelOfInstance,
  prepareWriteInput,
  writeReceipt,
} from '../request-input';
import {
  assertPrincipalScopeUsable,
  currentPrincipalFrame,
  livePrincipalRecord,
  narrowToEnclosingFrame,
  PrincipalRecord,
  requestEnded,
  runInPrincipalRecord,
} from '../request-principal-scope';
import {
  cachePolicy,
  customActionScope,
  etagDiscriminator,
  type RequestTenancy,
  RequestTenancyError,
  readScope,
  resolveRequestTenancy,
  scopeActionOptions,
  scopedOptionProperties,
  throwIfRefused,
  withActorContext,
  withRestOperationTenancy,
  writeGate,
} from '../request-tenancy';
import {
  hasRuntimeExposureGate,
  isRuntimeModelEnabled,
} from '../runtime-exposure.js';
import type {
  FieldDefinition,
  MethodDefinition,
  SmartObjectDefinition,
  SmartObjectManifest,
} from '../scanner/types';
import {
  processSyncApplyBatch,
  SYNC_APPLY_ROUTE_SEGMENTS,
  type SyncApplyOp,
  SyncApplyRejection,
  type SyncApplyTarget,
} from '../sync/apply';
import {
  admitSyncRow,
  maySyncReadRow,
  type SyncRowAccess,
} from '../sync/row-access';
import {
  DISPLAY_LABEL_FIELD,
  getDisplayLabelProjectionOrigin,
  resolveDisplayLabelProjection,
} from '../ui-metadata';
import { computeWebManifestHash } from '../vite-plugin/web-collections';
import { applyWhereScope } from '../where-keys';
import { handleChangesRoute } from './changes-route';
import {
  canonicalReadRepresentation,
  computeTableVersionEtag,
  conditionalJsonResponse,
  ifNoneMatchHasConcreteMatch,
  ifNoneMatchSatisfied,
  versionConditionalResponse,
  warnIfSharedCacheNeutralized,
  warnIfTenantScopedPublicRead,
} from './conditional-get';
import {
  applyCorsHeaders,
  type CorsConfig,
  corsPreflightResponse,
} from './cors';
import {
  buildCustomActionInvocationArgs,
  customActionParameterInputName,
  declaresRuntimeRestRouteShape,
  readMethodDecoratorConfig,
  resolveCustomActionMetadata,
  resolveEffectiveActionMetadata,
} from './custom-action';
import { normalizeCustomActionFailure } from './custom-action-failure';
import { handleEventsRoute } from './events-route';
import { handleInferenceStatusRoute } from './inference-status-route';
import {
  handlePlaybookPreflightRoute,
  isApiActionEnabledForObject,
  isRestRoutePublic,
  PLAYBOOK_PREFLIGHT_ROUTE_SEGMENT,
  type PlaybookPreflightProvider,
} from './preflight-route';
import { changeFeedReadAccess, mayReadLinkedLabel } from './read-access';
import {
  getRequestMeterSink,
  meterRequest,
  type RequestMeterSink,
  refusalOfStatus,
} from './request-metering';
import {
  type APIRequestInfo,
  type APIRequestPrincipal,
  customActionPermission,
  fixedRequestPrincipal,
  modelRoutePolicy,
  normalizeRequestPrincipal,
  permissionDenied,
  type RequestPrincipal,
  RequestPrincipalRefusal,
  type ResolvedRequestPrincipal,
  readActionPermission,
  settledPrincipalOf,
} from './request-principal';
import {
  type APIConfig,
  type APIContext,
  computeRuntimeWebManifestHash,
} from './rest.js';
import {
  type AuthorizeDecision,
  authorize,
  stripTenantFilters,
} from './route-authz';
import { reportUnexpectedHttpError } from './route-error';
import {
  createRouteLimiter,
  enforceRouteLimits,
  getRouteLimiter,
  type RouteLimiter,
  type RouteLimitsConfig,
} from './route-limits';
import { normalizeTypedHttpError } from './typed-http-error';

export interface CollectionSegmentEntry {
  models: Map<string, RegisteredClass>;
  error?: unknown;
}

export interface APIGeneratorHost {
  readonly config: APIConfig;
  readonly collections: Map<string, SmrtCollection<SmrtObject>>;
  readonly context: APIContext;
  runtimeManifestHash: string | undefined;
  manifestGeneration: number;
  readonly modelScope: ReadonlySet<string> | undefined;
  readonly routeLimiter: RouteLimiter | undefined;
  collectionSegmentIndex(): Map<string, CollectionSegmentEntry>;
  pluralize(word: string): string;
}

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

/** A request's tenant after defaults; see {@link APIConfig.resolveTenant}. */
interface ResolvedRequestTenant {
  tenantId: string | null;
  allowCrossTenant: boolean;
  authenticated: boolean;
  /**
   * The tenant the request acts in: `tenantId`, else the tenant context the
   * host already entered. What the exposure gate and create targets read, so
   * they see the tenant persistence runs in.
   */
  effectiveTenantId: string | null;
}

/**
 * The enforced principal of a request from its snapshot: everything from the
 * snapshot, and its own tenant for the exposure gate and create targets (an
 * ambient context is never adopted).
 */
function principalFromSnapshot(
  principal: RequestPrincipal,
): ResolvedRequestPrincipal {
  return {
    enforced: true,
    principal,
    tenantId: principal.tenantId,
    userId: principal.userId,
    allowCrossTenant: principal.allowCrossTenant,
    authenticated: principal.authenticated,
    effectiveTenantId: principal.tenantId,
    permissions: principal.permissions,
    superAdminBypass: principal.superAdminBypass,
  };
}

function requestsDisplayLabelPresentation(req: Request): boolean {
  return (
    req.method === 'GET' &&
    new URL(req.url).searchParams.get('smrt[presentation]') === 'displayLabel'
  );
}

/**
 * The answer to an operation the tenant gate (or the tenancy interceptor)
 * refused for want of a tenant: 403 for a signed-in caller, 401 for an
 * anonymous one. Matched by error code, so it holds across copies of the
 * tenancy package. `undefined` for any other error.
 */
function tenantRefusal(
  error: unknown,
  authenticated = true,
): { code: string; message: string; ok: false; status: number } | undefined {
  if (
    !error ||
    typeof error !== 'object' ||
    (error as { code?: unknown }).code !== 'TENANT_CONTEXT_REQUIRED'
  ) {
    return undefined;
  }
  return {
    code: 'TENANT_CONTEXT_REQUIRED',
    message: 'Tenant context required.',
    ok: false,
    status: authenticated ? 403 : 401,
  };
}

export class APIGeneratorImpl {
  private readonly requestTenants = new WeakMap<
    Request,
    Promise<ResolvedRequestTenant>
  >();
  private readonly familyAdmission = new WeakMap<
    Request,
    Map<string, (key: string) => boolean>
  >();
  private readonly requestTenancies = new WeakMap<Request, RequestTenancy>();
  private readonly requestPrincipals = new WeakMap<
    Request,
    ResolvedRequestPrincipal
  >();

  constructor(private readonly host: APIGeneratorHost) {}

  private get config(): APIConfig {
    return this.host.config;
  }

  private get collections(): Map<string, SmrtCollection<SmrtObject>> {
    return this.host.collections;
  }

  private get context(): APIContext {
    return this.host.context;
  }

  private get runtimeManifestHash(): string | undefined {
    return this.host.runtimeManifestHash;
  }

  private set runtimeManifestHash(value: string | undefined) {
    this.host.runtimeManifestHash = value;
  }

  private get manifestGeneration(): number {
    return this.host.manifestGeneration;
  }

  private set manifestGeneration(value: number) {
    this.host.manifestGeneration = value;
  }

  private get modelScope(): ReadonlySet<string> | undefined {
    return this.host.modelScope;
  }

  private get routeLimiter(): RouteLimiter | undefined {
    return this.host.routeLimiter;
  }

  private collectionSegmentIndex(): Map<string, CollectionSegmentEntry> {
    return this.host.collectionSegmentIndex();
  }

  private pluralize(word: string): string {
    return this.host.pluralize(word);
  }

  async handleNodeRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    // Watch for the client going away from the start, not only once the
    // response exists: a route may await (the `_events` start waits behind
    // an open embedded transaction) and the socket can close meanwhile. The
    // request's signal reports it to the route.
    const clientClosed = new AbortController();
    const onEarlyClose = () => {
      if (!res.writableFinished) clientClosed.abort();
    };
    res.once('close', onEarlyClose);
    // The first request awaits this module's load, and the client may already
    // have gone by then: its 'close' will not fire again.
    if (res.destroyed || res.closed) onEarlyClose();
    try {
      const request = await this.nodeRequestToWebRequest(
        req,
        clientClosed.signal,
      );
      const response = await this.handleRequest(request);
      await this.webResponseToNodeResponse(response, res);
    } catch (_error) {
      res.statusCode = 500;
      res.end('Internal Server Error');
    } finally {
      res.off('close', onEarlyClose);
    }
  }

  async handleFetchRequest(req: Request): Promise<Response> {
    try {
      return await this.handleRequest(req);
    } catch (cause) {
      const failure = normalizeTypedHttpError(cause);
      if (failure)
        return this.createJsonResponse({ error: failure }, failure.status);
      return this.createJsonResponse(
        reportUnexpectedHttpError(cause, req),
        500,
      );
    }
  }

  private resolveContextDb(): unknown {
    return (
      this.context.db ?? this.collections.values().next().value?.db ?? undefined
    );
  }

  /**
   * Convert stream to string
   */
  private async streamToString(stream: http.IncomingMessage): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString('utf-8');
  }

  /**
   * Convert Node.js IncomingMessage to Web Request
   */
  private async nodeRequestToWebRequest(
    req: http.IncomingMessage,
    signal?: AbortSignal,
  ): Promise<Request> {
    const url = `http://${this.config.hostname}:${this.config.port}${req.url}`;
    const method = req.method || 'GET';
    const headers = new Headers();

    for (const [key, value] of Object.entries(req.headers)) {
      if (value) {
        headers.set(key, Array.isArray(value) ? value[0] : value);
      }
    }

    let body: string | undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      body = await this.streamToString(req);
    }

    return new Request(url, {
      method,
      headers,
      body,
      signal,
    });
  }

  /**
   * Convert Web Response to Node.js ServerResponse
   */
  private async webResponseToNodeResponse(
    webResponse: Response,
    res: http.ServerResponse,
  ): Promise<void> {
    res.statusCode = webResponse.status;

    // Set headers
    webResponse.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });

    // Send body
    if (webResponse.body) {
      const reader = webResponse.body.getReader();

      // Client disconnect handling — essential for the long-lived `_events` SSE
      // stream (#1763): a never-ending stream is only torn down when its reader
      // is cancelled, and nothing cancels it unless we detect the socket close.
      // On `res`/socket 'close' before the response finished, cancel the reader
      // so the source stream's `cancel()` fires (unsubscribe + clear heartbeat).
      let clientGone = false;
      const onClose = () => {
        if (res.writableFinished) return; // normal completion, not a disconnect
        clientGone = true;
        void reader.cancel().catch(() => {});
      };
      res.on('close', onClose);
      // The client may already be gone: its 'close' fired while the route was
      // still producing this response, so `onClose` will never run. Writing to
      // the destroyed socket would wait forever for 'drain', and the stream
      // would never be cancelled.
      if (res.destroyed || res.closed) onClose();

      try {
        while (!clientGone) {
          const { done, value } = await reader.read();
          if (done || clientGone) break;
          if (!res.write(value)) {
            // Respect back-pressure so a slow/absent consumer can't unbounded-
            // buffer in the Node socket. Resolve on 'drain' OR on 'close'/
            // 'error' — a disconnect while back-pressured never fires 'drain',
            // so waiting only for it would hang this frame forever (leaking it
            // and pinning the reader for the long-lived `_events` stream). Race
            // the three and remove the losers so one-shot listeners don't pile
            // up across many drains.
            await new Promise<void>((resolve) => {
              const settle = () => {
                res.off('drain', settle);
                res.off('close', settle);
                res.off('error', settle);
                resolve();
              };
              res.once('drain', settle);
              res.once('close', settle);
              res.once('error', settle);
            });
            if (clientGone) break;
          }
        }
      } catch {
        // Reader cancelled (client gone) or write failed — stop streaming.
      } finally {
        res.off('close', onClose);
      }
    }

    if (!res.writableEnded) {
      res.end();
    }
  }

  /**
   * Main request handler using native Bun APIs
   */
  private async handleRequest(req: Request): Promise<Response> {
    const url = new URL(req.url);

    // Handle CORS preflight
    if (req.method === 'OPTIONS' && this.config.enableCors) {
      return this.createCorsResponse(req);
    }

    // A handler invoked inside a request that acts for a host-resolved
    // principal (nested dispatch) inherits that request exactly: its own
    // `resolvePrincipal`, fixed context and enforcement are not consulted,
    // and its operations run in frames of the outer record, so they can
    // narrow what the outer request admitted, never widen it (#5195).
    const outer = currentPrincipalFrame();
    if (outer) {
      if (outer.record.state === 'ended') {
        const ended = requestEnded();
        return this.addCorsHeaders(
          this.createJsonResponse(
            {
              error: {
                code: ended.code,
                message: ended.publicMessage,
                ok: false,
                status: ended.status,
              },
            },
            ended.status,
          ),
          req,
        );
      }
      return this.handleResolvedRequest(
        req,
        url,
        principalFromSnapshot(outer.record.snapshot),
        // The outer request was counted; a nested dispatch is not a second one.
        true,
      );
    }

    // The principal is resolved once, here, and carried to every check the
    // request reaches; nothing below resolves it again (#5195).
    let principal: ResolvedRequestPrincipal;
    try {
      if (this.config.resolvePrincipal) assertPrincipalScopeUsable();
      principal = await this.resolveRequestPrincipal(req);
    } catch (error) {
      return this.addCorsHeaders(
        this.createJsonResponse(reportUnexpectedHttpError(error, req), 500),
        req,
      );
    }
    if (!principal.enforced)
      return this.handleResolvedRequest(req, url, principal);
    // A host-resolved principal: the rest of the request runs inside its
    // record, which ends with the response.
    const record = new PrincipalRecord(principal.principal);
    try {
      return await runInPrincipalRecord(record, () =>
        this.handleResolvedRequest(req, url, principal),
      );
    } finally {
      record.end();
    }
  }

  /**
   * The tenant a request's limits are bucketed by (#5198): the principal's, or
   * for a host with `resolveTenant` and no `resolvePrincipal`, its answer for
   * this request (host code, called before `authMiddleware` and called again
   * later for the admitted request), else the fixed or ambient tenant. A
   * resolver that throws buckets by what the principal alone says: the typed
   * error is still answered by the route.
   */
  private async limiterTenantOf(
    req: Request,
    principal: ResolvedRequestPrincipal,
  ): Promise<string | null> {
    if (principal.enforced || !this.config.resolveTenant) {
      return principal.effectiveTenantId;
    }
    try {
      const resolved = await this.config.resolveTenant(req);
      return typeof resolved?.tenantId === 'string' && resolved.tenantId
        ? resolved.tenantId
        : principal.effectiveTenantId;
    } catch {
      return principal.effectiveTenantId;
    }
  }

  /**
   * The rest of `handleRequest`, once the principal is resolved, then the
   * request meter (#5199): reported AFTER the authorization and limit
   * decision, with the response status. A served request counts under the
   * tenant it was served under (the decided principal's, or for a
   * `resolveTenant` host its answer); a refused one (401, 403, 429) under no
   * tenant, so a caller that merely names a tenant cannot inflate its count.
   * A nested dispatch is part of its outer request. Never throws.
   */
  private async handleResolvedRequest(
    req: Request,
    url: URL,
    principal: ResolvedRequestPrincipal,
    nested = false,
  ): Promise<Response> {
    const response = await this.routeResolvedRequest(
      req,
      url,
      principal,
      nested,
    );
    if (!nested) {
      const sink = this.config.requestMeter ?? getRequestMeterSink();
      if (sink) {
        try {
          const refused = refusalOfStatus(response.status);
          meterRequest(
            {
              tenantId: refused
                ? null
                : await this.limiterTenantOf(req, principal),
              callerKind: principal.principal.callerKind,
              authenticated: principal.authenticated,
              limited: refused === 'rate_limited',
              refused,
              transport: 'rest',
            },
            sink,
          );
        } catch {
          // Metering never fails a request.
        }
      }
    }
    return response;
  }

  private async routeResolvedRequest(
    req: Request,
    url: URL,
    principal: ResolvedRequestPrincipal,
    nested = false,
  ): Promise<Response> {
    try {
      this.requestPrincipals.set(req, principal);
      // The route limits come first: a caller over its limit is refused before
      // `onRequest`, authorization or the database see the request (#5198).
      // Bucketed by the tenant the request is served in (the principal's,
      // else `resolveTenant`'s, else the fixed context), looked up only when a
      // limiter exists and never cached, so the host's own resolution later
      // still sees the admitted request. The same call reports the request to
      // the meter (#5199) with the decided principal.
      const limiter = this.routeLimiter ?? getRouteLimiter();
      const limited =
        nested || !limiter
          ? undefined
          : enforceRouteLimits(
              {
                request: req,
                tenantId: await this.limiterTenantOf(req, principal),
                userId: principal.userId,
                callerKind: principal.principal.callerKind,
              },
              limiter,
            );
      if (limited) return this.addCorsHeaders(limited, req);
      const hooked = this.config.onRequest
        ? await this.config.onRequest(
            principal.principal,
            this.describeRequest(req, url),
          )
        : undefined;
      if (hooked instanceof Response) return this.addCorsHeaders(hooked, req);
    } catch (error) {
      return this.addCorsHeaders(
        this.createJsonResponse(reportUnexpectedHttpError(error, req), 500),
        req,
      );
    }

    // Handle custom routes first
    if (this.config.customRoutes) {
      for (const [path, handler] of Object.entries(this.config.customRoutes)) {
        if (url.pathname === `${this.config.basePath}${path}`) {
          const response = await handler(req);
          return this.addCorsHeaders(response, req);
        }
      }
    }

    // Change-feed route (#1758): auth-guarded, tenant-scoped cursor read
    // over the _smrt_changes log. Logic lives in ./changes-route.ts.
    if (url.pathname === `${this.config.basePath}/_changes`) {
      const response = await this.runInPrincipalTenant(req, principal, () =>
        handleChangesRoute(req, {
          authMiddleware: this.config.authMiddleware,
          ...this.feedAuthentication(principal),
          db: this.resolveContextDb(),
        }),
      );
      return this.addCorsHeaders(response, req);
    }

    // Live change-signal SSE route (#1763): auth-guarded, tenant-scoped
    // Server-Sent-Events stream of coarse signals (no row payloads). Logic
    // lives in ./events-route.ts. Wrapped in addCorsHeaders so a cross-origin
    // credentialed EventSource can subscribe when `allowCredentials` + an
    // allow-listed origin are configured (#1861); with the fail-closed default
    // (`allowCredentials: false`) this stays same-origin only, exactly as
    // before. The stream body passes through untouched — addCorsHeaders only
    // re-wraps headers. Fail-closed auth is unchanged: the CORS layer never
    // authorizes; it only lets an already-authorized cookie reach the guard.
    // The stream captures its tenant scope at open, inside the principal's
    // tenant.
    if (url.pathname === `${this.config.basePath}/_events`) {
      const response = await this.runInPrincipalTenant(req, principal, () =>
        handleEventsRoute(req, {
          authMiddleware: this.config.authMiddleware,
          ...this.feedAuthentication(principal),
          db: this.resolveContextDb(),
          manifestHash: this.resolveManifestHash(),
          maxSubscribers: this.config.eventsRoute?.maxSubscribers,
        }),
      );
      return this.addCorsHeaders(response, req);
    }

    // Inference availability (#4757): `{ available, mode, reason?, tier? }`
    // for the ambient principal; never a key. Auth-guarded when the app
    // configures `authMiddleware`. Logic lives in ./inference-status-route.ts.
    // Answered inside the principal's tenant.
    if (url.pathname === `${this.config.basePath}/_inference`) {
      const response = await this.runInPrincipalTenant(req, principal, () =>
        handleInferenceStatusRoute(req, {
          authMiddleware: this.config.authMiddleware,
        }),
      );
      return this.addCorsHeaders(response, req);
    }

    // Browser-plane playbook preflight (#2590): advisory, read-effect,
    // idempotent. `authMiddleware` is deliberately NOT passed here and is never
    // invoked by preflight — the route options carry only the boolean
    // `appAuthConfigured`, so the app-auth layer reports `unknown`.
    if (
      url.pathname ===
      `${this.config.basePath}/${PLAYBOOK_PREFLIGHT_ROUTE_SEGMENT}`
    ) {
      const response = await handlePlaybookPreflightRoute(req, {
        provider: this.config.playbookPreflight,
        ...(principal.permissions
          ? { permissions: principal.permissions }
          : {}),
        appAuthConfigured: Boolean(
          this.config.authMiddleware || principal.enforced,
        ),
        db: this.resolveContextDb(),
      });
      return this.addCorsHeaders(response, req);
    }

    // Handle object routes
    if (url.pathname.startsWith(this.config.basePath || '')) {
      const response = await this.handleObjectRoute(req, url);
      return this.addCorsHeaders(response, req);
    }

    // Not found
    return this.createErrorResponse(404, 'Not found');
  }

  /**
   * What the shared decision (`route-authz.ts`) is told about `model`: its
   * `api.public` posture, the `<collection>` of its permission slugs, the
   * super-admin opt-in and the columns that record its tenant. Read from the
   * live registry, as the generated routes read them from the manifest.
   */
  private routePolicyOf(model: string) {
    return modelRoutePolicy(model);
  }

  /** The principal as the shared decision reads it. */
  private apiPrincipalOf(
    principal: ResolvedRequestPrincipal,
  ): APIRequestPrincipal {
    return {
      tenantId: principal.tenantId,
      allowCrossTenant: principal.allowCrossTenant,
      authenticated: principal.authenticated,
      ...(principal.userId ? { userId: principal.userId } : {}),
      ...(principal.permissions ? { permissions: principal.permissions } : {}),
      superAdminBypass: principal.superAdminBypass,
    };
  }

  /**
   * Decide one operation on one model through the shared module: sign-in,
   * `api.public`, `<collection>.<action>` permission and the tenant of a write
   * body. The decision applies when the host resolves principals; without
   * `resolvePrincipal` the server's fixed principal carries no verified
   * permissions, so `authMiddleware` decides alone and this admits.
   *
   * @param op - `list`, `get`, `read`, `create`, `update`, `delete`, `sync`'s
   *   op or a custom action
   * @param options.mutating - Whether the operation writes (default: by name)
   * @param options.permissionAction - The slug's action when it is not the
   *   operation's own (`read` for a read, `op` for a write)
   * @param options.body - The write body to check for another tenant
   */
  private decide(
    principal: ResolvedRequestPrincipal,
    model: string,
    op: string,
    options: {
      mutating?: boolean;
      permissionAction?: string;
      body?: unknown;
      /** Skip the live-request check; for the sign-in answer alone. */
      signInOnly?: boolean;
    } = {},
  ): AuthorizeDecision | undefined {
    if (!principal.enforced) return undefined;
    const { signInOnly, ...input } = options;
    // A permission is decided for the live request it belongs to, never for
    // work that escaped it or outlived it.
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
      principal: this.apiPrincipalOf(principal),
      op,
      ...this.routePolicyOf(model),
      ...input,
      ...(signInOnly ? { signInOnly } : {}),
    });
  }

  /**
   * {@link decide}, as a thrown refusal for the REST error boundary: a 403
   * `PERMISSION_DENIED` or `TENANT_MISMATCH`, or a 401. A sign-in refusal is
   * already settled when a request is admitted, so it only arises for a
   * caller that is not signed in on a model that is not public.
   *
   * @throws {RequestPrincipalRefusal}
   */
  private assertOperation(
    principal: ResolvedRequestPrincipal,
    model: string,
    op: string,
    options: Parameters<APIGeneratorImpl['decide']>[3] = {},
  ): void {
    const decision = this.decide(principal, model, op, options);
    if (decision && !decision.allow) {
      throw decision.code === 'PERMISSION_DENIED'
        ? permissionDenied()
        : new RequestPrincipalRefusal(
            decision.status,
            decision.code,
            decision.message,
          );
    }
  }

  /**
   * Refuse a write body that names a tenant other than the principal's, and
   * a write the principal may not make: the decision for `op` on `model` with
   * the body. A body never chooses the tenant; naming another is refused
   * rather than dropped.
   *
   * @throws {RequestPrincipalRefusal}
   */
  private assertWriteBody(
    principal: ResolvedRequestPrincipal,
    model: string | undefined,
    op: 'create' | 'update',
    body: unknown,
  ): void {
    if (!model) return;
    this.assertOperation(principal, model, op, { mutating: true, body });
  }

  /**
   * Remove every filter on the model's tenant columns from a request `where`,
   * unless the principal is cross-tenant: the tenant a read acts in comes
   * from the principal alone (`stripTenantFilters`). Applies only when the
   * host resolves principals.
   */
  private withoutTenantFilters<T extends Record<string, unknown>>(
    principal: ResolvedRequestPrincipal,
    model: string | undefined,
    where: T | undefined,
  ): T | undefined {
    if (!principal.enforced || !model || !where) return where;
    return stripTenantFilters(
      principal,
      this.routePolicyOf(model).tenantColumns,
      where,
    );
  }

  /**
   * The principal one request acts for: what the host's `resolvePrincipal`
   * returns for the request as received, or the server's fixed context.
   * Called once per request, by `handleRequest`.
   */
  private async resolveRequestPrincipal(
    req: Request,
  ): Promise<ResolvedRequestPrincipal> {
    const ambient = resolveDispatchTenantId();
    const ambientTenant =
      typeof ambient === 'string' && ambient ? ambient : null;
    if (this.config.resolvePrincipal) {
      return principalFromSnapshot(
        normalizeRequestPrincipal(await this.config.resolvePrincipal(req)),
      );
    }
    const tenantId =
      typeof this.context.tenantId === 'string' && this.context.tenantId
        ? this.context.tenantId
        : null;
    const authenticated = Boolean(this.config.authMiddleware);
    const fixed = fixedRequestPrincipal({
      tenantId,
      userId: this.context.user?.id ?? null,
      authenticated,
      allowCrossTenant: this.context.allowCrossTenant === true,
      permissions: this.context.permissions,
    });
    return {
      enforced: false,
      principal: fixed,
      tenantId,
      userId: fixed.userId,
      allowCrossTenant: fixed.allowCrossTenant,
      authenticated,
      effectiveTenantId: tenantId ?? ambientTenant,
      // `undefined` keeps the read projection of a server with no fixed
      // permissions exactly as before.
      permissions: this.context.permissions ? fixed.permissions : undefined,
      superAdminBypass: false,
    };
  }

  /**
   * What `onRequest` is told about a request before it is routed: the route
   * it reached and, for an object route, its model and operation. Never
   * throws; a segment that does not resolve names no model.
   */
  private describeRequest(req: Request, url: URL): APIRequestInfo {
    const base = this.config.basePath || '';
    const path = url.pathname;
    if (
      this.config.customRoutes &&
      Object.keys(this.config.customRoutes).some(
        (route) => path === `${base}${route}`,
      )
    ) {
      return { route: 'custom' };
    }
    for (const route of [
      '_changes',
      '_events',
      '_inference',
      PLAYBOOK_PREFLIGHT_ROUTE_SEGMENT,
    ] as const) {
      if (path === `${base}/${route}`) {
        return {
          route:
            route === PLAYBOOK_PREFLIGHT_ROUTE_SEGMENT ? '_preflight' : route,
        };
      }
    }
    if (!path.startsWith(base)) return { route: 'unmatched' };
    const parts = path.replace(base, '').split('/').filter(Boolean);
    if (
      parts.length === SYNC_APPLY_ROUTE_SEGMENTS.length &&
      SYNC_APPLY_ROUTE_SEGMENTS.every((segment, i) => parts[i] === segment)
    ) {
      return { route: 'sync/apply' };
    }
    if (parts.length === 0) return { route: 'unmatched' };
    let model: string | undefined;
    try {
      const registered = this.collections.get(parts[0]);
      if (registered) {
        model = this.getCollectionObjectName(registered) || parts[0];
      } else {
        const info = this.findClassByCollectionSegment(parts[0]);
        model = info ? registryKeyOf(info) : undefined;
      }
    } catch {
      model = undefined;
    }
    if (!model) return { route: 'object' };
    const objectId = parts[1];
    const action =
      (objectId && this.matchCollectionActionName(model, objectId, req)) ||
      (objectId === 'count' && req.method === 'GET'
        ? 'count'
        : this.getCrudAction(req.method, objectId));
    return { route: 'object', model, ...(action ? { action } : {}) };
  }

  /**
   * The declared collection action a request's path segment and verb name,
   * if any. Exposure is decided later, at dispatch.
   */
  private matchCollectionActionName(
    objectName: string,
    segment: string,
    req: Request,
  ): string | undefined {
    const apiConfig = ObjectRegistry.getConfig(objectName)?.api;
    if (!apiConfig || typeof apiConfig !== 'object') return undefined;
    for (const [actionName, method] of this.declaredCollectionActions(
      objectName,
      apiConfig,
    )) {
      const effective = resolveEffectiveActionMetadata({
        actionName,
        ...(method ? { method } : {}),
        apiConfig,
      });
      if ((effective.path || actionName) !== segment) continue;
      if (
        (effective.httpMethod || 'POST').toUpperCase() ===
        req.method.toUpperCase()
      ) {
        return actionName;
      }
    }
    return undefined;
  }

  /**
   * How `_changes` and `_events` authenticate. With `resolvePrincipal` the
   * principal's `authenticated` decides (these routes are never public), and
   * `authMiddleware`, when set, runs on top. Without it, `authMiddleware` must
   * be configured and decides alone.
   */
  private feedAuthentication(principal: ResolvedRequestPrincipal): {
    principalAuthenticated?: boolean;
    readAccess?: ChangeFeedReadAccess;
  } {
    if (!principal.enforced) return {};
    // A feed spans every table, so it is never public: the route is decided by
    // sign-in alone, on a model that opens nothing, and the tables it serves
    // by the read permission of the models in them.
    const caller = this.apiPrincipalOf(principal);
    const decision = authorize({
      principal: caller,
      op: 'read',
      permissionCollection: '_feed',
      publicAccess: false,
      signInOnly: true,
    });
    return decision.allow
      ? {
          principalAuthenticated: true,
          readAccess: changeFeedReadAccess(caller),
        }
      : { principalAuthenticated: false };
  }

  /**
   * Whether the principal may not read rows of `model`: no
   * `<collection>.read` on a model whose reads are not public. Always false
   * when the host does not resolve principals.
   */
  private readRefused(
    principal: ResolvedRequestPrincipal,
    model: string,
  ): boolean {
    const decision = this.decide(principal, model, 'read');
    return decision !== undefined && !decision.allow;
  }

  /**
   * Whether this read may join the model's linked display label for the
   * caller (`mayReadLinkedLabel`), refusing a query that filters or sorts by a
   * linked field it may not read.
   */
  private async linkedLabelAllowed(
    req: Request,
    model: string,
    query?: { where?: unknown; orderBy?: unknown },
  ): Promise<boolean> {
    const principal = this.principalOf(req);
    return (
      !principal.enforced ||
      mayReadLinkedLabel(model, this.apiPrincipalOf(principal), query)
    );
  }

  /**
   * Run a route that reads tenant-scoped data across models (`_changes`,
   * `_events`, `_inference`) as the principal's actor: in its tenant, or in a
   * system context for an explicitly cross-tenant principal, resolved by the
   * same rule as object routes (#5375), so an active tenant context that
   * disagrees is refused with 403. Without `resolvePrincipal` the route runs
   * as before, in the ambient context.
   */
  private async runInPrincipalTenant(
    req: Request,
    principal: ResolvedRequestPrincipal,
    route: () => Promise<Response>,
  ): Promise<Response> {
    if (!principal.enforced) return route();
    try {
      const actor = resolveRequestActor({
        principal: settledPrincipalOf(principal),
        operation: 'read',
        enforced: true,
      });
      return await withActorContext(actor, route, { principal: true });
    } catch (error) {
      const failure = normalizeTypedHttpError(error);
      if (failure) {
        return this.createJsonResponse({ error: failure }, failure.status);
      }
      return this.createJsonResponse(
        reportUnexpectedHttpError(error, req),
        500,
      );
    }
  }

  /**
   * The principal a request acts for: the one `handleRequest` resolved for
   * it, or for the request it was derived from. A request without one is a
   * server defect and is refused, never served as another caller.
   */
  private principalOf(req: Request): ResolvedRequestPrincipal {
    const principal = this.requestPrincipals.get(req);
    if (!principal) {
      throw new Error('The request principal was not resolved.');
    }
    return principal;
  }

  /** Carry the principal of `from` to `to`, a request derived from it. */
  private carryPrincipal(from: Request, to: Request): void {
    const principal = this.requestPrincipals.get(from);
    if (principal && from !== to) this.requestPrincipals.set(to, principal);
  }

  /**
   * Handle CRUD routes for SMRT objects
   */
  private async handleObjectRoute(req: Request, url: URL): Promise<Response> {
    const pathParts = url.pathname
      .replace(this.config.basePath || '', '')
      .split('/')
      .filter(Boolean);

    if (pathParts.length === 0) {
      return this.createErrorResponse(400, 'Object type required');
    }

    // Reserved batch write contract route (#1759): POST {basePath}/sync/apply.
    if (
      pathParts.length === SYNC_APPLY_ROUTE_SEGMENTS.length &&
      SYNC_APPLY_ROUTE_SEGMENTS.every((segment, i) => pathParts[i] === segment)
    ) {
      if (req.method !== 'POST') {
        return this.createErrorResponse(405, 'Method not allowed');
      }
      return await this.handleSyncApply(req);
    }

    // A model is served at `/<collection>` and `/<collection>/<id|action>`. A
    // longer path names no route here (item-scope and multi-segment actions are
    // the generated SvelteKit routes'), and must not run as the shorter one: a
    // `POST /notes/<id>/touch` created a note.
    if (pathParts.length > 2) return this.createErrorResponse(404, 'Not found');

    const objectType = pathParts[0];
    const objectId = pathParts[1];

    // Check for explicitly registered collection first
    if (this.collections.has(objectType)) {
      const collection = this.collections.get(objectType);
      if (!collection) throw new Error(`Collection ${objectType} not found`);

      const objectName = this.getCollectionObjectName(collection) || objectType;

      const admitted = await this.admitObjectRequest(
        req,
        objectName,
        ObjectRegistry.getExposureModel(objectName),
      );
      if (admitted instanceof Response) return admitted;
      req = admitted;

      // Use registered collection directly
      return await this.executeCrudOperation(
        req,
        collection,
        objectId,
        url,
        objectName,
      );
    }

    // Fall back to auto-discovery via ObjectRegistry, matching the URL segment
    // against the canonical manifest `collection` value (#1794).
    const classInfo = this.findClassByCollectionSegment(objectType);

    if (!classInfo) {
      return this.createErrorResponse(
        404,
        `Object type '${objectType}' not found`,
      );
    }

    // Every policy lookup below uses the model's qualified registry key. Two
    // packages may declare models with the same simple name; a simple name
    // resolves to whichever registered first.
    const objectName = registryKeyOf(classInfo);
    const admitted = await this.admitObjectRequest(req, objectName, classInfo);
    if (admitted instanceof Response) return admitted;
    req = admitted;

    // Get or create collection
    const collection = await this.getCollection(classInfo);

    return await this.executeCrudOperation(
      req,
      collection,
      objectId,
      url,
      objectName,
    );
  }

  /**
   * Execute CRUD operation on a collection
   */
  private async executeCrudOperation(
    req: Request,
    collection: SmrtCollection<SmrtObject>,
    objectId: string | undefined,
    url: URL,
    objectName?: string,
  ): Promise<Response> {
    // Every operation runs inside the tenancy the request resolved for its
    // model (#5375): the actor's tenant or system context, with the decision
    // bound for the collection interceptor.
    let authenticated: boolean | undefined;
    try {
      if (!objectName) {
        return await this.routeCrudOperation(
          req,
          collection,
          objectId,
          url,
          objectName,
        );
      }
      const read = req.method === 'GET' || req.method === 'HEAD';
      await this.settleFamilyAdmission(req, objectName, read);
      const tenancy = await this.resolveTenancy(
        req,
        objectName,
        read ? (objectId && objectId !== 'count' ? 'get' : 'list') : req.method,
      );
      this.requestTenancies.set(req, tenancy);
      authenticated = tenancy.actor.authenticated;
      return await withRestOperationTenancy(
        tenancy,
        () =>
          this.routeCrudOperation(req, collection, objectId, url, objectName),
        { principal: this.principalOf(req).enforced },
      );
    } catch (error) {
      const refusal = tenantRefusal(error, authenticated);
      if (refusal) {
        return this.createJsonResponse({ error: refusal }, refusal.status);
      }
      const failure = normalizeTypedHttpError(error);
      if (failure) {
        return this.createJsonResponse({ error: failure }, failure.status);
      }
      return this.createJsonResponse(
        reportUnexpectedHttpError(error, req),
        500,
      );
    }
  }

  /**
   * Resolve the tenancy of an operation on `objectName` (#5375): the actor
   * from the tenant the host settled for the admitted request (asked once
   * per request object, see `requestTenant()`), the STI members this route
   * serves for the operation, and the policy of each.
   *
   * @param req - The request the auth middleware returned: never a copy, so
   *   the host's answer is the one it gave for that request
   * @param operation - The family operation of a read, or the HTTP method of
   *   a write (`POST`, `PUT`, `PATCH`, `DELETE`)
   */
  private async resolveTenancy(
    req: Request,
    objectName: string,
    operation: FamilyRowOperation | string,
  ): Promise<RequestTenancy> {
    const tenant = await this.requestTenant(req);
    const principal = this.principalOf(req);
    const write = operation !== 'list' && operation !== 'get';
    const actor = resolveRequestActor({
      principal: principal.enforced
        ? settledPrincipalOf(principal)
        : {
            tenantId: tenant.tenantId,
            allowCrossTenant: tenant.allowCrossTenant,
            authenticated: tenant.authenticated,
          },
      operation: write ? 'write' : 'read',
      ...(principal.enforced ? { enforced: true } : {}),
    });
    const admits = this.familyAdmission.get(req)?.get(objectName);
    const servedFor = (op: FamilyRowOperation) =>
      servedFamilyTypes(objectName, 'api', op, this.modelScope, admits);
    // Reads find rows among the members the route reads: an update or delete
    // finds its row there, and its own model then decides the write (405
    // when it does not enable it, else its authorization), as on the sync
    // path; a POST (a create, a sync create's replay lookup, a POST action)
    // reads the same set. The members a create may select are a separate
    // set, never read through the route.
    const served = servedFor(operation === 'list' ? 'list' : 'get');
    const tenancy = resolveRequestTenancy({
      model: objectName,
      ...(served ? { served: served.filter((key) => key !== objectName) } : {}),
      ...(operation === 'POST'
        ? {
            creatable: familyCreateTargets(objectName, 'api', this.modelScope),
          }
        : {}),
      actor,
    });
    // Inside a principal request (a nested dispatch included) the operation
    // admits no member the enclosing operation left out (#5195).
    return principal.enforced ? narrowToEnclosingFrame(tenancy) : tenancy;
  }

  /**
   * Admit a request to an object route: authentication (or the model's public
   * access), then the runtime exposure gate, evaluated for the tenant the
   * admitted request acts for. Returns the admitted request, or the answer
   * that refuses it.
   *
   * With `resolvePrincipal`, the principal's `authenticated` decides sign-in
   * against the model's `api.public`, and `authMiddleware`, when set, runs on
   * top. Without it, `authMiddleware` decides alone, and with neither only a
   * public route is served.
   */
  private async admitObjectRequest(
    req: Request,
    objectName: string,
    exposureModel: RegisteredClass | undefined,
  ): Promise<Request | Response> {
    const principal = this.principalOf(req);
    const signIn = this.signInRefusal(objectName, req.method, principal);
    if (signIn) return signIn;
    if (this.config.authMiddleware) {
      const authResult = await this.config.authMiddleware(
        objectName,
        req.method.toLowerCase(),
      )(req);
      if (authResult instanceof Response) return authResult;
      this.carryPrincipal(req, authResult);
      req = authResult;
    } else if (
      !principal.enforced &&
      !this.isRoutePublic(objectName, req.method)
    ) {
      // Fail-closed (#1540): no auth middleware wired and the object isn't
      // marked `@smrt({ api: { public } })` → refuse rather than serve open.
      return this.createErrorResponse(401, 'Authentication required');
    }
    let tenant: ResolvedRequestTenant;
    try {
      tenant = await this.requestTenant(req);
    } catch (error) {
      const failure = normalizeTypedHttpError(error);
      if (failure) {
        return this.createJsonResponse({ error: failure }, failure.status);
      }
      return this.createJsonResponse(
        reportUnexpectedHttpError(error, req),
        500,
      );
    }
    if (
      !isRuntimeModelEnabled(exposureModel, {
        surface: 'rest',
        tenantId: tenant.effectiveTenantId ?? undefined,
        request: req,
      })
    ) {
      return this.createErrorResponse(404, 'Not found');
    }
    return req;
  }

  /**
   * The 401 a host-resolved principal gets for a route it may not reach
   * unsigned: every route not opened by `@smrt({ api: { public } })`
   * (`'read'` opens reads only), decided as the generated SvelteKit routes'
   * `requireRouteAccess` decides it (both ask `authorize`, `route-authz.ts`). `undefined` when admitted, or when the
   * host does not resolve principals.
   */
  private signInRefusal(
    objectName: string,
    method: string,
    principal: ResolvedRequestPrincipal,
  ): Response | undefined {
    if (!principal.enforced || principal.authenticated) return undefined;
    // An unsigned caller is never refused a permission: the decision's only
    // answers are admit (public) or 401.
    if (!objectName) return this.signInRequired();
    const decision = this.decide(principal, objectName, 'sign-in', {
      mutating: method.toUpperCase() !== 'GET',
      signInOnly: true,
    });
    return decision && !decision.allow ? this.signInRequired() : undefined;
  }

  /**
   * The 401 of a host-resolved principal: the same typed body as its 403s
   * (`{ error: { code, message, ok, status } }`) and the code the generated
   * routes answer with, so a client reads one shape from either path.
   */
  private signInRequired(): Response {
    return this.createJsonResponse(
      {
        error: {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required',
          ok: false,
          status: 401,
        },
      },
      401,
    );
  }

  /**
   * Authorize an operation on a row whose type is not the route's model: an
   * STI subtype created, updated or deleted through its base. The subtype's
   * own action gate and authorization apply as well as the base's: with
   * `resolvePrincipal`, its sign-in and `<collection>.<action>` permission
   * (403 `PERMISSION_DENIED`), then `authMiddleware` with the subtype's name
   * when set; without it, the middleware's decision, or the subtype's public
   * access when no middleware is configured. Returns the refusal, or
   * `undefined`.
   *
   * @param req - The admitted request, with a readable body
   * @param rowModel - Registry key of the row's own model
   * @param action - The CRUD action performed
   * @param admitted - The request the auth middleware admitted
   */
  private async authorizeRowModel(
    req: Request,
    rowModel: string,
    action: 'create' | 'update' | 'delete',
    admitted: Request = req,
  ): Promise<Response | undefined> {
    if (!this.isApiActionEnabled(rowModel, action)) {
      return this.createErrorResponse(405, 'Method not allowed');
    }
    // The subtype is switched on for the tenant the request acts for.
    const tenant = await this.requestTenant(admitted);
    if (
      !isRuntimeModelEnabled(
        ObjectRegistry.getExposureModel(rowModel) ?? rowModel,
        {
          surface: 'rest',
          tenantId: tenant.effectiveTenantId ?? undefined,
          request: admitted,
        },
      )
    ) {
      return this.createErrorResponse(404, 'Not found');
    }
    const principal = this.principalOf(admitted);
    const signIn = this.signInRefusal(rowModel, req.method, principal);
    if (signIn) return signIn;
    try {
      this.assertOperation(principal, rowModel, action);
    } catch (error) {
      const failure = normalizeTypedHttpError(error);
      if (!failure) throw error;
      return this.createJsonResponse({ error: failure }, failure.status);
    }
    if (this.config.authMiddleware) {
      const decision = await this.config.authMiddleware(
        rowModel,
        req.method.toLowerCase(),
      )(req);
      return decision instanceof Response ? decision : undefined;
    }
    if (principal.enforced) return undefined;
    return this.isRoutePublic(rowModel, req.method)
      ? undefined
      : this.createErrorResponse(401, 'Authentication required');
  }

  /**
   * Which STI subtypes of `objectName` this admitted request may reach rows
   * of through the base: each subtype must be switched on for the request's
   * tenant (the runtime exposure gate), and a read needs the caller to be
   * allowed to read the subtype itself -- its own `<collection>.read` for a
   * host-resolved principal, its `authMiddleware` decision under its own name,
   * or its `api.public` when neither is configured. A
   * write's row is authorized under its own model by `authorizeRowModel`.
   * Settled once per admitted request and route model, before any read is
   * scoped (a sync batch's items share the request but not the model).
   */
  private async settleFamilyAdmission(
    req: Request,
    objectName: string,
    read: boolean,
  ): Promise<void> {
    if (this.familyAdmission.get(req)?.has(objectName)) return;
    if (ObjectRegistry.getTableStrategy(objectName) !== 'sti') return;
    if (ObjectRegistry.getDescendants(objectName).length === 0) return;
    // Only members this server could serve for the request are put to the
    // host's exposure gate and middleware: a subtype outside its model list,
    // or one that opens none of the operations, is never served, and a host
    // need not have a policy for it.
    const members = familyMembersInScope(
      objectName,
      'api',
      read ? ['list', 'get'] : ['get', 'update', 'delete'],
      this.modelScope,
    );
    const tenant = await this.requestTenant(req);
    const principal = this.principalOf(req);
    const admitted = new Set<string>();
    for (const key of members) {
      if (
        !isRuntimeModelEnabled(ObjectRegistry.getExposureModel(key) ?? key, {
          surface: 'rest',
          tenantId: tenant.effectiveTenantId ?? undefined,
          request: req,
        })
      ) {
        continue;
      }
      if (read) {
        if (this.readRefused(principal, key)) continue;
        if (this.config.authMiddleware) {
          const decision = await this.config.authMiddleware(
            key,
            req.method.toLowerCase(),
          )(req);
          if (decision instanceof Response) continue;
        } else if (
          !principal.enforced &&
          !this.isRoutePublic(key, req.method)
        ) {
          continue;
        }
      }
      admitted.add(key);
    }
    let byModel = this.familyAdmission.get(req);
    if (!byModel) {
      byModel = new Map();
      this.familyAdmission.set(req, byModel);
    }
    byModel.set(objectName, (key) => admitted.has(key));
  }

  /**
   * Whether the caller of an admitted request may read rows of `rowModel`, a
   * member of `objectName`'s family, as a read through the base would admit
   * it: served on the route for `get`, switched on for the request's tenant,
   * and allowed by the member's own read gate (its `<collection>.read` for a
   * host-resolved principal, its `authMiddleware` decision for a GET under its
   * own name, or its `api.public` without either).
   *
   * @param admitted - The request the auth middleware admitted
   */
  private async mayReadRowModel(
    admitted: Request,
    objectName: string,
    rowModel: string,
  ): Promise<boolean> {
    if (
      !isFamilyRowServed(objectName, rowModel, 'api', 'get', this.modelScope)
    ) {
      return false;
    }
    const tenant = await this.requestTenant(admitted);
    if (
      !isRuntimeModelEnabled(
        ObjectRegistry.getExposureModel(rowModel) ?? rowModel,
        {
          surface: 'rest',
          tenantId: tenant.effectiveTenantId ?? undefined,
          request: admitted,
        },
      )
    ) {
      return false;
    }
    const principal = this.principalOf(admitted);
    if (this.readRefused(principal, rowModel)) return false;
    if (this.config.authMiddleware) {
      const decision = await this.config.authMiddleware(
        rowModel,
        'get',
      )(
        new Request(admitted.url, { method: 'GET', headers: admitted.headers }),
      );
      return !(decision instanceof Response);
    }
    return principal.enforced || this.isRoutePublic(rowModel, 'GET');
  }

  /**
   * Whether the rows a read through `objectName` serves depend on who asks:
   * an STI base with subtypes, read under an auth middleware or for a
   * host-resolved principal (a nested handler's included), admits each
   * subtype by the caller's own authorization.
   */
  private hasCallerDependentFamily(objectName: string | undefined): boolean {
    return (
      !!objectName &&
      !!(
        this.config.authMiddleware ||
        this.config.resolvePrincipal ||
        currentPrincipalFrame()
      ) &&
      ObjectRegistry.getTableStrategy(objectName) === 'sti' &&
      ObjectRegistry.getDescendants(objectName).length > 0
    );
  }

  /**
   * The tenant a request acts for: the principal's when the request acts for
   * a host-resolved principal (its own or, for a nested handler, the outer
   * request's), else what the host's `resolveTenant` says for the admitted
   * request, or the server's fixed context. Resolved once per request; the
   * exposure gate, create targets and the tenant gate all read this answer.
   */
  private requestTenant(req: Request): Promise<ResolvedRequestTenant> {
    let pending = this.requestTenants.get(req);
    if (!pending) {
      pending = (async () => {
        const principal = this.principalOf(req);
        if (principal.enforced) {
          return {
            tenantId: principal.tenantId,
            allowCrossTenant: principal.allowCrossTenant,
            authenticated: principal.authenticated,
            effectiveTenantId: principal.effectiveTenantId,
          };
        }
        const resolved = this.config.resolveTenant
          ? ((await this.config.resolveTenant(req)) ?? {})
          : {
              tenantId: this.context.tenantId,
              allowCrossTenant: this.context.allowCrossTenant,
            };
        const tenantId =
          typeof resolved.tenantId === 'string' && resolved.tenantId
            ? resolved.tenantId
            : null;
        const ambient = resolveDispatchTenantId();
        const answer: ResolvedRequestTenant = {
          tenantId,
          allowCrossTenant: resolved.allowCrossTenant === true,
          authenticated:
            resolved.authenticated ?? Boolean(this.config.authMiddleware),
          effectiveTenantId:
            tenantId ??
            (typeof ambient === 'string' && ambient ? ambient : null),
        };
        return answer;
      })();
      this.requestTenants.set(req, pending);
    }
    return pending;
  }

  /** Route one request to its custom action or CRUD handler. */
  private async routeCrudOperation(
    req: Request,
    collection: SmrtCollection<SmrtObject>,
    objectId: string | undefined,
    url: URL,
    objectName: string | undefined,
  ): Promise<Response> {
    // Decorator-declared custom collection actions dispatch BEFORE CRUD
    // routing: without this, `POST /<collection>/<action>` would fall into
    // `handleCreate` with the action segment silently discarded (#2047).
    if (objectId && objectName) {
      const customResponse = await this.dispatchCustomCollectionAction(
        req,
        collection,
        objectId,
        url,
        objectName,
      );
      if (customResponse) {
        return customResponse;
      }
    }

    const action = this.getCrudAction(req.method, objectId);
    if (action && !this.isApiActionEnabled(objectName, action)) {
      return this.createErrorResponse(405, 'Method not allowed');
    }
    // A write needs `<collection>.<action>` of the route's model, and a list,
    // get or count its `<collection>.read`, when the host resolves the
    // principal. Decided before any row or table version is looked up.
    if (objectName && action) {
      this.assertOperation(this.principalOf(req), objectName, action);
    }

    // Handle special /count endpoint
    if (objectId === 'count' && req.method === 'GET') {
      return await this.handleCount(
        collection,
        url.searchParams,
        req,
        objectName,
      );
    }

    // Route to appropriate CRUD operation
    switch (req.method) {
      case 'GET':
        return objectId
          ? await this.handleGet(collection, objectId, req, objectName)
          : await this.handleList(
              collection,
              url.searchParams,
              req,
              objectName,
            );

      case 'POST':
        return await this.handleCreate(collection, req, objectName);

      case 'PUT':
      case 'PATCH':
        if (!objectId) {
          return this.createErrorResponse(400, 'Object ID required for update');
        }
        return await this.handleUpdate(collection, objectId, req, objectName);

      case 'DELETE':
        if (!objectId) {
          return this.createErrorResponse(400, 'Object ID required for delete');
        }
        return await this.handleDelete(collection, objectId, req, objectName);

      default:
        return this.createErrorResponse(405, 'Method not allowed');
    }
  }

  private getCrudAction(
    method: string,
    objectId: string | undefined,
  ): 'list' | 'get' | 'create' | 'update' | 'delete' | null {
    switch (method) {
      case 'GET':
        return objectId && objectId !== 'count' ? 'get' : 'list';
      case 'POST':
        return 'create';
      case 'PUT':
      case 'PATCH':
        return 'update';
      case 'DELETE':
        return 'delete';
      default:
        return null;
    }
  }

  /**
   * Fail-closed authorization posture (#1540). Returns true only when the
   * object opts out of auth via `@smrt({ api: { public } })`:
   * - `public: true` → all methods are public.
   * - `public: 'read'` → only safe (GET) methods are public.
   * Everything else requires an `authMiddleware` to be configured.
   */
  private isRoutePublic(
    objectName: string | undefined,
    method: string,
  ): boolean {
    // Single source of truth, shared with browser-plane preflight (#2590): the
    // route and the prediction of the route must never drift.
    return isRestRoutePublic(objectName, method);
  }

  private isApiActionEnabled(
    objectName: string | undefined,
    action: 'list' | 'get' | 'create' | 'update' | 'delete',
  ): boolean {
    return isApiActionEnabledForObject(objectName, action);
  }

  private getCollectionObjectName(
    collection: SmrtCollection<SmrtObject>,
  ): string | undefined {
    // `_itemClass` lives on the instance (protected getter) or the collection
    // constructor (static). Read it through a structural shape rather than the
    // class's private surface; behavior is unchanged.
    const itemClass: SmrtObjectConstructor | undefined =
      (collection as unknown as { _itemClass?: SmrtObjectConstructor })
        ._itemClass ||
      (
        collection.constructor as unknown as {
          _itemClass?: SmrtObjectConstructor;
        }
      )?._itemClass;

    if (!itemClass) {
      return undefined;
    }

    const registered = ObjectRegistry.getClassByConstructor(itemClass);
    return registered?.qualifiedName || registered?.name || itemClass.name;
  }

  /**
   * Dispatch a decorator-declared custom COLLECTION-scoped action —
   * `@smrt({ api: { include: [...], routes: { action: { scope: 'collection',
   * method, path } } } })` — on the runtime transport (#2047). The generated
   * SvelteKit transport already dispatches these routes; this keeps the two
   * transports coherent for the same decorator metadata.
   *
   * Deliberately narrow, matching this router's URL shape: single-segment
   * collection-scoped paths only (multi-segment custom paths remain a
   * SvelteKit-transport feature), the action must be exposed by `api.include`
   * (and not excluded), and the HTTP method must match the route metadata.
   * Non-matching requests fall through to CRUD handling unchanged.
   *
   * Scope is resolved through the shared `resolveCustomActionMetadata`
   * contract, not read off the route alone: `scope` is OPTIONAL and defaults
   * to `collection` for statics and `item` for instance methods, so requiring
   * a literal `scope: 'collection'` would skip a valid static action and let
   * `POST /<collection>/<action>` fall through into `create`. The receiver
   * decides — a route-only scope cannot manufacture one — so an action with no
   * collection-hosted receiver falls through unless the route explicitly
   * declared `scope: 'collection'`, in which case it is declared-but-missing
   * and returns 501 rather than degrading into a malformed CRUD write.
   *
   * Arguments, failures, and result shaping all reuse the shared custom-action
   * helpers so this transport matches generated REST/CLI/MCP exactly: declared
   * parameters are projected (a zero-parameter action takes no body at all, an
   * `options` bag is passed through, named parameters are read off the body),
   * a returned `{ ok: false, ... }` failure becomes its requested non-2xx
   * status with a redacted payload, and success wraps as `{ action, result }`.
   */
  /**
   * Every action this transport treats as DECLARED for a collection route,
   * paired with its manifest method definition when one is known.
   *
   * The union of two declaration sources, so migrating a route entry onto its
   * method does not silently drop the route here (#2686):
   *
   * - a `api.routes[action]` entry, this transport's only source before;
   * - a method whose `@method()` supplies route-shaping metadata
   *   (`httpMethod`, `path`, or `scope`).
   *
   * Deliberately still DECLARATION-gated rather than adopting the generated
   * transport's default-route heuristic: this router's URL shape supports only
   * single-segment collection paths, and widening it to every wire-able public
   * method would publish endpoints that have never existed here. That is a
   * separate contract change, not a compatibility fix.
   *
   * `declaresRuntimeRestRoute` is shared with `isRestActionRoutable`, the
   * browser-plane preflight prediction of this same dispatch, so the route and
   * the prediction of the route cannot drift.
   */
  private declaredCollectionActions(
    objectName: string,
    apiConfig: { routes?: Record<string, ApiCustomRouteConfig> },
  ): Array<[string, MethodDefinition | undefined]> {
    const names = new Set<string>(Object.keys(apiConfig.routes ?? {}));
    // `listDecoratedMethodNames` reads the manifest AND the live decorator
    // store, so a decorator-declared route survives in an unscanned project
    // where `getMethods()` is empty (#2686).
    for (const name of ObjectRegistry.listDecoratedMethodNames(objectName)) {
      // The SHAPE predicate, not the routable one: a withheld declaration must
      // stay a candidate so the loop can refuse it with a 404 instead of
      // letting the segment fall through into `create`.
      if (declaresRuntimeRestRouteShape(this.runtimeMethod(objectName, name))) {
        names.add(name);
      }
    }
    return [...names].map((name) => [
      name,
      this.runtimeMethod(objectName, name),
    ]);
  }

  /**
   * The method view a RUNTIME transport should read for one action: the
   * manifest entry when the project was scanned, with its `@method()` config
   * backfilled from the live decorator store when it is not.
   */
  private runtimeMethod(
    objectName: string,
    methodName: string,
  ): MethodDefinition | undefined {
    return ObjectRegistry.resolveRuntimeMethod(objectName, methodName).method;
  }

  /**
   * Refuse a request that matched a DECLARED action's own path and verb but
   * whose action is withheld — or return `null` to let it fall through.
   *
   * Only `POST` is refused, and the asymmetry is the whole point.
   * `getCrudAction` maps `POST` to `create` and DISCARDS the path segment, so
   * falling through writes a row and answers 201 for a request aimed at an
   * operation the author withheld: silent, mutating, and the opposite of what
   * the generated SvelteKit surface does for the same URL, which 404s because
   * it wrote no route file. Every other verb carries the segment into a by-id
   * operation that 404s on its own when the segment is not an id — and that
   * fall-through is load-bearing, because an object's id may legitimately equal
   * a declared action's path, and `GET /<collection>/<id>` must keep resolving
   * to that object (#2686).
   */
  private refuseWithheldAction(
    req: Request,
    actionName: string,
    withheldBy: string,
  ): Response | null {
    if (req.method.toUpperCase() !== 'POST') return null;
    return this.createErrorResponse(
      404,
      `Custom action '${actionName}' is not exposed (${withheldBy})`,
    );
  }

  private async dispatchCustomCollectionAction(
    req: Request,
    collection: SmrtCollection<SmrtObject>,
    pathSegment: string,
    url: URL,
    objectName: string,
  ): Promise<Response | null> {
    const apiConfig = ObjectRegistry.getConfig(objectName)?.api;
    if (!apiConfig || typeof apiConfig !== 'object') {
      return null;
    }

    const declaredActions = this.declaredCollectionActions(
      objectName,
      apiConfig,
    );
    if (declaredActions.length === 0) {
      return null;
    }

    for (const [actionName, declaredMethod] of declaredActions) {
      // One view of the method for the whole loop: the item class's manifest
      // entry, else the collection class's (where a collection-hosted action's
      // parameters live), else the live `@method()` store.
      const effective = resolveEffectiveActionMetadata({
        actionName,
        ...(declaredMethod ? { method: declaredMethod } : {}),
        apiConfig,
      });
      const routePath = effective.path || actionName;
      if (routePath.includes('/') || routePath !== pathSegment) {
        continue;
      }
      const routeMethod = (effective.httpMethod || 'POST').toUpperCase();
      if (routeMethod !== req.method.toUpperCase()) {
        continue;
      }
      if (ObjectRegistry.getConfig(objectName).abstract) {
        const refusal = this.refuseWithheldAction(req, actionName, 'abstract');
        if (refusal) return refusal;
        continue;
      }
      // Past this point the request matched a DECLARATION's own path and verb,
      // so it was aimed at that action and nothing else. Withholding it must
      // not silently become a CRUD write -- see `refuseWithheldAction` (#2686).
      // Explicit exposure only: the same include/exclude gating the SvelteKit
      // generator applies, plus `@method({ expose: false })`, which outranks a
      // legacy route entry for the same method.
      if (apiConfig.include && !apiConfig.include.includes(actionName)) {
        const refusal = this.refuseWithheldAction(
          req,
          actionName,
          'api.include',
        );
        if (refusal) return refusal;
        continue;
      }
      if (apiConfig.exclude?.includes(actionName)) {
        const refusal = this.refuseWithheldAction(
          req,
          actionName,
          'api.exclude',
        );
        if (refusal) return refusal;
        continue;
      }
      if (readMethodDecoratorConfig(declaredMethod)?.expose === false) {
        const refusal = this.refuseWithheldAction(
          req,
          actionName,
          '@method({ expose: false })',
        );
        if (refusal) return refusal;
        continue;
      }

      // Receiver: an instance method on the registered collection, or a
      // static on the item class (the two hosts the generators support).
      const collectionMethod = (
        collection as unknown as Record<string, unknown>
      )[actionName];
      const itemConstructor = ObjectRegistry.getClass(objectName)
        ?.constructor as unknown as Record<string, unknown> | undefined;
      const staticMethod = itemConstructor?.[actionName];
      const isCollectionHosted = typeof collectionMethod === 'function';
      const isStaticHosted =
        !isCollectionHosted && typeof staticMethod === 'function';

      if (!isCollectionHosted && !isStaticHosted) {
        // A DECLARED action must never degrade into a CRUD write. The segment
        // matched a declaration's own path and verb, so `POST` on it resolving
        // to `create` silently inserts a row and answers 201 for a request
        // aimed at an action -- the #2047 failure this dispatch exists to
        // prevent, and the same argument the `expose: false` 404 above rests
        // on.
        //
        // Split by cause so the caller can tell them apart: a
        // collection-scoped declaration with no receiver is a 501 (declared but
        // not implemented, the historical message), while an ITEM-scoped one is
        // a 404 -- this transport only serves collection-scoped custom actions,
        // so that URL genuinely has no route here even though the generated
        // SvelteKit surface writes one under `[id]`. #2686 widened the
        // population reaching this branch by admitting `@method()`
        // declarations, and the item-scoped shape is the decorator's most
        // common one.
        if (effective.scope === 'collection') {
          // Declared-but-unimplemented is a server-side defect, reported on
          // every verb: unlike the withheld cases, there is no reading of this
          // request under which falling through was the caller's intent.
          return this.createErrorResponse(
            501,
            `Custom action '${actionName}' is declared but not implemented`,
          );
        }
        const refusal = this.refuseWithheldAction(
          req,
          actionName,
          'an item-scoped declaration, which this transport does not serve',
        );
        if (refusal) return refusal;
        continue;
      }

      const metadata = resolveCustomActionMetadata({
        actionName,
        apiConfig,
        ...(declaredMethod ? { method: declaredMethod } : {}),
        // A collection instance method is collection-hosted even when it is
        // not static; a static on the item class already defaults the same
        // way. Either receiver makes this route collection-targeted.
        defaultScope: 'collection',
      });
      if (metadata.scope !== 'collection') {
        continue;
      }
      // A mutating action needs `<collection>.<method>` and a GET action
      // `<collection>.read` (or the action's `operationPermissions` alias)
      // when the host resolves the principal, as on the generated SvelteKit
      // action routes.
      const mutating = routeMethod !== 'GET';
      this.assertOperation(this.principalOf(req), objectName, actionName, {
        mutating,
        permissionAction: mutating
          ? customActionPermission(objectName, actionName)
          : readActionPermission(objectName, actionName),
      });

      const invoke = isCollectionHosted
        ? (args: unknown[]) =>
            (collectionMethod as (...a: unknown[]) => unknown).apply(
              collection,
              args,
            )
        : (args: unknown[]) =>
            (staticMethod as (...a: unknown[]) => unknown).apply(
              itemConstructor,
              args,
            );

      // An ABSENT body is "no input", not a malformed one — a zero-parameter
      // action is legitimately called with no body at all. A body that is
      // present but unparseable stays a 400 rather than degrading into a CRUD
      // write. GET reads the query string instead.
      let options: unknown;
      if (routeMethod === 'GET') {
        const isOptionsBag =
          metadata.parameters === undefined ||
          (metadata.parameters.length === 1 &&
            metadata.parameters[0]?.name === 'options');
        if (isOptionsBag) {
          const optionsMarker = url.searchParams.get('__smrt_options');
          if (optionsMarker === 'undefined') {
            options = undefined;
          } else if (optionsMarker === 'null') {
            options = null;
          } else if (optionsMarker === 'object') {
            options = {};
          } else {
            const entries = [...url.searchParams.entries()].filter(
              ([key]) => key !== '__smrt_options',
            );
            options =
              entries.length > 0 ? Object.fromEntries(entries) : undefined;
          }
        } else {
          options = Object.fromEntries(url.searchParams.entries());
        }
        // A read action never takes ownership from the caller: ownership keys
        // in the query are dropped and the request's tenant scope is set under
        // the model's ownership field(s), as every other dispatch site does.
        options = scopeActionOptions(this.tenancyOf(req), options);
      } else {
        let rawBody = '';
        try {
          rawBody = await req.text();
        } catch {
          rawBody = '';
        }
        if (rawBody.trim() !== '') {
          try {
            options = JSON.parse(rawBody);
          } catch {
            return this.createErrorResponse(400, 'Invalid JSON body');
          }
        }
      }

      // Project declared parameters only when the registry actually knows
      // them. Without metadata the historical single-options call is kept
      // verbatim, so an opaque body (an array, or any non-record payload an
      // existing action already accepts) still arrives unchanged rather than
      // being silently normalized away.
      const actionInput: Record<string, unknown> = {
        ...(options && typeof options === 'object' && !Array.isArray(options)
          ? (options as Record<string, unknown>)
          : {}),
        options,
      };
      if (routeMethod === 'GET' && metadata.parameters) {
        // A parameter named after an ownership property is handed the scope
        // value set above, never a caller value: flat transports read a
        // parameter under its transport name (`id` as `actionId`), which the
        // scoping step does not know about, so the scoped value is written
        // under that name too. The properties are the ones the scope set;
        // none when tenancy is off or a super-admin bypass applies.
        const scopedProperties = new Set(
          scopedOptionProperties(this.tenancyOf(req)),
        );
        for (const parameter of metadata.parameters) {
          if (!scopedProperties.has(parameter.name)) continue;
          actionInput[
            customActionParameterInputName(metadata, parameter.name)
          ] = actionInput[parameter.name];
        }
      }
      const invocationArgs = metadata.parameters
        ? buildCustomActionInvocationArgs(metadata, actionInput)
        : [options];

      // A caller with no tenant is refused every custom collection action of
      // a tenant-scoped model, GET actions included, whatever the method's
      // parameters; the CRUD list, get and count reads are the ones that serve
      // it rows without an owner. A caller with a tenant, or an explicitly
      // cross-tenant one, runs the action inside the bound request tenancy,
      // whose interceptor holds every collection call to the admitted rows.
      // A mutating action needs the write gate (#5375).
      throwIfRefused(
        customActionScope(this.tenancyOf(req), {
          mutating: routeMethod !== 'GET',
          receivesScope: false,
        }),
      );
      const result = await invoke(invocationArgs);

      const failure = normalizeCustomActionFailure(result);
      if (failure) {
        return this.createJsonResponse({ error: failure }, failure.status);
      }

      return this.createJsonResponse({
        action: actionName,
        result: this.sanitizeActionResult(
          result,
          this.getPublicJsonOptions(req),
        ),
      });
    }

    return null;
  }

  /**
   * Public-safe projection for custom-action results, mirroring the generated
   * SvelteKit routes' `toPublicResult`: a `SmrtObject` (anything exposing
   * `toPublicJSON`) becomes its public projection with the caller's
   * permissions, arrays and plain objects are walked, non-plain instances and
   * primitives pass through, and a cycle guard breaks reference loops.
   */
  private sanitizeActionResult(
    value: unknown,
    options: PublicJsonOptions,
    seen: WeakSet<object> = new WeakSet(),
  ): unknown {
    if (value === null || typeof value !== 'object') {
      return value;
    }
    if (seen.has(value)) {
      return null;
    }
    const serialize = publicSerializerOf(value);
    if (serialize) {
      seen.add(value);
      return this.sanitizeActionResult(serialize(options), options, seen);
    }
    if (Array.isArray(value)) {
      seen.add(value);
      return value.map((entry) =>
        this.sanitizeActionResult(entry, options, seen),
      );
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return value;
    }
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = this.sanitizeActionResult(entry, options, seen);
    }
    return out;
  }

  /**
   * The tenancy this request resolved (#5375). Every handler below runs
   * inside `executeCrudOperation`, which resolved it.
   */
  private tenancyOf(req: Request): RequestTenancy {
    const tenancy = this.requestTenancies.get(req);
    if (!tenancy) {
      throw new RequestTenancyError(
        403,
        'TENANT_POLICY_UNRESOLVED',
        'The tenancy of this model could not be resolved.',
      );
    }
    return tenancy;
  }

  /**
   * The read scope of this request (#1782, #5375): refused when its tenancy
   * refuses the read, `{ <ownership field>: null }` for a caller with no
   * tenant of an optional-mode model (rows without an owner only), else
   * `undefined` (the interceptor filters by the active tenant, or nothing
   * restricts the read).
   */
  private readScopeOf(req: Request): Record<string, null> | undefined {
    const decision = readScope(this.tenancyOf(req));
    throwIfRefused(decision);
    return decision.kind === 'global-only' ? decision.scope : undefined;
  }

  /**
   * Merge the read scope into a query's WHERE clause. When it is active
   * (rows without an owner), every client filter on an ownership column is
   * dropped first, under any spelling and operator, then the scope is set.
   * The stored types a route serves are enforced by the bound interceptor,
   * which intersects any caller type filter with the admitted types.
   *
   * With `resolvePrincipal`, every filter on the tenant is removed whatever
   * the scope, unless the principal is explicitly cross-tenant: the tenant a
   * read acts in comes from the principal alone.
   */
  private applyTenantReadScope(
    objectName: string | undefined,
    where: Record<string, unknown> | undefined,
    req: Request,
  ): Record<string, unknown> | undefined {
    return applyWhereScope(
      this.withoutTenantFilters(this.principalOf(req), objectName, where),
      this.readScopeOf(req),
    );
  }

  /** A point-read filter for `id` under this request's read scope. */
  private pointReadFilter(
    id: string,
    req: Request,
  ): string | Record<string, unknown> {
    const scope = this.readScopeOf(req);
    // The id resolves as `collection.get(id)` would resolve it (a UUID, else
    // the slug in the default context), then takes the scope.
    return scope ? { ...resolveGetStringFilter(id), ...scope } : id;
  }

  /**
   * Handle GET /objects/:id
   */
  private async handleGet(
    collection: SmrtCollection<SmrtObject>,
    id: string,
    req: Request,
    objectName?: string,
  ): Promise<Response> {
    const cacheControl = this.resolveReadCachePolicy(objectName, req);

    const displayLabel = !!(
      objectName &&
      resolveDisplayLabelProjection(
        ObjectRegistry.getConfig(objectName).display?.label,
      )
    );
    if (
      this.hasReadPermissionFields(objectName) ||
      this.hasCallerDependentFamily(objectName) ||
      displayLabel
    ) {
      // Caller-specific fields and linked names can change without a parent
      // table write. Validate the actual public body in both cases.
      const filter = this.pointReadFilter(id, req);
      const object =
        displayLabel && (await this.linkedLabelAllowed(req, objectName))
          ? await collection.get(filter, { displayLabel: true })
          : await collection.get(filter);
      if (!object) {
        return this.createErrorResponse(404, 'Object not found');
      }
      const presentation =
        requestsDisplayLabelPresentation(req) &&
        getDisplayLabelProjectionOrigin(object) !== undefined;
      return conditionalJsonResponse(
        req,
        this.toPublicData(object, req, presentation),
        cacheControl,
        objectName ? etagDiscriminator(this.tenancyOf(req)) : undefined,
        presentation,
      );
    }

    // ETag v2 (#1765): compute the table-version ETag first. A CONCRETE
    // If-None-Match short-circuits into a 304 BEFORE the row is fetched — a
    // delete advances the table version (tombstone), so a stale cached
    // representation of a since-deleted row can never concretely match. A
    // wildcard `*` is deferred until AFTER the fetch confirms the row exists,
    // so a missing row still returns 404 (not a false 304).
    const etag = await this.computeReadEtag(collection, req, objectName);
    const ifNoneMatch = req.headers.get('if-none-match');
    const notModified = (): Response =>
      new Response(null, {
        status: 304,
        headers: { 'Cache-Control': cacheControl, ETag: etag },
      });
    if (ifNoneMatchHasConcreteMatch(ifNoneMatch, etag)) {
      return notModified();
    }

    // #1782: scope a public/anonymous read of a tenant-scoped model to global
    // (NULL-tenant) rows when no tenant context is active.
    const object = await collection.get(this.pointReadFilter(id, req));
    if (!object) {
      return this.createErrorResponse(404, 'Object not found');
    }
    // Row exists → a wildcard `*` may now be honored as a 304.
    if (ifNoneMatchSatisfied(ifNoneMatch, etag)) {
      return notModified();
    }
    return new Response(JSON.stringify(this.toPublicData(object, req)), {
      status: 200,
      headers: {
        'Cache-Control': cacheControl,
        'Content-Type': 'application/json',
        ETag: etag,
      },
    });
  }

  /**
   * Handle GET /objects (list with query params)
   */
  private async handleList(
    collection: SmrtCollection<SmrtObject>,
    params: URLSearchParams,
    req: Request,
    objectName?: string,
  ): Promise<Response> {
    const cacheControl = this.resolveReadCachePolicy(objectName, req);

    // #2367: parse the page bounds BEFORE any ETag/version work, and outside
    // `buildPayload`, so a malformed `?limit=abc` costs one rejection rather
    // than a table-version read plus a `LIMIT NaN` round-trip to the driver.
    // `resolveListLimit` throws a 400-typed `QueryBoundsError`, which
    // `handleRequest`'s `normalizeTypedHttpError` catch renders as a structured
    // client error instead of the 500 `Number.parseInt('abc')` used to produce.
    const limit = resolveListLimit(params.get('limit'));
    const offset = resolveListOffset(params.get('offset'));

    // A filter or ordering may name only fields this caller may read: the
    // same permissions the rows are projected with. Checked here, with the
    // bounds, so a refused query is answered before any ETag or table work.
    const where = parseRestListWhere(params, objectName);
    const orderByParam = params.get('orderBy');
    assertQueryAccess(
      objectName,
      { where, orderBy: orderByParam },
      this.getPublicJsonOptions(req),
    );

    const displayLabel = !!(
      objectName &&
      resolveDisplayLabelProjection(
        ObjectRegistry.getConfig(objectName).display?.label,
      )
    );
    // Settled with the query checks above: the label belongs to another model.
    const linkedLabel =
      displayLabel &&
      (await this.linkedLabelAllowed(req, objectName, {
        where,
        orderBy: orderByParam,
      }));
    const wantsPresentation = requestsDisplayLabelPresentation(req);
    const readRows = async () => {
      // #2367: the default ordering carries a primary-key tiebreak. Rows sharing
      // a `created_at` tick tie under `created_at DESC` alone, and a tie leaves
      // the order unspecified — so successive LIMIT/OFFSET pages could repeat
      // and skip those rows. An explicit `?orderBy` still wins.
      const orderBy: string | string[] = orderByParam
        ? orderByParam
        : this.resolveDefaultListOrderBy(objectName);

      // #1782: fail closed to global (NULL-tenant) rows for a public/anonymous
      // read of a tenant-scoped model with no active tenant context.
      const scopedWhere = this.applyTenantReadScope(objectName, where, req);

      return collection.list({
        ...(linkedLabel ? { displayLabel: true } : {}),
        where:
          scopedWhere && Object.keys(scopedWhere).length > 0
            ? scopedWhere
            : undefined,
        limit,
        offset,
        orderBy,
      });
    };

    if (
      this.hasReadPermissionFields(objectName) ||
      this.hasCallerDependentFamily(objectName) ||
      (objectName &&
        typeof ObjectRegistry.getConfig(objectName).display?.label === 'object')
    ) {
      // Hash the public payload: permissions and linked-table writes can
      // change it without advancing the parent table version.
      const objects = await readRows();
      let presentation = wantsPresentation && linkedLabel;
      const payload = objects.map((object) => {
        const projected =
          wantsPresentation &&
          getDisplayLabelProjectionOrigin(object) !== undefined;
        presentation &&= projected;
        return this.toPublicData(object, req, projected);
      });
      return conditionalJsonResponse(
        req,
        payload,
        cacheControl,
        objectName ? etagDiscriminator(this.tenancyOf(req)) : undefined,
        presentation,
      );
    }

    // ETag v2 (#1765): resolve the policy + table-version ETag first, then
    // hand the list query to versionConditionalResponse as a thunk. On a
    // matching If-None-Match it returns a 304 and the thunk — the collection
    // query — never runs, so an unchanged table revalidates with no table scan.
    const etag = await this.computeReadEtag(collection, req, objectName);
    return versionConditionalResponse(req, etag, cacheControl, async () =>
      (await readRows()).map((object) => this.toPublicData(object, req)),
    );
  }

  /**
   * Handle GET /objects/count
   */
  private async handleCount(
    collection: SmrtCollection<SmrtObject>,
    params: URLSearchParams,
    req: Request,
    objectName?: string,
  ): Promise<Response> {
    const where = parseRestListWhere(params, objectName);

    // A count answers the same question a filtered list does, so its filter
    // is held to the same rule: fields this caller may read.
    assertQueryAccess(objectName, { where }, this.getPublicJsonOptions(req));
    if (objectName) await this.linkedLabelAllowed(req, objectName, { where });

    // #1782: a count leaks cross-tenant cardinality just as a list leaks rows,
    // so apply the same fail-closed global scope for anonymous tenant reads.
    const scopedWhere = this.applyTenantReadScope(objectName, where, req);

    const count = await collection.count({
      where:
        scopedWhere && Object.keys(scopedWhere).length > 0
          ? scopedWhere
          : undefined,
    });

    return this.createJsonResponse({ count });
  }

  /**
   * Handle POST /objects
   */
  private async handleCreate(
    collection: SmrtCollection<SmrtObject>,
    req: Request,
    objectName?: string,
  ): Promise<Response> {
    if (objectName) throwIfRefused(writeGate(this.tenancyOf(req)));
    const rawBody = await req.text();
    const body = rawBody.trim() === '' ? {} : JSON.parse(rawBody);
    // A body never chooses the tenant: naming another one is refused.
    this.assertWriteBody(this.principalOf(req), objectName, 'create', body);
    let targetName = objectName;
    let data = body;
    if (objectName) {
      const tenant = await this.requestTenant(req);
      const target = ObjectRegistry.resolveCreateTarget(objectName, body, {
        surface: 'rest',
        tenantId: tenant.effectiveTenantId ?? undefined,
        request: req,
      });
      // A subtype whose own surface closes create is not a target here.
      assertCreateTargetSurface(objectName, target, 'api');
      // A server given its models creates only those models. A subtype of a
      // served base is a model of its own: served when it was given too.
      if (
        this.modelScope &&
        target.collectionName !== objectName &&
        !this.modelScope.has(
          registryKeyOf(
            ObjectRegistry.getExposureModel(target.name) ??
              ({ name: target.name } as RegisteredClass),
          ),
        )
      ) {
        throw new CreateTargetError(target.name, objectName);
      }
      targetName = target.collectionName;
      if (target.collectionName !== objectName) {
        // The subtype authorizes its own create too.
        const refusal = await this.authorizeRowModel(
          new Request(req.url, {
            method: req.method,
            headers: req.headers,
            body: rawBody,
          }),
          target.collectionName,
          'create',
          req,
        );
        if (refusal) return refusal;
        this.assertWriteBody(
          this.principalOf(req),
          target.collectionName,
          'create',
          body,
        );
        const info = ObjectRegistry.getClass(targetName);
        if (!info)
          return this.createErrorResponse(404, 'Create target unavailable');
        collection = await this.getCollection(info);
      }
      data = target.data;
    }
    // A create sets no field the caller may not write (#5195).
    const writable = prepareWriteInput(targetName, data);
    // Create input names declared fields and settable accessors only.
    if (targetName) assertCreateInput(targetName, writable, collection);
    // A subtype the route does not admit (its tenancy differs) is refused
    // by the bound interceptor when the row is saved.
    const sent = structuredClone(writable);
    const object = await createForRequest(
      collection,
      { ...writable, _skipLoad: true },
      this.replaceDecisionOf(req, objectName ?? targetName, rawBody),
    );
    return this.createJsonResponse(
      this.toWriteResult(object, sent, req, objectName),
      201,
    );
  }

  /**
   * Whether this write's caller may replace the stored row it matched: asked
   * as an update of that row through the same route. A linked record is asked
   * as a create or an update on its own model's route.
   */
  private replaceDecisionOf(
    req: Request,
    objectName: string | undefined,
    rawBody: string,
  ): MayReplaceRow {
    return async (row) => {
      if (!objectName) return false;
      return mayUpdateMatchedRow(objectName, row, 'api', async (model, op) => {
        const url = new URL(req.url);
        const route = row.linked
          ? `${this.config.basePath || ''}/${ObjectRegistry.getClass(row.linked)?.collection ?? ''}`
          : url.pathname;
        url.pathname = [
          route.replace(/\/$/, ''),
          ...(row.id ? [row.id] : []),
        ].join('/');
        const asked = new Request(url, {
          method: op === 'create' ? 'POST' : 'PUT',
          headers: req.headers,
          body: rawBody,
        });
        return !(await this.authorizeRowModel(asked, model, op, req));
      });
    };
  }

  /**
   * Handle PUT/PATCH /objects/:id
   */
  private async handleUpdate(
    collection: SmrtCollection<SmrtObject>,
    id: string,
    req: Request,
    objectName?: string,
  ): Promise<Response> {
    if (objectName) throwIfRefused(writeGate(this.tenancyOf(req)));
    const rawBody = await req.text();
    const body = rawBody.trim() === '' ? {} : JSON.parse(rawBody);
    // A body never chooses the tenant: naming another one is refused.
    this.assertWriteBody(this.principalOf(req), objectName, 'update', body);
    const object = await collection.get(this.pointReadFilter(id, req));

    if (!object) {
      return this.createErrorResponse(404, 'Object not found');
    }
    const rowModel = modelOfInstance(object);
    if (objectName && rowModel && rowModel !== objectName) {
      const refusal = await this.authorizeRowModel(
        new Request(req.url, {
          method: req.method,
          headers: req.headers,
          body: rawBody,
        }),
        rowModel,
        'update',
        req,
      );
      if (refusal) return refusal;
      this.assertWriteBody(this.principalOf(req), rowModel, 'update', body);
    }

    // A field the caller may not write is compared with the loaded row: an
    // unchanged value is accepted, a changed one refused (#5195).
    const data = prepareWriteInput(
      objectName,
      body,
      object,
      this.mayReadWritten(object, req, objectName) &&
        this.getPublicJsonOptions(req),
    );
    const sent = structuredClone(data);
    // The body sets declared fields and settable accessors, nothing else.
    await writeForRequest(
      object,
      this.replaceDecisionOf(req, objectName, rawBody),
      () =>
        collection.withAuditMutation(object, 'updated', async (bound) => {
          applyUpdateInput(bound, data, objectName);
          await bound.save();
        }),
    );

    return this.createJsonResponse(
      this.toWriteResult(object, sent, req, objectName),
    );
  }

  /**
   * Handle DELETE /objects/:id
   */
  private async handleDelete(
    collection: SmrtCollection<SmrtObject>,
    id: string,
    req: Request,
    objectName?: string,
  ): Promise<Response> {
    if (objectName) throwIfRefused(writeGate(this.tenancyOf(req)));
    const object = await collection.get(this.pointReadFilter(id, req));

    if (!object) {
      return this.createErrorResponse(404, 'Object not found');
    }
    const rowModel = modelOfInstance(object);
    if (objectName && rowModel && rowModel !== objectName) {
      const refusal = await this.authorizeRowModel(req, rowModel, 'delete');
      if (refusal) return refusal;
    }

    await collection.delete(id);
    return new Response(null, { status: 204 });
  }

  /**
   * Handle POST /sync/apply — the idempotent batch write contract (#1759).
   * All processing lives in `sync/apply.ts`; this method only adapts the
   * generator's existing collection resolution, auth, action gating, and
   * writable policy into a {@link SyncApplyTarget} per item. Every item acts
   * for the principal the request resolved; none resolves it again.
   */
  private async handleSyncApply(req: Request): Promise<Response> {
    // Buffer the body once. Request bodies are single-read streams, and the
    // per-item auth middleware below must receive a readable body exactly as
    // it does on CRUD routes (where auth runs before parsing) — so each
    // middleware invocation gets a fresh Request rebuilt from this buffer.
    let rawBody: string;
    let body: unknown;
    try {
      rawBody = await req.text();
      body = JSON.parse(rawBody);
    } catch {
      return this.createErrorResponse(400, 'Invalid JSON body');
    }

    const outcome = await processSyncApplyBatch(body, {
      resolveTarget: (objectSegment) =>
        this.resolveSyncApplyTarget(objectSegment, req, rawBody),
    });
    return this.createJsonResponse(outcome.body, outcome.status);
  }

  /**
   * Resolve a sync item's `object` segment exactly like `handleObjectRoute`
   * resolves a CRUD URL segment (registered collections first, then registry
   * auto-discovery), and wrap the generator's per-object machinery.
   */
  private async resolveSyncApplyTarget(
    objectSegment: string,
    req: Request,
    rawBody: string,
  ): Promise<SyncApplyTarget | null> {
    const principal = this.principalOf(req);
    let collection: SmrtCollection<SmrtObject> | null = null;
    let objectName: string | null = null;

    const registered = this.collections.get(objectSegment);
    if (registered) {
      collection = registered;
      objectName = this.getCollectionObjectName(registered) || objectSegment;
    } else {
      // Same canonical-`collection` match as the CRUD path so a client and the
      // batch contract resolve identical segments (#1794).
      const info = this.findClassByCollectionSegment(objectSegment);
      if (info) objectName = registryKeyOf(info);
    }

    if (!objectName) return null;
    const exposureModel = ObjectRegistry.getExposureModel(objectName);
    const exposedFor = (
      tenantId: string | null | undefined,
      request: Request,
    ) =>
      isRuntimeModelEnabled(exposureModel, {
        surface: 'rest',
        tenantId: tenantId ?? undefined,
        request,
      });
    // The exposure gate runs once the item's request was admitted (in `run`),
    // with or without `resolveTenant`: a caller that authorization refuses
    // never learns whether a model is switched on.
    if (!collection) {
      const info = ObjectRegistry.getClass(objectName);
      if (!info) return null;
      collection = await this.getCollection(info);
    }

    const resolvedName = objectName;
    const resolvedCollection = collection;
    // The request `authMiddleware` admitted for this item; the tenant gate
    // reads the caller's tenant from it.
    let admitted = req;
    const mayReplaceRow: MayReplaceRow = (row) =>
      this.replaceDecisionOf(admitted, resolvedName, rawBody)(row);
    const rowAccess = (): SyncRowAccess => ({
      model: resolvedName,
      served: this.modelScope,
      mayRead: (model) =>
        model === resolvedName
          ? !this.readRefused(principal, model)
          : this.mayReadRowModel(admitted, resolvedName, model),
      authorize: async (model, op) => {
        const refusal = await this.authorizeRowModel(
          new Request(admitted.url, {
            method: op === 'update' ? 'PUT' : 'DELETE',
            headers: admitted.headers,
            body: op === 'update' ? rawBody : undefined,
          }),
          model,
          op,
          admitted,
        );
        if (!refusal) return 'ok';
        if (refusal.status === 401) return 'auth_required';
        return refusal.status === 404 ? 'not_found' : 'forbidden';
      },
    });
    return {
      objectName: resolvedName,
      // The row an item names is looked up as this route reads it: a row of
      // a subtype the route does not serve is not found (an update or delete
      // is `not_found`; a create collides opaquely as `id_conflict`).
      collection: {
        get: (id: string) => resolvedCollection.get(id),
        create: (options: Record<string, unknown>) =>
          resolvedCollection.create(options),
      },
      // Every sync item is a write: it runs inside the tenant gate, like the
      // CRUD route it mirrors. A refusal rejects the item.
      // Each item resolves its target's tenancy (#5375) and runs inside it:
      // the item's lookup and write see only the rows and types the route
      // serves, under the policy it was admitted with.
      run: async (op, apply) => {
        const requestTenant = await this.requestTenant(admitted);
        if (!exposedFor(requestTenant.effectiveTenantId, admitted)) {
          throw new SyncApplyRejection('unknown_object');
        }
        let authenticated = requestTenant.authenticated;
        try {
          // The actor is the one the host settled for the request its
          // middleware admitted (the exposure gate above read the same
          // answer); the item's operation is passed on its own.
          await this.settleFamilyAdmission(admitted, resolvedName, false);
          const tenancy = await this.resolveTenancy(
            admitted,
            resolvedName,
            op === 'create' ? 'POST' : op === 'update' ? 'PUT' : 'DELETE',
          );
          authenticated = tenancy.actor.authenticated;
          throwIfRefused(writeGate(tenancy));
          return await withRestOperationTenancy(tenancy, apply, {
            principal: principal.enforced,
          });
        } catch (error) {
          const refusal =
            tenantRefusal(error, authenticated) ??
            (error instanceof RequestTenancyError ? error : undefined);
          if (!refusal) throw error;
          throw new SyncApplyRejection(
            refusal.status === 401 ? 'auth_required' : 'forbidden',
          );
        }
      },
      // A row through a base route: its type must be served on this route,
      // and its own model authorizes the write too.
      admitRow: (row, op) => admitSyncRow(row, op, rowAccess()),
      mayRead: (row) => maySyncReadRow(row, rowAccess()),
      read: { permissions: principal.permissions },
      assertUpdate: (row, data) => assertUpdateInput(row, data, resolvedName),
      assertCreate: (data) =>
        assertCreateInput(resolvedName, data, resolvedCollection),
      acceptsCreateType: (payload) =>
        syncCreateSelectsOwnType(resolvedName, payload),
      // A tenant-scoped subtype row through an unscoped base is written
      // inside the subtype's tenant gate.
      mutate: async (row, op, data) => {
        await writeForRequest(row as SmrtObject, mayReplaceRow, () =>
          resolvedCollection.withAuditMutation(
            row as SmrtObject,
            op === 'update' ? 'updated' : 'deleted',
            async (bound) => {
              if (op === 'update') {
                applyUpdateInput(bound, data, resolvedName);
                await bound.save();
              } else {
                await bound.delete({
                  expectedUpdatedAt: bound.updated_at ?? undefined,
                });
              }
            },
          ),
        );
      },
      mayReplaceRow,
      isOpAllowed: (op: SyncApplyOp) =>
        this.isApiActionEnabled(resolvedName, op),
      authorize: async (op: SyncApplyOp) => {
        // With `resolvePrincipal`: sign-in, then `<collection>.<op>`, as on
        // the CRUD route the item mirrors and on the generated sync route.
        const decision = this.decide(principal, resolvedName, op, {
          mutating: true,
        });
        if (decision && !decision.allow) {
          return decision.status === 401 ? 'auth_required' : 'forbidden';
        }
        if (this.config.authMiddleware) {
          const verb =
            op === 'create' ? 'post' : op === 'update' ? 'put' : 'delete';
          const authCheck = this.config.authMiddleware(resolvedName, verb);
          // Fresh Request per invocation: the batch handler already consumed
          // the original body, and middleware may read it (body-based auth,
          // request signing) exactly as it can on CRUD routes.
          const authResult = await authCheck(
            new Request(req.url, {
              method: req.method,
              headers: req.headers,
              body: rawBody,
            }),
          );
          if (authResult instanceof Response) {
            return authResult.status === 401 ? 'auth_required' : 'forbidden';
          }
          this.carryPrincipal(req, authResult);
          admitted = authResult;
        } else if (
          !principal.enforced &&
          !this.isRoutePublic(resolvedName, 'POST')
        ) {
          // Fail-closed (#1540): every sync op is mutating, so only
          // `@smrt({ api: { public: true } })` objects apply without auth.
          return 'auth_required';
        }
        // The per-item seam for the host (#5198, #5199), after the item
        // was authorized and before anything of it is applied. An answer
        // rejects this item only (401: `auth_required`, 429: the retryable
        // `rate_limited`, otherwise `forbidden`); a throw rejects it as
        // `write_failed`. The rest of the batch goes on.
        let answer: undefined | Response;
        try {
          answer = await this.config.onRequest?.(principal.principal, {
            route: 'sync/apply',
            model: resolvedName,
            action: op,
          });
        } catch (error) {
          reportUnexpectedHttpError(error, req);
          throw new SyncApplyRejection('write_failed');
        }
        if (answer instanceof Response) {
          if (answer.status === 429) {
            throw new SyncApplyRejection('rate_limited');
          }
          return answer.status === 401 ? 'auth_required' : 'forbidden';
        }
        return 'ok';
      },
      prepare: (payload, stored, readable) => {
        // A payload never chooses the tenant: naming another one rejects
        // the item.
        try {
          this.assertWriteBody(
            principal,
            resolvedName,
            stored ? 'update' : 'create',
            payload,
          );
        } catch (error) {
          if (!normalizeTypedHttpError(error)) throw error;
          throw new SyncApplyRejection('forbidden');
        }
        return prepareWriteInput(
          resolvedName,
          payload,
          stored,
          (!stored || readable === true) && {
            permissions: principal.permissions,
          },
        );
      },
    };
  }

  /**
   * Get or create collection instance
   */
  private async getCollection(
    classInfo: RegisteredClass,
  ): Promise<SmrtCollection<SmrtObject>> {
    return ObjectRegistry.getCollection(registryKeyOf(classInfo), {
      ai: this.context.ai,
      db: this.context.db,
    } as Parameters<typeof ObjectRegistry.getCollection>[1]);
  }

  /**
   * Serialize a SmrtObject for a network response, excluding sensitive fields
   * (#1540). Falls back to the value unchanged for non-SmrtObject payloads.
   *
   * The serialiser is the one the object's class provides
   * (`publicSerializerOf`), never a property read from the instance.
   */
  private toPublicData(
    object: unknown,
    req: Request,
    presentation = false,
  ): unknown {
    if (presentation)
      return toPublicJSONProjection(object, this.getPublicJsonOptions(req));
    const serialize = publicSerializerOf(object);
    return serialize ? serialize(this.getPublicJsonOptions(req)) : object;
  }

  /**
   * Whether the caller of a write may read the row it names: `.read` of the
   * route's model and of the row's own type. Without a host-resolved principal
   * no permission is known and the write's own admission decides.
   */
  private mayReadWritten(row: object, req: Request, model?: string): boolean {
    const principal = this.principalOf(req);
    return [...new Set([model, modelOfInstance(row)])].every(
      (name) => !name || !this.readRefused(principal, name),
    );
  }

  /** A create's or update's answer: the row, or a receipt without `.read`. */
  private toWriteResult(
    row: object,
    sent: Record<string, unknown>,
    req: Request,
    model?: string,
  ): unknown {
    return this.mayReadWritten(row, req, model)
      ? this.toPublicData(row, req)
      : writeReceipt(row, sent, this.getPublicJsonOptions(req));
  }

  /**
   * Read projection options for one request: the permissions of the
   * principal it acts for (the host's, or the fixed `APIContext` ones).
   */
  private getPublicJsonOptions(req: Request): PublicJsonOptions {
    return { permissions: this.principalOf(req).permissions };
  }

  /**
   * Resolve the Cache-Control policy for a generated read and fire the
   * one-time policy warnings (#1757): private + revalidatable by default;
   * shared `s-maxage` only for public models that opt in; always private for
   * tenant-scoped models, whose bodies vary with tenant context that URL-keyed
   * shared caches cannot see. Field read-permission models are also private
   * because the body varies by caller permissions.
   */
  private resolveReadCachePolicy(
    objectName: string | undefined,
    req: Request,
  ): string {
    if (hasRuntimeExposureGate()) return 'private, no-store';
    const config = objectName
      ? ObjectRegistry.getConfig(objectName)
      : undefined;
    const apiConfig = config?.api;
    const tenancy = this.tenancyOf(req);
    const permissionScoped =
      this.hasReadPermissionFields(objectName) ||
      this.hasCallerDependentFamily(objectName);
    const cacheControl = cachePolicy(tenancy, apiConfig, permissionScoped);
    if (objectName) {
      // The decision of the request's tenancy (#5375): shared caching only
      // when no member the read may return is tenant-scoped.
      const tenantScoped =
        cacheControl !== cachePolicy(tenancy, apiConfig, false) ||
        tenancy.route.scoped;
      warnIfSharedCacheNeutralized(
        objectName,
        apiConfig,
        tenantScoped,
        permissionScoped,
      );
      warnIfTenantScopedPublicRead(objectName, apiConfig, tenancy.route.scoped);
    }
    return cacheControl;
  }

  /**
   * Deterministic default ordering for a generated list page (#2367).
   *
   * The tiebreak follows the model's actual primary key. A class declaring
   * `@field({ primaryKey: true })` has no synthetic `id` column — schema
   * generation omits `id`/`slug`/`context` for custom-primary-key classes — so a
   * hard-coded `id ASC` would name a column that does not exist and fail every
   * unqualified list request for that model.
   *
   * The flag is read from both `_meta.primaryKey` and the top level: manifest
   * field definitions carry it under `_meta`, decorator option bags mirror some
   * flags at the top level.
   *
   * Deliberately reads only this object's own + inherited fields, NOT
   * `getFieldMapsForPublicPolicy()`. That helper unions the STI base and every
   * descendant because it answers a union question ("does any variant carry a
   * read-permission field?"). Used here it would let a *sibling's* primary key
   * become this object's tiebreak — and since STI variants share one table, the
   * query would still succeed while tie-breaking on a mostly-NULL sibling
   * column, silently defeating the total ordering this exists to provide.
   */
  private resolveDefaultListOrderBy(objectName: string | undefined): string[] {
    if (!objectName) return buildDefaultListOrderBy();
    const registered = ObjectRegistry.getClass(objectName);
    const className =
      registered?.qualifiedName ?? registered?.name ?? objectName;
    const fields =
      registered?.inheritedFields || ObjectRegistry.getFields(className);
    for (const [fieldName, def] of fields) {
      if (def?._meta?.primaryKey === true || def?.primaryKey === true) {
        return buildDefaultListOrderBy(fieldName);
      }
    }
    return buildDefaultListOrderBy();
  }

  private hasReadPermissionFields(objectName: string | undefined): boolean {
    if (!objectName) return false;
    for (const fields of this.getFieldMapsForPublicPolicy(objectName)) {
      for (const [, def] of fields) {
        if (
          typeof def?.readPermission === 'string' ||
          typeof def?._meta?.readPermission === 'string'
        ) {
          return true;
        }
      }
    }
    return false;
  }

  private getFieldMapsForPublicPolicy(
    objectName: string,
  ): Array<ReturnType<typeof ObjectRegistry.getFields>> {
    const registered = ObjectRegistry.getClass(objectName);
    const className =
      registered?.qualifiedName ?? registered?.name ?? objectName;
    const fieldMaps: Array<ReturnType<typeof ObjectRegistry.getFields>> = [
      registered?.inheritedFields || ObjectRegistry.getFields(className),
    ];
    const stiBase = ObjectRegistry.getSTIBase(className);
    if (stiBase) {
      fieldMaps.push(
        ObjectRegistry.getClass(stiBase)?.inheritedFields ||
          ObjectRegistry.getFields(stiBase),
      );
      for (const descendant of ObjectRegistry.getDescendants(stiBase)) {
        fieldMaps.push(
          ObjectRegistry.getClass(descendant)?.inheritedFields ||
            ObjectRegistry.getFields(descendant),
        );
      }
    }
    return fieldMaps;
  }

  /**
   * Compute the ETag v2 (#1765) for a generated read: the table's change-feed
   * version ({@link getTableVersion}) keyed by the request representation, so a
   * matching `If-None-Match` can short-circuit into a 304 BEFORE the collection
   * query runs. The representation folds in the active tenant for tenant-scoped
   * models so one tenant's cached ETag never satisfies another's read. When an
   * web-collection manifest hash is folded into the digest (#1764), so a
   * shape-only deploy busts every read validator. An explicit
   * `APIConfig.manifestHash` wins; otherwise the hash is computed from the
   * runtime registry on first use (#1862).
   */
  private async computeReadEtag(
    collection: SmrtCollection<SmrtObject>,
    req: Request,
    objectName: string | undefined,
  ): Promise<string> {
    const version = await getTableVersion(collection.db, collection.tableName);
    const representation = canonicalReadRepresentation(
      req,
      objectName ? etagDiscriminator(this.tenancyOf(req)) : undefined,
    );
    // Salt the ETag with the web-collection shape digest (#1764) so a
    // shape-only deploy busts every read validator. Runtime APIGenerator
    // deployments compute the hash from ObjectRegistry when no explicit override
    // is configured (#1862).
    return computeTableVersionEtag(
      version,
      representation,
      this.resolveManifestHash(),
    );
  }

  private resolveManifestHash(): string {
    if (this.config.manifestHash !== undefined) {
      return this.config.manifestHash;
    }
    const generation = getRegistryGeneration();
    if (this.manifestGeneration !== generation) {
      this.runtimeManifestHash = undefined;
      this.manifestGeneration = generation;
    }
    this.runtimeManifestHash ??= computeRuntimeWebManifestHash();
    return this.runtimeManifestHash;
  }

  /**
   * Create JSON response with proper headers
   */
  private createJsonResponse(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
      status,
      headers: {
        'Content-Type': 'application/json',
      },
    });
  }

  /**
   * Create error response
   */
  private createErrorResponse(status: number, message: string): Response {
    return new Response(JSON.stringify({ error: message }), {
      status,
      headers: {
        'Content-Type': 'application/json',
      },
    });
  }

  /**
   * The CORS posture this handler applies (#5195): the explicit allow-list
   * when `enableCors` is on, nothing otherwise. Resolution, preflight and
   * header sets live in `./cors`, shared with the generated SvelteKit routes.
   */
  private corsConfig(): CorsConfig | undefined {
    if (!this.config.enableCors) return undefined;
    return {
      allowedOrigins: this.config.allowedOrigins,
      allowCredentials: this.config.allowCredentials === true,
    };
  }

  /**
   * Create CORS preflight response
   */
  private createCorsResponse(req: Request): Response {
    return corsPreflightResponse(req, this.corsConfig());
  }

  /**
   * Add CORS headers to response
   */
  private addCorsHeaders(response: Response, req: Request): Response {
    return applyCorsHeaders(response, req, this.corsConfig());
  }

  /**
   * Resolve a URL/collection segment to a registered class via auto-discovery.
   *
   * The segment IS the canonical `collection` value from the manifest
   * (`RegisteredClass.collection`, e.g. `products` for `Product`) — the same
   * value the generated client, the SvelteKit route generator, and the registry
   * all derive. Match it VERBATIM; do not re-pluralize. The previous
   * implementation pluralized both the URL segment and the class name and
   * compared them, turning an already-plural client URL (`/products`) into
   * `productses`, so the generated client 404'd against auto-discovered routes
   * (#1794). Shared by the CRUD path and the `sync/apply` batch path so they can
   * never drift.
   *
   * @param segment - The URL/collection path segment (e.g. `products`).
   * @returns The matching registered class, or null if none matches.
   */
  private findClassByCollectionSegment(
    segment: string,
  ): RegisteredClass | null {
    const entry = this.collectionSegmentIndex().get(segment);
    if (!entry) return null;
    if (entry.error) throw entry.error;
    if (entry.models.size > 1) {
      throw ambiguousSegmentError(new Map([[segment, entry]]));
    }
    return entry.models.values().next().value ?? null;
  }
}
