/**
 * @happyvertical/smrt-web — browser client data runtime (#1761).
 *
 * A typed collection factory that materializes the manifest-generated web
 * collection definitions (`@happyvertical/smrt-virt-web`) as cached, reactive
 * collections over the generated SMRT REST surface.
 *
 * This package is the **engine-absorption boundary**: the client-data engine
 * (currently TanStack DB) is an implementation detail held entirely inside
 * this module. Its types never appear on the public API — collections are
 * handed back as the SMRT-owned {@link SmrtWebCollection}, and the shared cache
 * as the opaque {@link SmrtWebClient} — so the engine stays swappable without a
 * consumer-visible break. Consumers never import `@tanstack/*` directly.
 *
 * Framework-agnostic by construction: this entry imports no UI framework.
 * Svelte live-query bindings ship separately (see PRD #1755) so this core never
 * pulls the Svelte-only `@tanstack/svelte-db` export condition.
 *
 * Scope of this slice:
 * - stale-while-revalidate reads (a `staleTimeMs` window, background revalidation)
 * - concurrent-read dedup (one network request per in-flight collection load)
 * - optimistic create that persists through the generated REST surface and
 *   rolls back automatically when the server errors
 * - relationship-derived invalidation (#1761): a settled mutation invalidates
 *   the caches of the collections related to the mutated one, with the edges
 *   derived from the manifest (`definition.relationships`) — no hand-wired
 *   cache keys. Cross-collection reach requires a shared client from
 *   {@link createSmrtWebClient}; with a private client only the mutated
 *   collection refetches.
 * - hydration seeding (#1761): rows fetched server-side (a SvelteKit
 *   `+page.server.ts` load) seed the shared cache via
 *   {@link CreateSmrtCollectionOptions.initialData}, so the first client read
 *   serves them WITHOUT a duplicate first-render fetch.
 *
 * Deliberately NOT here yet (see PRD #1755): offline outbox, SSE invalidation,
 * persistence, version awareness.
 */

import { createCollection } from '@tanstack/db';
import { QueryClient } from '@tanstack/query-core';
import { queryCollectionOptions } from '@tanstack/query-db-collection';
import {
  type ApplicationData,
  type ApplicationDataOptions,
  type ApplicationDataScope,
  type CollectionLifetime,
  createApplicationDataOwner,
} from './application-data.js';
import type {
  SmrtWebCapability,
  SmrtWebCapabilityContext,
  SmrtWebMutationEnvelope,
} from './capability.js';
import { runWrapMutation } from './capability.js';
import {
  mutationTargetHydrators,
  persistedMutationResults,
} from './internal.js';
import {
  type ShellConnectionOptions,
  type ShellConnections,
  shellConnections,
} from './shell-connections.js';
import { isDenied } from './view-registry.js';

export {
  type ApplicationCollectionHydration,
  type ApplicationCollectionSeed,
  createApplicationCollectionSeed,
} from './application-collection.js';
// Re-export the capability seam (#1755) and the shared durable-store foundation
// through this single entry — the package ships one export subpath, so both are
// reachable as `@happyvertical/smrt-web`. Kept in their own modules so each is
// reviewable and testable on its own; surfaced here for consumers-to-be (the
// offline outbox #1762, persistence #1764, and live SSE invalidation
// #1763-client slices).
export type {
  ApplicationCollectionOptions,
  ApplicationData,
  ApplicationDataOptions,
  ApplicationDataScope,
  ApplicationPreload,
  ApplicationView,
  ApplicationViewHandle,
  ApplicationViewSeed,
  ApplicationViewState,
} from './application-data.js';
export { registerApplicationInspection } from './application-inspection.js';
export type { ApplicationLiveOptions } from './application-live.js';
export {
  createLocalApplicationData,
  type LocalApplicationIdentity,
  type LocalApplicationService,
} from './local-application-data.js';
export {
  viewSnapshotNamespace,
  wipeViewSnapshots,
} from './persistence/view-snapshots.js';
export {
  resolveShellCapabilities,
  type ShellCapabilities,
  type ShellConfiguration,
  type ShellPreset,
} from './shell-capabilities.js';
export type {
  ShellAdmission,
  ShellConnection,
  ShellConnectionOptions,
  ShellConnectionState,
  ShellConnections,
} from './shell-connections.js';
export {
  createShellOutbox,
  type ShellDraft,
  type ShellOutbox,
  type ShellOutboxOptions,
  type ShellOutboxScope,
  type ShellOutboxSummary,
} from './shell-outbox.js';
export {
  createShellServerDiscovery,
  type ShellServerOptions,
  type ShellServerPin,
} from './shell-server.js';
export type { ApplicationDataDiagnostics } from './view-diagnostics.js';
export { createApplicationViewSeed } from './view-registry.js';

/** Bind one application data owner at a time to a host-verified connection. */
export function createShellConnections(
  options: ShellConnectionOptions,
): ShellConnections {
  return shellConnections(options, createApplicationData);
}

export function createApplicationData(
  scope: ApplicationDataScope,
  options: ApplicationDataOptions = {},
): ApplicationData {
  const client = createSmrtWebClient();
  return createApplicationDataOwner(
    scope,
    {
      create: (definition, options, lifetime) =>
        createCollectionHandle(definition, { ...options, client }, lifetime),
      clear: () => resolveQueryClient(client).clear(),
      invalidate: (sources, recheck) => {
        if (sources) invalidateSmrtWebCollections(client, sources);
        else
          void resolveQueryClient(client).invalidateQueries(
            {},
            { cancelRefetch: !recheck },
          );
      },
    },
    {
      live: options.live,
      offline: options.offline,
      onDenied: options.onDenied,
    },
  );
}

export type {
  BearerAuthPauseReason,
  BearerFetch,
  BearerSignedOutEvent,
  BearerTokenProvider,
  CreateBearerFetchOptions,
} from './bearer-fetch.js';
export {
  BearerAuthPausedError,
  bearerErrorToOutboxResult,
  createBearerFetch,
  isBearerAuthPausedError,
  isSignedOutResponse,
} from './bearer-fetch.js';
export type {
  MutationSettleOutcome,
  SmrtWebCapability,
  SmrtWebCapabilityContext,
  SmrtWebMutationEnvelope,
  WrapMutationOutcome,
} from './capability.js';
export { runWrapMutation } from './capability.js';
// Canonical bounded data-query browser transport (#2444). This package stays
// dependency-free; its structural mirror is validated at the browser boundary.
export type {
  SmrtWebDataQueryFacetResult,
  SmrtWebDataQueryFilter,
  SmrtWebDataQueryFilterOperator,
  SmrtWebDataQueryRequest,
  SmrtWebDataQueryResult,
  SmrtWebDataQueryScalar,
  SmrtWebDataQueryTotal,
  SmrtWebDataQueryTransport,
} from './data-query.js';
export {
  executeSmrtWebDataQuery,
  MAX_SMRT_WEB_DATA_QUERY_CONTAINER_ITEMS,
  MAX_SMRT_WEB_DATA_QUERY_FACET_VALUES,
  MAX_SMRT_WEB_DATA_QUERY_FACETS,
  MAX_SMRT_WEB_DATA_QUERY_OFFSET,
  MAX_SMRT_WEB_DATA_QUERY_PAGE_LIMIT,
  MAX_SMRT_WEB_DATA_QUERY_RESULT_BYTES,
  MAX_SMRT_WEB_DATA_QUERY_ROWS,
  MAX_SMRT_WEB_DATA_QUERY_STRING_LENGTH,
  MAX_SMRT_WEB_DATA_QUERY_WARNINGS,
  normalizeSmrtWebDataQueryResult,
} from './data-query.js';
export type {
  SmrtWebDataSurfaceActionCommandRequest,
  SmrtWebDataSurfaceActionCommandTransportOptions,
  SmrtWebDataSurfaceActionRequest,
  SmrtWebDataSurfaceActionResult,
  SmrtWebDataSurfaceActionTransport,
  SmrtWebDataSurfaceIdentity,
  SmrtWebDataSurfaceJsonPrimitive,
  SmrtWebDataSurfaceJsonValue,
  SmrtWebDataSurfaceSelection,
} from './data-surface-actions.js';
export {
  classifySmrtWebDataSurfaceActionResult,
  dataSurfaceActionCommandTransport,
  executeSmrtWebDataSurfaceAction,
  MAX_SMRT_WEB_DATA_SURFACE_ACTION_CONTAINER_ITEMS,
  MAX_SMRT_WEB_DATA_SURFACE_ACTION_IDENTIFIER_LENGTH,
  MAX_SMRT_WEB_DATA_SURFACE_ACTION_JSON_DEPTH,
  MAX_SMRT_WEB_DATA_SURFACE_ACTION_RESULT_BYTES,
  normalizeSmrtWebDataSurfaceActionResult,
} from './data-surface-actions.js';
export type { DurableResource, DurableStoreKey } from './durable-store.js';
export {
  durableStoreNamespace,
  registerDurableResource,
  wipeDurableStore,
} from './durable-store.js';
// Shared-device sweep (#3234): enumerate namespaces by name and age out a
// namespace's queued items without mounting its queue or attaching a transport.
export type {
  PruneDurableNamespaceOptions,
  PruneDurableNamespaceResult,
} from './durable-store-sweep.js';
export {
  listDurableNamespaces,
  pruneDurableNamespace,
} from './durable-store-sweep.js';
// The durable offline outbox capability (#1762) — the first concrete capability
// over the seam above. A hand-rolled IndexedDB queue + Web Locks leader election
// (NOT @tanstack/offline-transactions, which would leak an engine type into the
// .d.ts and fail the boundary check). Surfaced here as the root barrel; no
// subpath. The public surface is engine-free by construction.
export type {
  OfflineCommandInput,
  OfflineCommandQueue,
  OfflineCommandQueueConfig,
  OfflineOutboxConfig,
  OutboxBackoff,
  OutboxCommand,
  OutboxCommandResult,
  OutboxCommandTransport,
  OutboxConflict,
  OutboxHandle,
  OutboxSnapshotItem,
  OutboxSyncState,
  SyncStateEvent,
} from './offline.js';
export {
  getOutboxHandle,
  offlineCommandQueue,
  offlineOutbox,
} from './offline.js';
// Durable persistence capability (#1764): an opted-in collection warm-starts
// from a durable IndexedDB snapshot on load, then revalidates in the background;
// namespace-keyed (api/tenant/identity/manifest hash) so a contract-changing
// deploy drops old caches and no user reads another's rows. Its own module for
// the same reason as the seam — reviewable/testable on its own (real
// fake-indexeddb + real engine). Engine-free public surface.
export type {
  PersistCollectionConfig,
  PersistDataSurfaceConfig,
  PersistedDataSurface,
} from './persistence.js';
export {
  DEFAULT_PERSIST_DEBOUNCE_MS,
  persistCollection,
  persistDataSurface,
} from './persistence.js';
export type {
  SmrtWebQuery,
  SmrtWebQueryLiveSubscription,
  SmrtWebQueryMode,
  SmrtWebQueryPage,
  SmrtWebQueryRunOptions,
  SmrtWebQueryState,
  SmrtWebQueryTransport,
} from './remote-query.js';
export { createSmrtWebQuery } from './remote-query.js';
// Live-updates subscriber (#1763-client): the ONE app-wide SSE `_events`
// subscriber (with `_changes` polling fallback) and the thin per-collection
// `liveInvalidation` capability that wires a collection's `ctx.invalidate()` to
// it. Its own module for the same reason as the seam above — reviewable and
// testable on its own (mock only EventSource + fetch).
export type {
  LiveInvalidationConfig,
  SmrtWebEventSource,
  SmrtWebEventSourceFactory,
  SmrtWebEventSubscriber,
  SmrtWebEventSubscriberConfig,
  SmrtWebSubscriberTransport,
} from './sse-client.js';
export {
  createSmrtWebEventSubscriber,
  liveInvalidation,
} from './sse-client.js';
// Version awareness (#1764): the framework-free `updateAvailable` primitive with
// two independent signals — `bundle` (fed by the smrt-svelte binding from
// SvelteKit's `updated` store) and `contract` (build-time-inject manifest-hash
// compare across loads). The reactive Svelte adapter ships in smrt-svelte.
export type {
  UpdateAvailableState,
  UpdateState,
  UpdateStateConfig,
} from './update-state.js';
export { createUpdateState } from './update-state.js';

// ---------------------------------------------------------------------------
// Generated definition contract (mirrors @happyvertical/smrt-virt-web)
// ---------------------------------------------------------------------------

/**
 * The field types core's web-collection emission actually produces —
 * relationship pseudo-columns (`oneToMany`/`manyToMany`) and STI `meta`
 * internals never reach an emitted definition. Textual mirror of core's
 * `WebFieldType` (this package is deliberately smrt-dependency-free, so it
 * cannot import the source type); the four co-managed sites are core's
 * runtime type, the ambient virt-web d.ts, the physical `@smrt/web` d.ts,
 * and this mirror.
 */
export type SmrtWebFieldType =
  | 'text'
  | 'decimal'
  | 'boolean'
  | 'integer'
  | 'datetime'
  | 'json'
  | 'foreignKey'
  | 'crossPackageRef';

/** Static `@field({ ui })` hints (#2046) — the field-policy rail seed. */
export interface SmrtWebFieldUIHints {
  basic?: boolean;
  group?: string;
  order?: number;
  locked?: boolean;
  /** Internal field: never on a generated screen. */
  hidden?: boolean;
  /** Presentation widget hint (#3599). */
  widget?: 'textarea' | 'currency' | 'email' | 'url' | 'phone';
}

/**
 * Field metadata emitted per column by the `@happyvertical/smrt-virt-web`
 * virtual module (generated from the package manifest).
 */
export interface SmrtWebFieldDefinition {
  /** Link edited by this virtual input; omitted when selecting a different existing record. */
  writeThrough?: string;
  type: SmrtWebFieldType;
  /** The server refuses writes to it; consumers exclude it from edit forms. */
  readonly?: boolean;
  required?: boolean;
  /** Whether the public field contract explicitly permits `null`. */
  nullable?: boolean;
  default?: unknown;
  /** The closed set of values a text or number field may hold. */
  enum?: readonly (string | number)[];
  /** Developer-authored `@field({ description })` (#2046) — end-user help seed. */
  description?: string;
  descriptionKey?: string | null;
  label?: string;
  labelKey?: string | null;
  /** Presentation only; canonical enum values and control roles are unchanged. */
  enumLabelKeys?: Readonly<Record<string, string | null>>;
  enumLabels?: Readonly<Record<string, string>>;
  /** Static `@field({ ui })` hints (#2046). */
  ui?: SmrtWebFieldUIHints;
}

/** The relationship kinds a generated web collection edge can describe. */
export type SmrtWebRelationshipKind =
  | 'foreignKey'
  | 'crossPackageRef'
  | 'oneToMany'
  | 'manyToMany';

/**
 * A manifest-derived edge from this collection to a sibling REST collection,
 * emitted by the `@happyvertical/smrt-virt-web` virtual module. When a mutation
 * on this collection settles, the caches of the collections named by these
 * edges are invalidated (relationship-derived invalidation, #1761), so a
 * dependent view refetches without any hand-wired cache key.
 *
 * SMRT-owned data — no client-engine (`@tanstack/*`) type appears here, so it
 * stays inside the engine-absorption boundary.
 */
export interface SmrtWebRelationship {
  /** The declaring field carrying the relationship (e.g. `groupId`, `items`). */
  field: string;
  /** The relationship kind, mirroring the manifest field type. */
  kind: SmrtWebRelationshipKind;
  /** REST collection name the edge resolves to (e.g. `ad_groups`). */
  relatedCollection: string;
}

/**
 * One generated collection definition: everything needed to construct a client
 * collection over the generated REST surface. The `_row` property is a phantom
 * type carrier threaded through codegen — it never exists at runtime, it only
 * lets factories infer the row type from a definition.
 */
/**
 * One WebMCP / MCP tool descriptor for a collection action (#1812). Emitted by
 * the core web-collections codegen as PLAIN DATA (this package has no smrt
 * dependency), shaped to match Chrome's `document.modelContext.registerTool`
 * input — see https://developer.chrome.com/docs/ai/webmcp. Consumed by
 * {@link registerWebMcpTools} in `./webmcp`.
 */
export interface WebToolDescriptor {
  /** The action this tool performs (`list` | `get` | … | a custom method name). */
  action: string;
  /** Tool id, `${className.toLowerCase()}_${action}` (e.g. `product_list`). */
  name: string;
  description: string;
  /** JSON Schema for the tool's arguments. */
  inputSchema: Record<string, unknown>;
  /** True for non-mutating reads → WebMCP `annotations.readOnlyHint`. */
  readOnly: boolean;
  /** Capability effect used by WebMCP exposure policy. */
  effect?: 'read' | 'write' | 'destructive';
  /** Whether repeating the tool with the same arguments is safe. */
  idempotent?: boolean;
  /** Whether the tool may interact outside the SMRT application. */
  openWorld?: boolean;
  /** Generated custom-route transport metadata. */
  route?: SmrtWebToolRouteDescriptor;
}

export interface SmrtWebToolRouteDescriptor {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  scope: 'item' | 'collection';
  /** Route segments below the collection endpoint; dynamic segments use `[x]`. */
  path: string[];
  /** Transport names rewritten by the tool schema (e.g. `actionId` → `id`). */
  parameterAliases?: Record<string, string>;
  /** The generated method accepts one `options` bag as its sole argument. */
  optionsBag?: boolean;
}

/**
 * Canonical data-only definition for one API-backed browser tool. Unlike a
 * collection definition, this does not imply that a list route or client cache
 * exists. Generated definitions carry explicit semantics; manual legacy
 * literals may omit them and register with fail-closed defaults.
 */
export interface WebMcpToolDefinition extends WebToolDescriptor {
  /** Stable definition identity is `(collection, action)`. */
  collection: string;
  /** Canonical qualified row-model identity. */
  objectRef: string;
  /** Row-model class used by the shared MCP tool vocabulary. */
  className: string;
  endpoint: string;
  idField: string;
  idType: 'uuid' | 'text';
  /** Complete generated route metadata, including CRUD actions. */
  route: SmrtWebToolRouteDescriptor;
  /** Cache-invalidation edges for materialized sibling collections. */
  relationships: SmrtWebRelationship[];
}

/** Reserved GET query marker for preserving an options bag's nullish value. */
const CUSTOM_OPTIONS_QUERY_MARKER = '__smrt_options';

export interface SmrtWebCollectionDefinition<TData extends object = object> {
  /** REST collection name (e.g. `products`). */
  name: string;
  /**
   * Canonical qualified model identity (e.g.
   * `@happyvertical/smrt-products:Product`). Generated definitions always
   * provide it; optional here for source compatibility with manual literals
   * authored before policy-aware web collections.
   */
  objectRef?: string;
  /** Source class name (e.g. `Product`). */
  className: string;
  /** Path under the API base path (e.g. `/products`). */
  endpoint: string;
  /** Primary key field name (`id` for SmrtObject). */
  idField: string;
  /** Owning model's resolved display-label field for names and remote pickers. */
  displayLabelField?: string;
  /** Owning package default list fields, after the human display label. */
  listFields?: string[];
  /** One-hop display declaration; the server supplies the computed value. */
  displayLabelProjection?: {
    via: string;
    field: string;
    fallback: string;
    fallbackKey?: string;
  };
  /** CRUD + custom actions exposed by the api decorator config. */
  actions: string[];
  /**
   * WebMCP/MCP tool descriptors for the exposed actions (#1812). Optional so
   * hand-built definitions (older codegen, tests) still satisfy the type; a
   * missing value means "no WebMCP tools to register".
   */
  toolDescriptors?: WebToolDescriptor[];
  /** Persisted field metadata keyed by field name. */
  fields: Record<string, SmrtWebFieldDefinition>;
  /**
   * Manifest-derived relationship edges to sibling REST collections. Drives
   * relationship-derived cache invalidation: a settled mutation on this
   * collection invalidates the caches of the collections these edges name.
   * Optional so hand-built definitions (older codegen, tests) still satisfy the
   * type; a missing value means "no derived edges".
   */
  relationships?: SmrtWebRelationship[];
  /** Phantom row-type carrier — never present at runtime. */
  _row?: TData;
}

// ---------------------------------------------------------------------------
// Fetcher contract + payload normalization
// ---------------------------------------------------------------------------

/**
 * The per-collection CRUD surface of the generated REST client
 * (`createClient(basePath).<collection>` from `@happyvertical/smrt-virt-client`).
 *
 * Return types are `unknown` on purpose: generated fetchers resolve with
 * whatever the server sent, so this package normalizes and validates payloads
 * centrally — see {@link unwrapListResult} / {@link unwrapItemResult}.
 */
/** Explicit opt-in to request-local presentation provenance on read results. */
export interface SmrtReadPresentationOptions {
  presentation?: 'displayLabel';
}

/** Item IDs are caller-encoded URL path segments, as in the generated REST client. */
export interface SmrtCrudFetchers {
  list(params?: Record<string, unknown>): Promise<unknown>;
  get?(id: string, params?: SmrtReadPresentationOptions): Promise<unknown>;
  /** Attest that this exact opt-in read result came from the canonical projection transport. */
  hasDisplayLabelPresentation?(result: unknown): boolean;
  create(data: Record<string, unknown>): Promise<unknown>;
  update?(id: string, data: Record<string, unknown>): Promise<unknown>;
  delete?(id: string): Promise<unknown>;
  /** Invoke a generated custom action route. */
  custom?(
    action: string,
    args: Record<string, unknown>,
    route?: SmrtWebToolRouteDescriptor,
  ): Promise<unknown>;
}

/**
 * Raised when a generated-client call resolved with an error payload
 * (`{ error: string }` from the generated REST routes) or an unexpected shape.
 * Thrown inside a mutation handler, this triggers the automatic rollback of
 * optimistic state. HTTP 5xx failures retain only a validated request reference; server detail
 * is never retained because it may contain internal data.
 */
export class SmrtWebRequestError extends Error {
  readonly payload: unknown;
  readonly status?: number;
  readonly code?: string;
  readonly requestId?: string;
  readonly publicMessage?: string;

  constructor(
    message: string,
    payload?: unknown,
    status?: number,
    code?: string,
    requestId?: string,
    publicMessage?: string,
  ) {
    super(message);
    this.name = 'SmrtWebRequestError';
    this.payload = payload;
    if (status !== undefined) this.status = status;
    if (code !== undefined) this.code = code;
    if (requestId !== undefined) this.requestId = requestId;
    if (publicMessage !== undefined) this.publicMessage = publicMessage;
  }
}

function getWebErrorDetail(payload: unknown): {
  message?: string;
  code?: string;
} {
  if (!payload || typeof payload !== 'object') return {};
  const error = (payload as Record<string, unknown>).error;
  if (typeof error === 'string') return { message: error };
  if (!error || typeof error !== 'object' || Array.isArray(error)) return {};
  const failure = error as Record<string, unknown>;
  return {
    message: typeof failure.message === 'string' ? failure.message : undefined,
    code: typeof failure.code === 'string' ? failure.code : undefined,
  };
}

function createHttpRequestError(
  collectionName: string,
  status: number,
  payload?: unknown,
): SmrtWebRequestError {
  // 5xx response bodies often expose exception messages, stack traces, or
  // upstream diagnostic payloads. The browser only gets a generic failure.
  if (status >= 500) {
    const candidate =
      payload && typeof payload === 'object'
        ? (payload as Record<string, unknown>).requestId
        : undefined;
    const requestId =
      typeof candidate === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        candidate,
      )
        ? candidate
        : undefined;
    return new SmrtWebRequestError(
      `[smrt-web] ${collectionName} request failed: server error`,
      undefined,
      status,
      undefined,
      requestId,
    );
  }
  const detail = getWebErrorDetail(payload);
  return new SmrtWebRequestError(
    `[smrt-web] ${collectionName} request failed: ${detail.message ?? `HTTP ${status}`}`,
    payload,
    status,
    detail.code,
    undefined,
    detail.code ? detail.message : undefined,
  );
}

/** A row as stored in the client collection: the DTO plus a required key. */
export type SmrtWebRow<TData extends object> = TData & { id: string };

/**
 * Normalize a generated-client list result to an array of rows.
 *
 * The generated REST list routes return `{ items, count, limit, offset }`
 * (see the SvelteKit route generator in `@happyvertical/smrt-core`); a bare JSON
 * array and the `{ data: [...] }` ApiResponse envelope (e.g. a mock client) are
 * also accepted. `{ error }` payloads are surfaced as failures; any other shape
 * throws.
 */
export function unwrapListResult(
  result: unknown,
  collectionName: string,
): Array<Record<string, unknown>> {
  throwIfSmrtWebError(result, `list(${collectionName})`);
  if (Array.isArray(result)) {
    return result as Array<Record<string, unknown>>;
  }
  if (result && typeof result === 'object') {
    const record = result as Record<string, unknown>;
    if (Array.isArray(record.items)) {
      return record.items as Array<Record<string, unknown>>;
    }
    if (Array.isArray(record.data)) {
      return record.data as Array<Record<string, unknown>>;
    }
  }
  throw new SmrtWebRequestError(
    `[smrt-web] list(${collectionName}) returned an unexpected payload shape`,
    result,
  );
}

/**
 * Normalize a generated-client item result (create/update) to a row.
 * `{ error }` payloads become failures — inside mutation handlers this is what
 * makes optimistic state roll back.
 */
export function unwrapItemResult(
  result: unknown,
  context: string,
): Record<string, unknown> {
  throwIfSmrtWebError(result, context);
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const record = result as Record<string, unknown>;
    if (
      record.data &&
      typeof record.data === 'object' &&
      !Array.isArray(record.data)
    ) {
      return record.data as Record<string, unknown>;
    }
    return record;
  }
  throw new SmrtWebRequestError(
    `[smrt-web] ${context} returned an unexpected payload shape`,
    result,
  );
}

/** Reject generated REST error envelopes while preserving opaque successes. */
export function throwIfSmrtWebError(result: unknown, context: string): unknown {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return result;
  }
  const error = (result as Record<string, unknown>).error;
  if (typeof error === 'string') {
    throw new SmrtWebRequestError(
      `[smrt-web] ${context} failed: ${error}`,
      result,
    );
  }
  if (!error || typeof error !== 'object' || Array.isArray(error))
    return result;
  const failure = error as Record<string, unknown>;
  if (
    failure.ok !== false ||
    typeof failure.code !== 'string' ||
    typeof failure.message !== 'string'
  ) {
    return result;
  }
  const status =
    typeof failure.status === 'number' &&
    Number.isInteger(failure.status) &&
    failure.status >= 400 &&
    failure.status <= 599
      ? failure.status
      : undefined;
  if (status !== undefined && status >= 500) {
    throw new SmrtWebRequestError(
      `[smrt-web] ${context} failed: server error`,
      undefined,
      status,
    );
  }
  throw new SmrtWebRequestError(
    `[smrt-web] ${context} failed: ${failure.message}`,
    result,
    status,
    failure.code,
  );
}

/** SMRT WHERE operator → the generated REST route's `field[op]=value` token. */
const SMRT_TO_REST_OPERATOR: Record<string, string> = {
  '>': 'gt',
  '>=': 'gte',
  '<': 'lt',
  '<=': 'lte',
  '!=': 'ne',
  in: 'in',
  like: 'like',
};

/**
 * Serialize `list` query params into the query string the generated REST list
 * route parses (`handleList` in `core/src/generators/rest.ts`): `limit`,
 * `offset`, `orderBy` as scalars, and `where` entries as `field=value`
 * (equality) or `field[op]=value` for a `{ op, value }` condition (`in` joins an
 * array with commas). Called with no params (the collection runtime's argument-
 * free `list()`) it returns `''`, so the bare-URL behavior is unchanged.
 */
function wantsDisplayLabelPresentation(params: unknown): boolean {
  return (
    typeof params === 'object' &&
    params !== null &&
    !Array.isArray(params) &&
    Object.hasOwn(params, 'presentation') &&
    (params as Record<string, unknown>).presentation === 'displayLabel'
  );
}

export function buildListQuery(params?: Record<string, unknown>): string {
  if (!params) return '';
  const search = new URLSearchParams();
  const { limit, offset, orderBy, where } = params;
  if (limit !== undefined) search.set('limit', String(limit));
  if (offset !== undefined) search.set('offset', String(offset));
  if (orderBy !== undefined) {
    search.set(
      'orderBy',
      Array.isArray(orderBy) ? orderBy.join(', ') : String(orderBy),
    );
  }
  if (where && typeof where === 'object') {
    for (const [field, condition] of Object.entries(
      where as Record<string, unknown>,
    )) {
      if (
        condition &&
        typeof condition === 'object' &&
        !Array.isArray(condition) &&
        'op' in condition &&
        'value' in condition
      ) {
        const { op, value } = condition as { op: string; value: unknown };
        const restOp = SMRT_TO_REST_OPERATOR[op];
        const token = Array.isArray(value) ? value.join(',') : String(value);
        search.set(restOp ? `${field}[${restOp}]` : field, token);
      } else if (condition !== undefined && condition !== null) {
        search.set(field, String(condition));
      }
    }
  }
  // This previously unsupported namespace is reserved for the explicit opt-in.
  // An ordinary domain field named presentation remains a normal where filter.
  search.delete('smrt[presentation]');
  if (wantsDisplayLabelPresentation(params))
    search.set('smrt[presentation]', 'displayLabel');
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Build CRUD fetchers from a generated collection definition — the same URL
 * scheme and payload handling as the generated REST client
 * (`basePath + endpoint`), with one improvement: HTTP error statuses reject
 * instead of resolving with them. Typed/legacy 4xx detail is retained; 5xx
 * failures retain only a validated request reference and stay payload-free.
 */
export function createDefinitionFetchers(
  definition: Pick<SmrtWebCollectionDefinition<object>, 'name' | 'endpoint'>,
  basePath = '/api/v1',
  fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init),
): SmrtCrudFetchers {
  const collectionUrl = `${basePath}${definition.endpoint}`;
  const headers = { 'Content-Type': 'application/json' };
  const projectedResults = new WeakSet<object>();

  const parse = async (
    response: Response,
    requestedPresentation = false,
  ): Promise<unknown> => {
    if (!response.ok) {
      const payload: unknown = await response.json().catch(() => null);
      throw createHttpRequestError(definition.name, response.status, payload);
    }
    const result: unknown = await response.json().catch(() => null);
    // The wire header mirrors core's conditional read contract. Domain JSON
    // and ordinary/custom requests cannot establish provenance.
    if (
      requestedPresentation &&
      response.headers.get('SMRT-Presentation') === 'display-label-v1' &&
      typeof result === 'object' &&
      result !== null
    )
      projectedResults.add(result);
    return result;
  };

  return {
    list: async (params) =>
      parse(
        await fetchFn(`${collectionUrl}${buildListQuery(params)}`, { headers }),
        wantsDisplayLabelPresentation(params),
      ),
    get: async (id, params) => {
      const requestedPresentation = wantsDisplayLabelPresentation(params);
      const query = requestedPresentation
        ? buildListQuery({ presentation: 'displayLabel' })
        : '';
      return parse(
        await fetchFn(`${collectionUrl}/${id}${query}`, { headers }),
        requestedPresentation,
      );
    },
    hasDisplayLabelPresentation: (result) =>
      typeof result === 'object' &&
      result !== null &&
      projectedResults.has(result),
    create: async (data) =>
      parse(
        await fetchFn(collectionUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(data),
        }),
      ),
    update: async (id, data) =>
      parse(
        await fetchFn(`${collectionUrl}/${id}`, {
          method: 'PUT',
          headers,
          body: JSON.stringify(data),
        }),
      ),
    delete: async (id) => {
      const response = await fetchFn(`${collectionUrl}/${id}`, {
        method: 'DELETE',
        headers,
      });
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        throw createHttpRequestError(definition.name, response.status, payload);
      }
      return true;
    },
    custom: async (action, args, route) => {
      const customRoute = route ?? {
        method: 'POST' as const,
        scope:
          typeof args.id === 'string'
            ? ('item' as const)
            : ('collection' as const),
        path: [action],
      };
      // A generated method with one `options` parameter receives that object
      // directly on the server. Keep receiver/path arguments outside the
      // transport body and unwrap the WebMCP schema's `{ options: ... }` bag.
      const optionsBag = customRoute.optionsBag === true;
      const optionsValue = optionsBag ? args.options : undefined;
      const transportArgs =
        optionsBag && optionsValue !== null && typeof optionsValue === 'object'
          ? (optionsValue as Record<string, unknown>)
          : args;
      const pathArgs = new Set(
        customRoute.path
          .filter((segment) => /^\[[^\]]+\]$/.test(segment))
          .map((segment) => segment.slice(1, -1)),
      );
      const parameterAliases = customRoute.parameterAliases ?? {};
      const inputNameFor = (parameterName: string): string =>
        Object.entries(parameterAliases).find(
          ([, originalName]) => originalName === parameterName,
        )?.[0] ?? parameterName;
      const valueForPath = (parameterName: string): unknown => {
        const inputName = inputNameFor(parameterName);
        return args[inputName] ?? args[parameterName];
      };
      const id = customRoute.scope === 'item' ? args.id : undefined;
      if (customRoute.scope === 'item' && typeof id !== 'string') {
        throw new Error(
          `${definition.name} custom action '${action}' requires an id`,
        );
      }
      for (const name of pathArgs) {
        if (valueForPath(name) === undefined || valueForPath(name) === null) {
          throw new Error(
            `${definition.name} custom action '${action}' requires '${name}'`,
          );
        }
      }
      const consumedInputs = new Set(
        [...pathArgs].map((name) => inputNameFor(name)),
      );
      const aliasedInputs = new Set(Object.keys(parameterAliases));
      const body: unknown = optionsBag
        ? optionsValue
        : Object.fromEntries(
            Object.entries(transportArgs).filter(
              ([key]) =>
                key !== 'id' &&
                !pathArgs.has(key) &&
                !consumedInputs.has(key) &&
                !aliasedInputs.has(key),
            ),
          );
      if (!optionsBag) {
        for (const [inputName, originalName] of Object.entries(
          parameterAliases,
        )) {
          if (
            !consumedInputs.has(inputName) &&
            transportArgs[inputName] !== undefined &&
            originalName !== 'id'
          ) {
            (body as Record<string, unknown>)[originalName] =
              transportArgs[inputName];
          }
        }
      }
      const idAlias = Object.entries(parameterAliases).find(
        ([, originalName]) => originalName === 'id',
      )?.[0];
      if (
        !optionsBag &&
        idAlias &&
        !consumedInputs.has(idAlias) &&
        transportArgs[idAlias] !== undefined
      ) {
        (body as Record<string, unknown>).id = transportArgs[idAlias];
      }
      const segments = [
        collectionUrl,
        ...(customRoute.scope === 'item'
          ? [encodeURIComponent(String(id))]
          : []),
        ...customRoute.path.map((segment) =>
          /^\[[^\]]+\]$/.test(segment)
            ? encodeURIComponent(
                String(valueForPath(segment.slice(1, -1)) ?? ''),
              )
            : segment,
        ),
      ];
      const requestPath = `${segments.join('/')}`;
      const init: RequestInit = { method: customRoute.method, headers };
      if (customRoute.method !== 'GET') {
        init.body = JSON.stringify(body);
      } else {
        const queryParams = new URLSearchParams();
        if (optionsBag) {
          if (optionsValue === undefined && pathArgs.size === 0) {
            queryParams.set(CUSTOM_OPTIONS_QUERY_MARKER, 'undefined');
          } else if (optionsValue === null && pathArgs.size === 0) {
            queryParams.set(CUSTOM_OPTIONS_QUERY_MARKER, 'null');
          } else {
            const queryBody =
              optionsValue !== null &&
              typeof optionsValue === 'object' &&
              !Array.isArray(optionsValue)
                ? (optionsValue as Record<string, unknown>)
                : {};
            const entries = Object.entries(queryBody).filter(
              ([, value]) => value !== undefined && value !== null,
            );
            for (const [key, value] of entries) {
              queryParams.set(
                key,
                typeof value === 'object'
                  ? JSON.stringify(value)
                  : String(value),
              );
            }
            if (entries.length === 0 && pathArgs.size === 0) {
              queryParams.set(CUSTOM_OPTIONS_QUERY_MARKER, 'object');
            }
          }
        } else {
          const queryBody =
            body !== null && typeof body === 'object' && !Array.isArray(body)
              ? (body as Record<string, unknown>)
              : {};
          for (const [key, value] of Object.entries(queryBody)) {
            if (value === undefined || value === null) continue;
            queryParams.set(
              key,
              typeof value === 'object' ? JSON.stringify(value) : String(value),
            );
          }
        }
        const query = queryParams.toString()
          ? `?${queryParams.toString()}`
          : '';
        return parse(await fetchFn(`${requestPath}${query}`, { ...init }));
      }
      return parse(await fetchFn(requestPath, init));
    },
  };
}

/**
 * Generate a client-local id for optimistic inserts. The generated REST layer
 * strips client-supplied ids on create (mass-assignment guard #1540), so this
 * id only identifies the optimistic row until the post-persist refetch swaps in
 * the server-assigned row.
 */
export function newLocalId(): string {
  const cryptoRef = globalThis.crypto as Crypto | undefined;
  if (cryptoRef?.randomUUID) {
    return cryptoRef.randomUUID();
  }
  return `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// ---------------------------------------------------------------------------
// Engine-absorbing public surface (no @tanstack/* types leak past here)
// ---------------------------------------------------------------------------

/**
 * Opaque handle to the shared client cache / request-dedup layer. Create one
 * with {@link createSmrtWebClient} and pass the SAME instance to every
 * collection that should share a cache and deduplicate in-flight requests.
 *
 * The engine (currently a TanStack Query client) is intentionally hidden behind
 * this brand so it stays swappable — do not depend on its concrete shape.
 */
export interface SmrtWebClient {
  /** Phantom brand — this handle wraps the hidden client-cache engine. */
  readonly __smrtWebClient: 'SmrtWebClient';
}

/**
 * Engine-side shape of a {@link SmrtWebClient}. Never exported, so the engine
 * type never reaches the public surface. Extends the public brand so the value
 * created here carries the brand at runtime (enabling the validation below).
 */
interface SmrtWebClientEngine extends SmrtWebClient {
  readonly queryClient: QueryClient;
}

const smrtWebClientHandles = new WeakSet<object>();

/**
 * Create a shared client-cache handle. Pass the returned handle as
 * {@link CreateSmrtCollectionOptions.client} to every collection that should
 * share a cache and deduplicate requests app-wide.
 */
export function createSmrtWebClient(): SmrtWebClient {
  const engine: SmrtWebClientEngine = {
    __smrtWebClient: 'SmrtWebClient',
    queryClient: new QueryClient(),
  };
  smrtWebClientHandles.add(engine);
  return engine;
}

function resolveQueryClient(client?: SmrtWebClient): QueryClient {
  if (!client) return new QueryClient();
  const engine = client as Partial<SmrtWebClientEngine>;
  if (
    !smrtWebClientHandles.has(engine as object) ||
    engine.__smrtWebClient !== 'SmrtWebClient' ||
    !engine.queryClient
  ) {
    throw new SmrtWebRequestError(
      '[smrt-web] options.client must be a handle from createSmrtWebClient()',
    );
  }
  return engine.queryClient;
}

/** Validate that an opaque cache handle came from {@link createSmrtWebClient}. */
export function validateSmrtWebClient(client: SmrtWebClient): void {
  resolveQueryClient(client);
}

/** Invalidate cached queries whose final key segment names a collection. */
function invalidateCollectionQueries(
  queryClient: QueryClient,
  collectionNames: ReadonlySet<string>,
): void {
  if (collectionNames.size === 0) return;
  void queryClient.invalidateQueries({
    predicate: (query) => {
      const key = query.queryKey;
      if (!Array.isArray(key) || key.length === 0) return false;
      const collectionSegment = key[key.length - 1];
      return (
        typeof collectionSegment === 'string' &&
        collectionNames.has(collectionSegment)
      );
    },
  });
}

/**
 * Invalidate materialized collection caches through the opaque SMRT client.
 *
 * This is the public cache-coherence seam for transports that execute a write
 * without constructing a {@link SmrtWebCollection} (for example, a tool-only
 * WebMCP definition). Matching is by collection name across every scope on the
 * shared client, mirroring settled collection mutations: over-invalidation is
 * safe, while leaving a related page cache stale is not.
 */
export function invalidateSmrtWebCollections(
  client: SmrtWebClient,
  collectionNames: readonly string[],
): void {
  const queryClient = resolveQueryClient(client);
  invalidateCollectionQueries(queryClient, new Set(collectionNames));
}

/**
 * Project an engine row to a plain public DTO. The client-data engine decorates
 * stored rows with enumerable virtual props (`$synced`/`$origin`/`$key`/
 * `$collectionId`) that would otherwise cross the SMRT boundary through spread
 * or JSON serialization. The `$` prefix is reserved for the engine; SMRT
 * columns never begin with it.
 */
function toPlainRow<TData extends object>(row: unknown): SmrtWebRow<TData> {
  const plain: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
    if (key.charCodeAt(0) !== 36 /* '$' */) plain[key] = value;
  }
  return plain as SmrtWebRow<TData>;
}

/** Project the row values carried by a change notification to plain DTOs. */
function projectChanges(changes: unknown): unknown {
  if (!Array.isArray(changes)) return changes;
  return changes.map((change) => {
    if (!change || typeof change !== 'object') return change;
    const record = change as Record<string, unknown>;
    const projected: Record<string, unknown> = { ...record };
    if (record.value && typeof record.value === 'object') {
      projected.value = toPlainRow(record.value);
    }
    if (record.previousValue && typeof record.previousValue === 'object') {
      projected.previousValue = toPlainRow(record.previousValue);
    }
    return projected;
  });
}

/** Keep engine settlement behind the stable SMRT transaction surface. */
function adaptTransaction(transaction: {
  when(state: 'settled'): Promise<unknown>;
}): SmrtWebTransaction {
  const promise = transaction.when('settled');
  // Reactive-only callers may never await this promise. Mark it handled while
  // retaining the original rejection for callers that do await it.
  void promise.catch(() => {});
  return { isPersisted: { promise } };
}

/**
 * A pending optimistic mutation. Await {@link isPersisted} to observe the
 * server outcome: it resolves once the write has been persisted through the
 * REST surface, and rejects (rolling the optimistic state back) on error.
 */
export interface SmrtWebTransaction {
  readonly isPersisted: { readonly promise: Promise<unknown> };
}

/** A change-subscription handle. Call {@link unsubscribe} to detach. */
export interface SmrtWebSubscription {
  unsubscribe(): void;
}

/**
 * A live, cached collection of plain-DTO rows — the SMRT-owned public contract
 * over the client-data engine. Exposes only the committed surface; the engine's
 * own type is never named here so it stays swappable.
 */
export interface SmrtWebCollection<TData extends object> {
  /**
   * All rows currently in the collection (plain DTOs), in the order of the
   * latest list result — the server's sort. Rows the list has not returned
   * (optimistic inserts) follow in insertion order.
   */
  readonly toArray: ReadonlyArray<SmrtWebRow<TData>>;
  /** Number of rows currently in the collection. */
  readonly size: number;
  /** True when a row with `key` is present. */
  has(key: string): boolean;
  /** The row with `key`, or `undefined`. */
  get(key: string): SmrtWebRow<TData> | undefined;
  /** Resolve once the first load has completed. */
  preload(): Promise<void>;
  /** Tear down subscriptions and cached state. */
  cleanup(): Promise<void>;
  /** Subscribe to change notifications; returns a detach handle. */
  subscribeChanges(callback: (changes: unknown) => void): SmrtWebSubscription;
  /**
   * Optimistically insert a row and persist it through the create fetcher. The
   * row is visible synchronously; the returned transaction settles on the
   * server outcome (see {@link SmrtWebTransaction}).
   */
  insert(row: SmrtWebRow<TData>): SmrtWebTransaction;
  /** Optimistically update a row and persist it through the REST surface. */
  update(
    key: string,
    changes: Omit<Partial<SmrtWebRow<TData>>, 'id'>,
  ): SmrtWebTransaction;
  /** Optimistically delete a row and persist it through the REST surface. */
  delete(key: string): SmrtWebTransaction;
  /** Execute a custom action and invalidate this collection's related caches. */
  action(
    action: string,
    args: Record<string, unknown>,
    route?: SmrtWebToolRouteDescriptor,
  ): Promise<unknown>;
}

/** Extract a row's server revision timestamp for sync/apply conflict guards. */
function getBaseUpdatedAt(row: unknown): string | undefined {
  if (!row || typeof row !== 'object') return undefined;
  const record = row as Record<string, unknown>;
  const value = record.updatedAt ?? record.updated_at;
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  return undefined;
}

/**
 * Options for {@link createSmrtCollection}. Generic in the collection's row
 * type `TData` so {@link initialData} is checked against the same DTO the
 * collection stores; every other option is row-type-agnostic, so the parameter
 * defaults to `object` and can be omitted at call sites that pass no seed.
 */
export interface CreateSmrtCollectionOptions<TData extends object = object> {
  /**
   * Generated REST client surface for this collection, e.g.
   * `createClient('/api/v1').products` from the virt-client module. When
   * omitted, fetchers are derived from the definition's endpoint and `basePath`
   * with the same URL scheme and payload shapes the generated client uses.
   */
  fetchers?: SmrtCrudFetchers;
  /** API base path for definition-derived fetchers (default `/api/v1`). */
  basePath?: string;
  /** Fetch implementation override (tests, SSR). Defaults to global fetch. */
  fetchFn?: typeof fetch;
  /**
   * Shared cache handle from {@link createSmrtWebClient}. Pass one app-wide
   * instance so collections share a cache and deduplicate requests; a private
   * cache is created when omitted.
   */
  client?: SmrtWebClient;
  /**
   * Cache namespace for this collection's reads. Fold a backend / tenant /
   * preview discriminator in here when the SAME generated collection is
   * materialized against DIFFERENT backends while sharing one {@link client} —
   * without it those reads share a cache key and could serve one backend's rows
   * for the other for the whole `staleTimeMs` window. Omit for the common
   * single-backend case.
   */
  scope?: string;
  /**
   * Stale-while-revalidate window in milliseconds (default 30s): reads within
   * the window are served from the local collection without a network request;
   * the first read after it revalidates in the background.
   */
  staleTimeMs?: number;
  /** Retry failed loads (default false: fail fast, surface errors). */
  retry?: boolean;
  /**
   * Rows to seed this collection's cache with, before its first read — the
   * hydration path for server-rendered data (#1761). Fetch rows in a SvelteKit
   * `+page.server.ts` load, pass them here on the client, and the first read
   * serves them from cache WITHOUT a duplicate first-render network request
   * (SMRT-owned type, so no engine type appears on the option).
   *
   * The seed is written to the cache with a fresh timestamp, so it counts as
   * fresh for `staleTimeMs`: with the default window the first read does not
   * fetch, and the collection revalidates in the background only once the window
   * elapses (or immediately if `staleTimeMs` is 0). Seed the SAME rows the
   * server serialized so the pre- and post-hydration renders match.
   *
   * Seeds the SAME cache key the reads use — so with a shared {@link client},
   * fold the backend / tenant discriminator into {@link scope} to match, exactly
   * as reads do; otherwise one backend's seed would serve the other for the
   * `staleTimeMs` window.
   */
  initialData?: SmrtWebRow<TData>[];
  /**
   * Capability plug-ins hooking the collection lifecycle (#1755) — the seam
   * that lets the offline outbox (#1762), persistence (#1764), and live SSE
   * invalidation (#1763-client) slices each live in their own module instead of
   * contending on this factory. Capabilities run in array order at six fixed
   * points (see {@link SmrtWebCapability}). Additive and defaulting to none: an
   * undefined or empty array is byte-for-byte the collection of today (the
   * no-op guarantee), so this ships zero concrete capabilities by design.
   */
  capabilities?: SmrtWebCapability<TData>[];
}

/**
 * Registry mapping a public collection handle to its underlying engine
 * collection. Keyed weakly so a handle and its engine collection are collected
 * together. Read only through {@link getEngineCollection}.
 */
const engineCollections = new WeakMap<object, unknown>();

/**
 * Retrieve the underlying engine collection backing a handle — an advanced
 * bridge for trusted framework bindings (e.g. the smrt-svelte live-query
 * binding), which must feed the engine collection to the query builder. Returns
 * `unknown` so no engine type crosses the boundary; callers cast. Throws for a
 * handle not produced by {@link createSmrtCollection}. Not needed for normal
 * use.
 */
export function getEngineCollection<TData extends object>(
  handle: SmrtWebCollection<TData>,
): unknown {
  const engine = engineCollections.get(handle);
  if (engine === undefined) {
    throw new SmrtWebRequestError(
      '[smrt-web] getEngineCollection: not a smrt-web collection handle',
    );
  }
  return engine;
}

/**
 * Report a capability hook that threw or rejected, without letting it break the
 * collection (#1755). Capability hooks are third-party plug-ins; one misbehaving
 * hook must not reject a successful mutation, abort construction, or wedge
 * `cleanup()`. smrt-web has no logger dependency (TanStack-only), so this uses
 * `console.warn` — a swallowed diagnostic, matching the package's fail-loud-in-
 * the-console style.
 */
function warnCapability(
  capability: { name: string },
  hook: string,
  error: unknown,
): void {
  // biome-ignore lint/suspicious/noConsole: smrt-web has no logger dep (TanStack-only); a swallowed capability fault is surfaced via console.warn by design (#1755)
  console.warn(
    `[smrt-web] capability "${capability.name}" ${hook} threw; ignoring`,
    error,
  );
}

/**
 * Create a typed client collection over a generated SMRT collection definition
 * and the matching generated REST client fetchers.
 *
 * Reads: stale-while-revalidate. The first subscriber triggers a fetch;
 * re-subscribing within `staleTimeMs` serves local data with no request. N
 * concurrent identical reads coalesce into one network request.
 *
 * Writes: `collection.insert({ ...data, id: newLocalId() })` applies instantly,
 * persists through `fetchers.create()` (the temp id is stripped — the server
 * assigns the real one), then refetches to reconcile. A failed create rejects
 * the transaction and the optimistic row rolls back automatically.
 *
 * Relationship-derived invalidation: once a create/update/delete has persisted,
 * the query caches of this collection AND the collections named by
 * `definition.relationships` (manifest-derived edges) are invalidated, so
 * dependent views refetch. Reaching OTHER collections requires them to share
 * this collection's `client` (see {@link createSmrtWebClient}); with a private
 * client only this collection refetches.
 *
 * Hydration seeding: pass rows fetched server-side as
 * {@link CreateSmrtCollectionOptions.initialData} and the collection's first
 * read is served from them with NO network request (until `staleTimeMs`
 * elapses) — the SvelteKit `+page.server.ts` → hydrate path.
 */
export function createSmrtCollection<TData extends object>(
  definition: SmrtWebCollectionDefinition<TData>,
  options: CreateSmrtCollectionOptions<TData>,
): SmrtWebCollection<TData> {
  return createCollectionHandle(definition, options);
}

function createCollectionHandle<TData extends object>(
  definition: SmrtWebCollectionDefinition<TData>,
  options: CreateSmrtCollectionOptions<TData>,
  owner?: CollectionLifetime,
): SmrtWebCollection<TData> {
  type Row = SmrtWebRow<TData>;

  const { staleTimeMs = 30_000, retry = false, scope, initialData } = options;
  const capabilities = options.capabilities ?? [];
  const fetchers =
    options.fetchers ??
    createDefinitionFetchers(definition, options.basePath, options.fetchFn);
  const queryClient = resolveQueryClient(options.client);
  const idField = definition.idField || 'id';
  const mutationResults = new Map<string, unknown>();

  // Scope discriminates the cache key so a shared client can materialize the
  // same collection against different backends without cross-serving reads.
  // `let` so capabilities can extend the scheme via `contributeCacheKey` below;
  // with no capabilities these stay exactly the base `smrt:(scope:)name` form.
  let cacheId = scope
    ? `smrt:${scope}:${definition.name}`
    : `smrt:${definition.name}`;
  let queryKey = scope
    ? ['smrt', scope, definition.name]
    : ['smrt', definition.name];

  // Relationship-derived invalidation target set (#1761): the collections
  // whose caches a settled mutation on THIS collection must invalidate. Always
  // includes this collection itself (so its own read revalidates) plus every
  // manifest-derived related collection. Built once; a settled write matches
  // any cached query whose collection-name segment (the LAST queryKey element,
  // mirroring the `['smrt', (scope,) name]` scheme above) is in this set.
  //
  // Over-invalidation is safe — a stale query merely refetches. Under-
  // invalidation is the bug (a dependent view showing stale rows), so the
  // predicate matches by collection name across ALL scopes rather than an exact
  // key: a mutation in one scope refreshes the related collection in every
  // scope sharing the client.
  const invalidationTargets = new Set<string>([definition.name]);
  for (const relationship of definition.relationships ?? []) {
    invalidationTargets.add(relationship.relatedCollection);
  }

  /**
   * Invalidate the query caches of this collection and its manifest-derived
   * related collections. Cross-collection reach requires those collections to
   * share this collection's `client` (from {@link createSmrtWebClient}); with a
   * private client only THIS collection's query lives here, so only it
   * refetches. Fire-and-forget: invalidation schedules a background refetch and
   * must not delay the mutation's own settle.
   */
  const invalidateRelated = (): void => {
    invalidateCollectionQueries(queryClient, invalidationTargets);
  };

  // The engine-free context every capability hook receives (#1755). `cacheKey`
  // / `cacheId` are getter-backed over the live `let` bindings, so a capability
  // observes the key AS IT STANDS when it reads: during `contributeCacheKey`
  // (below) that is the base key plus any EARLIER capability's segments (not its
  // own, not-yet-applied one); from `onAttach`/`warmStart` onward it is the
  // FINAL key. `invalidate` enters the same `invalidateRelated()` the factory
  // runs post-mutation, so a capability can refetch off an external trigger.
  const ctx: SmrtWebCapabilityContext<TData> = {
    definition,
    fetchers,
    get cacheKey() {
      return queryKey;
    },
    get cacheId() {
      return cacheId;
    },
    invalidate: () => invalidateRelated(),
    // Engine-free read + subscribe surface for capabilities (#1764 persistence
    // write-back). Both close over the engine `collection` created below and are
    // only ever called from `onAttach` onward (after it exists), so referencing
    // it here is safe. They mirror the public handle's `toArray` /
    // `subscribeChanges` exactly — projecting to plain DTOs so the engine's
    // virtual props never cross the seam.
    snapshot: () => listOrderedRows(),
    subscribe: (callback) => subscribeWithListOrder(callback),
  };

  // contributeCacheKey (#1755): fold each capability's returned segments into
  // the cache key/id, extending the base scope-based scheme. Runs ONCE, before
  // construction. Isolated per capability: a throwing contributeCacheKey is
  // logged and skipped rather than aborting construction. With no capabilities
  // this loop is empty and the keys are untouched — the no-op path.
  //
  // CRITICAL — segments are spliced in JUST BEFORE the collection name, so the
  // name stays the LAST queryKey element. `invalidateRelated()`'s predicate
  // (and thus relationship-derived invalidation #1761, and a capability's own
  // `ctx.invalidate()`) identifies a collection by `key[key.length - 1]`;
  // appending segments after the name would hide it from that predicate and
  // silently break invalidation for any collection using contributeCacheKey
  // (exactly the #1764 persistence slice). `cacheId` is an opaque engine id the
  // predicate never reads, so it can keep appending.
  for (const capability of capabilities) {
    let extra: string[] | undefined;
    try {
      extra = capability.contributeCacheKey?.(ctx);
    } catch (error) {
      warnCapability(capability, 'contributeCacheKey', error);
    }
    if (extra && extra.length > 0) {
      // Rebuild as [prefix..., ...extra, name] — name remains last.
      const name = queryKey[queryKey.length - 1];
      const prefix = queryKey.slice(0, -1);
      queryKey = [...prefix, ...extra, name];
      cacheId = `${cacheId}:${extra.join(':')}`;
    }
  }

  // Seed the query cache BEFORE the collection's engine starts its sync, so the
  // first read populates from the seed instead of fetching (verified: zero
  // list() calls). `setQueryData` stamps a fresh `dataUpdatedAt`, so the seed
  // counts as fresh for `staleTime` — the first read serves it with no request,
  // and revalidation fires only once `staleTimeMs` elapses (or immediately when
  // it is 0). An explicit empty seed is honored too: it means "zero rows", a
  // valid fresh state that likewise suppresses the first fetch.
  //
  // Two seed sources with a fixed precedence:
  //   1. `initialData` — hydration seeding (#1761): rows a SvelteKit
  //      `+page.server.ts` load serialized, the fresher same-request SSR truth.
  //   2. a capability `warmStart` (#1755) — e.g. the persistence slice
  //      rehydrating from disk. Only the FIRST capability that returns rows
  //      contributes.
  // `initialData` WINS: it is resolved first, and `warmStart` is only consulted
  // when `initialData` is undefined. With no capabilities, step 2 never runs and
  // this is byte-identical to the #1761 seed — the no-op path.
  //
  // Seed via the ATOMIC updater form: a plain get-then-set would let two
  // collections sharing this key and materialized in the same tick both observe
  // `undefined` and have the later seed clobber the earlier one.
  // `(existing) => existing ?? seed` keeps the first seed (or any already-cached
  // rows, which may be newer than this late payload) in a single cache write.
  const seedCache = (rows: Row[]): void => {
    queryClient.setQueryData<Row[]>(queryKey, (existing) => existing ?? rows);
  };
  // Set by cleanup(); guards the async-warmStart continuations (#1755) so a
  // collection torn down while a rehydrate is still in flight neither seeds the
  // SHARED query cache after teardown (which could suppress the next collection's
  // real fetch on the same client/key) nor preloads the dead engine.
  let disposed = false;
  const closed = () => owner && (disposed || owner.isClosed());
  const unavailable = () => closed() || owner?.isSuspended();
  function checkLifetime(): void {
    if (unavailable()) throw new Error('Application collection is unavailable');
  }
  async function authorized<T>(
    run: () => Promise<T>,
    write = false,
  ): Promise<T> {
    checkLifetime();
    try {
      const result = await run();
      if (closed()) throw new Error('Application collection is disposed');
      if (!write) checkLifetime();
      return result;
    } catch (error) {
      if (owner && !closed() && isDenied(error)) owner.onDenied();
      throw error;
    }
  }
  // Resolve a warmStart result to rows, isolating a sync throw / async reject
  // (logged, treated as "no rows") so a misbehaving provider can neither abort
  // construction nor leak an unhandled rejection.
  const warmRowsFrom = async (
    capability: SmrtWebCapability<TData>,
    warm: Promise<Row[] | undefined> | Row[] | undefined,
  ): Promise<Row[] | undefined> => {
    try {
      return await warm;
    } catch (error) {
      warnCapability(capability, 'warmStart', error);
      return undefined;
    }
  };

  // A pending async `warmStart` (persistence rehydrating from OPFS/IndexedDB).
  // Construction stays synchronous, but `preload()` (below) AWAITS this before
  // starting the engine's own load, so an async rehydrate reliably suppresses
  // the first `list()` on the preload path. A subscribe-driven read that races
  // an unresolved warmStart may still fetch once — bounded, and it self-heals
  // via the atomic seed updater. Undefined when there is no async warmStart.
  let warmStartPending: Promise<void> | undefined;
  if (initialData !== undefined) {
    seedCache(initialData);
  } else {
    // Honor "the FIRST capability that returns ROWS" across BOTH sync and async
    // warmStart. A sync provider that returns rows seeds inline immediately (so
    // it suppresses even a non-preload read). The FIRST provider that returns a
    // Promise hands off to an ORDERED async chain covering itself and every
    // LATER capability, in array order: it awaits each, skips a result that is
    // undefined or throws/rejects, and seeds the first that yields rows. So an
    // async miss or reject no longer blocks a later provider from seeding.
    for (let i = 0; i < capabilities.length; i += 1) {
      const capability = capabilities[i];
      let warm: Promise<Row[] | undefined> | Row[] | undefined;
      try {
        warm = capability.warmStart?.(ctx);
      } catch (error) {
        // A synchronous warmStart throw must not abort construction.
        warnCapability(capability, 'warmStart', error);
        continue;
      }
      if (warm === undefined) continue;
      if (warm instanceof Promise) {
        const firstPromise = warm;
        warmStartPending = (async () => {
          // This capability first (its promise is already in flight), then each
          // later capability in order until one yields rows.
          let rows = await warmRowsFrom(capability, firstPromise);
          for (
            let j = i + 1;
            rows === undefined && j < capabilities.length;
            j += 1
          ) {
            const later = capabilities[j];
            let laterWarm: Promise<Row[] | undefined> | Row[] | undefined;
            try {
              laterWarm = later.warmStart?.(ctx);
            } catch (error) {
              warnCapability(later, 'warmStart', error);
              continue;
            }
            if (laterWarm === undefined) continue;
            rows = await warmRowsFrom(later, laterWarm);
          }
          // Skip the seed if the collection was cleaned up while the rehydrate
          // was in flight — a late write to the shared cache could otherwise
          // suppress the NEXT collection's real fetch on the same client/key.
          if (rows !== undefined && !disposed) seedCache(rows);
        })();
        break;
      }
      seedCache(warm);
      break;
    }
  }

  // Notify every capability that a mutation settled (#1755) — on BOTH a
  // successful persist and a fetcher throw. Per-capability try/catch so this
  // genuinely NEVER throws: a throwing onSettled must not reject a SUCCESSFUL
  // mutation nor mask a fetcher error, and one bad capability must not stop the
  // others being notified. With no capabilities this loop is empty — the no-op
  // path.
  const notifySettled = (
    envelope: SmrtWebMutationEnvelope,
    outcome: { ok: true; result: unknown } | { ok: false; error: unknown },
  ): void => {
    for (const capability of capabilities) {
      try {
        capability.onSettled?.(envelope, outcome, ctx);
      } catch (error) {
        warnCapability(capability, 'onSettled', error);
      }
    }
  };

  /**
   * Persist one mutation through the capability seam then the real fetcher.
   * First offers the write to `wrapMutation` (array order, first-handled-wins):
   * a handling capability's result stands in for the fetcher (the offline
   * path), otherwise `runFetcher` performs the real write. On success notifies
   * `onSettled({ ok: true })`; on ANY throw notifies `onSettled({ ok: false })`
   * and RE-THROWS so the optimistic state still rolls back.
   *
   * Returns `handled` so the caller can suppress the engine's post-mutation
   * refetch for an offline write (#1762): a handled write never hit the server,
   * so refetching the server list would DROP the optimistic row the outbox must
   * keep until it replays. With no capabilities `runWrapMutation` returns
   * `{ handled: false }` and both notify loops are empty, so this reduces to
   * `await runFetcher()` with `handled: false` — behavior identical to before
   * the seam.
   */
  const persistMutation = async (
    envelope: SmrtWebMutationEnvelope,
    runFetcher: () => Promise<unknown>,
  ): Promise<{ handled: boolean; result: unknown }> => {
    try {
      const wrapped = await runWrapMutation(capabilities, envelope, ctx);
      const result = wrapped.handled
        ? wrapped.result
        : await (owner ? authorized(runFetcher, true) : runFetcher());
      notifySettled(envelope, { ok: true, result });
      return { handled: wrapped.handled, result };
    } catch (error) {
      notifySettled(envelope, { ok: false, error });
      throw error;
    }
  };

  async function list(): Promise<Row[]> {
    return unwrapListResult(
      await (owner ? owner.read(() => fetchers.list()) : fetchers.list()),
      definition.name,
    ) as Array<Row>;
  }

  const collection = createCollection(
    queryCollectionOptions<Row>({
      id: cacheId,
      queryKey,
      queryClient,
      staleTime: staleTimeMs,
      retry,
      queryFn: owner ? () => authorized(list) : list,
      getKey: (row) => String((row as Record<string, unknown>)[idField]),
      onInsert: async ({ transaction, collection }) => {
        let anyHandled = false;
        for (const mutation of transaction.mutations) {
          const modified = mutation.modified as Record<string, unknown>;
          // Offer the write to the capability seam first (#1755), then fall
          // through to the real create fetcher. The envelope carries the FULL
          // optimistic row; the fetcher closure strips the client-local id: the
          // generated REST layer rejects or ignores client-supplied ids on
          // create (#1540), and the follow-up refetch swaps the optimistic row
          // for the server-assigned one.
          const envelope: SmrtWebMutationEnvelope = {
            kind: 'insert',
            key: String(modified[idField]),
            data: modified,
          };
          const outcome = await persistMutation(envelope, async () => {
            const { [idField]: _localId, ...data } = modified;
            return unwrapItemResult(
              await fetchers.create(data),
              `create(${definition.name})`,
            );
          });
          mutationResults.set(envelope.key, outcome.result);
          anyHandled = anyHandled || outcome.handled;
        }
        // Confirm every row before removing optimistic state. A mixed batch
        // stays local when any write was queued: refetching could erase it.
        if (anyHandled) {
          await collection.utils.writeUpsert(
            transaction.mutations.map((mutation) => mutation.modified),
          );
          return;
        }
        await collection.utils.refetch();
        invalidateRelated();
      },
      onUpdate: fetchers.update
        ? async ({ transaction, collection }) => {
            let anyHandled = false;
            for (const mutation of transaction.mutations) {
              const key = String(mutation.key);
              const changes = mutation.changes as Record<string, unknown>;
              const envelope: SmrtWebMutationEnvelope = {
                kind: 'update',
                key,
                data: changes,
                baseUpdatedAt: getBaseUpdatedAt(mutation.original),
              };
              const outcome = await persistMutation(envelope, async () =>
                unwrapItemResult(
                  // biome-ignore lint/style/noNonNullAssertion: guarded by the surrounding ternary
                  await fetchers.update!(key, changes),
                  `update(${definition.name})`,
                ),
              );
              mutationResults.set(envelope.key, outcome.result);
              anyHandled = anyHandled || outcome.handled;
            }
            if (anyHandled) {
              await collection.utils.writeUpsert(
                transaction.mutations.map((mutation) => mutation.modified),
              );
              return;
            }
            await collection.utils.refetch();
            invalidateRelated();
          }
        : undefined,
      onDelete: fetchers.delete
        ? async ({ transaction, collection }) => {
            let anyHandled = false;
            for (const mutation of transaction.mutations) {
              const key = String(mutation.key);
              const envelope: SmrtWebMutationEnvelope = {
                kind: 'delete',
                key,
                data: {},
                baseUpdatedAt: getBaseUpdatedAt(mutation.original),
              };
              const outcome = await persistMutation(envelope, async () =>
                throwIfSmrtWebError(
                  // biome-ignore lint/style/noNonNullAssertion: guarded by the surrounding ternary
                  await fetchers.delete!(key),
                  `delete(${definition.name})`,
                ),
              );
              mutationResults.set(envelope.key, outcome.result);
              anyHandled = anyHandled || outcome.handled;
            }
            if (anyHandled) {
              await collection.utils.writeDelete(
                transaction.mutations.map((mutation) => String(mutation.key)),
              );
              return;
            }
            await collection.utils.refetch();
            invalidateRelated();
          }
        : undefined,
    }),
  );

  // The engine keeps rows in insertion order and updates them in place, so a
  // list fetched in a new order (or a warm-started cache saved in an old one)
  // would keep the old order. The cached list result is the server's order:
  // rows in it come first, in that order; any others keep insertion order.
  function listOrderedRows(): SmrtWebRow<TData>[] {
    const rows = collection.toArray.map((row) => toPlainRow<TData>(row));
    const listed = queryClient.getQueryData<Row[]>(queryKey);
    if (!Array.isArray(listed) || listed.length === 0) return rows;
    const position = new Map<string, number>();
    listed.forEach((row, index) => {
      const key = String((row as Record<string, unknown>)[idField]);
      if (!position.has(key)) position.set(key, index);
    });
    const at = (row: SmrtWebRow<TData>) =>
      position.get(String((row as Record<string, unknown>)[idField])) ??
      Number.POSITIVE_INFINITY;
    // Array.prototype.sort is stable, so unlisted rows keep insertion order.
    return rows.sort((left, right) => {
      const a = at(left);
      const b = at(right);
      return a === b ? 0 : a < b ? -1 : 1;
    });
  }

  // Engine row changes do not cover a revalidation that returns the same rows
  // in a different order (the adapter only writes rows that changed), yet
  // `toArray` follows that order. Watch the cached list result and notify
  // subscribers (and so persistence flush) when the relative order of rows
  // present both before and after differs. An empty payload marks a pure
  // reorder; adds/removes are already reported by the engine.
  function subscribeWithListOrder(
    callback: (changes: unknown) => void,
  ): SmrtWebSubscription {
    const idsOf = (): string[] => {
      const listed = queryClient.getQueryData<Row[]>(queryKey);
      return Array.isArray(listed)
        ? listed.map((row) => String((row as Record<string, unknown>)[idField]))
        : [];
    };
    let lastIds = idsOf();
    const subscription = collection.subscribeChanges((changes: unknown) =>
      callback(projectChanges(changes)),
    );
    const unwatch = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated') return;
      if (JSON.stringify(event.query.queryKey) !== JSON.stringify(queryKey)) {
        return;
      }
      const nextIds = idsOf();
      const before = new Set(lastIds);
      const after = new Set(nextIds);
      const common = (ids: string[], other: Set<string>) =>
        ids.filter((id) => other.has(id));
      const prev = common(lastIds, after);
      const next = common(nextIds, before);
      lastIds = nextIds;
      if (prev.length > 1 && prev.some((id, index) => id !== next[index])) {
        callback(projectChanges([]));
      }
    });
    return {
      unsubscribe: () => {
        unwatch();
        subscription.unsubscribe();
      },
    };
  }

  // Wrap the engine collection in the SMRT-owned public surface. The wrapper
  // projects rows to plain DTOs at every read boundary (toArray/get and change
  // payloads) so the engine's virtual props never escape, and confines the
  // engine's own types to this module.
  const subscriptions = new Map<
    SmrtWebSubscription,
    (changes: unknown) => void
  >();
  const handle: SmrtWebCollection<TData> = {
    get toArray() {
      return unavailable() ? [] : listOrderedRows();
    },
    get size() {
      return unavailable() ? 0 : collection.size;
    },
    has(key) {
      return !unavailable() && collection.has(key);
    },
    get(key) {
      if (unavailable()) return undefined;
      const row = collection.get(key);
      return row === undefined ? undefined : toPlainRow<TData>(row);
    },
    preload() {
      checkLifetime();
      // Gate the first read on a pending async warmStart (#1755) so an async
      // rehydrate (persistence over OPFS/IndexedDB) reliably seeds the cache
      // BEFORE the engine's own load runs — otherwise the fetch that persistence
      // was meant to suppress would race ahead. Resolved/rejected warmStart is
      // already handled (seeded or logged); we only need to await settlement.
      //
      // When there is NO pending warmStart (incl. the no-op path and the
      // `initialData` seed path) return the engine promise DIRECTLY — no extra
      // async wrapper — so the microtask timing is byte-identical to before the
      // seam (a wrapper tick would let a staleTime:0 revalidation land early).
      if (!warmStartPending) return collection.preload();
      // If cleanup() ran while the warmStart was still pending, don't preload the
      // torn-down engine — resolve to nothing.
      return warmStartPending.then(() => {
        if (disposed) return;
        return collection.preload();
      });
    },
    async cleanup() {
      // Mark disposed FIRST so any still-pending async warmStart continuation
      // sees it and skips seeding the shared cache / preloading the dead engine
      // (#1755, Fix G) — even though the continuation runs on a later tick.
      if (owner && disposed) return;
      disposed = true;
      if (owner) {
        mutationResults.clear();
        // Existing consumers may retain a displayed snapshot. Detach first so
        // no engine events can republish old rows after the terminal reset.
        const pending = [...subscriptions];
        subscriptions.clear();
        for (const [subscription] of pending) subscription.unsubscribe();
        for (const [, callback] of pending) {
          try {
            callback([]);
          } catch {
            // A failed observer must not prevent other screens from clearing.
          }
        }
      }
      // Tear down the engine first, THEN each capability (#1755) — so a
      // capability's teardown runs against a stopped engine. Awaited so async
      // teardowns (closing an SSE stream, flushing a store) complete before
      // cleanup() resolves. Per-capability try/catch so one rejecting teardown
      // does not skip the others nor reject cleanup(). With no capabilities this
      // awaits nothing extra.
      await collection.cleanup({ dependents: true });
      for (const capability of capabilities) {
        try {
          await capability.teardown?.(ctx);
        } catch (error) {
          warnCapability(capability, 'teardown', error);
        }
      }
    },
    subscribeChanges(callback) {
      checkLifetime();
      if (!owner) return subscribeWithListOrder(callback);
      const subscription = subscribeWithListOrder((changes) => {
        if (!unavailable()) callback(changes);
      });
      subscriptions.set(subscription, callback);
      return {
        unsubscribe() {
          if (subscriptions.delete(subscription)) subscription.unsubscribe();
        },
      };
    },
    insert(row) {
      checkLifetime();
      return adaptTransaction(collection.insert(row));
    },
    update(key, changes) {
      checkLifetime();
      if (!fetchers.update) {
        throw new Error(`${definition.name} has no update action`);
      }
      const { id: _id, ...safeChanges } = changes as Record<string, unknown>;
      return adaptTransaction(
        collection.update(key, (draft) => {
          Object.assign(draft, safeChanges);
        }),
      );
    },
    delete(key) {
      checkLifetime();
      if (!fetchers.delete) {
        throw new Error(`${definition.name} has no delete action`);
      }
      return adaptTransaction(collection.delete(key));
    },
    async action(action, args, route) {
      checkLifetime();
      if (!fetchers.custom) {
        throw new Error(`${definition.name} has no custom action fetcher`);
      }
      const custom = fetchers.custom;
      const run = async () => {
        const value =
          route === undefined
            ? await custom.call(fetchers, action, args)
            : await custom.call(fetchers, action, args, route);
        return throwIfSmrtWebError(value, `${action}(${definition.name})`);
      };
      const result = await (owner ? authorized(run, true) : run());
      owner?.onWrite();
      invalidateRelated();
      return result;
    },
  };

  persistedMutationResults.set(handle as object, mutationResults);
  mutationTargetHydrators.set(handle as object, async (row) => {
    checkLifetime();
    await collection.preload();
    checkLifetime();
    await collection.utils.writeUpsert(row as Partial<Row>);
  });

  engineCollections.set(handle, collection);

  // onAttach (#1755): now that the engine collection exists, let each capability
  // wire an external (non-mutation) trigger — an SSE subscription, a focus
  // listener — with a callable `ctx.invalidate()`. Runs ONCE, in array order.
  // Per-capability try/catch so a throwing onAttach cannot break construction
  // after the handle is already registered, nor skip later capabilities. With
  // no capabilities this loop is empty — the no-op path.
  for (const capability of capabilities) {
    try {
      capability.onAttach?.(ctx);
    } catch (error) {
      warnCapability(capability, 'onAttach', error);
    }
  }

  return handle;
}

// ---------------------------------------------------------------------------
// WebMCP browser tool registration (#1812)
// ---------------------------------------------------------------------------

export {
  type RegisterWebMcpBespokeToolOptions,
  type RegisterWebMcpToolsOptions,
  registerViewIntent,
  registerWebMcpBespokeTool,
  registerWebMcpTools,
  reserveWebMcpToolNames,
  type WebMcpBespokeToolSpec,
  type WebMcpExposurePolicy,
  type WebMcpRegistrationDefinition,
  type WebMcpRegistrationDisposer,
  type WebMcpToolEffect,
  type WebMcpToolExecutionOptions,
  WebMcpToolNameCollisionError,
  type WebMcpToolNameOwner,
  type WebMcpToolNameReservation,
  webMcpToolNameOwner,
} from './webmcp.js';

// ---------------------------------------------------------------------------
// Declarative view intents (#2588)
//
// Only the RUNTIME half is re-exported here. `defineIntent` and the
// declaration registry ship from the dependency-free
// `@happyvertical/smrt-web/intents` entry, and a `*.intents.ts` sidecar MUST
// import them from there: this root entry pulls the client-data engine, and
// the static-declaration contract #2591 matches against names one import
// specifier.
// ---------------------------------------------------------------------------

export {
  compileViewIntentToolSpec,
  type ViewIntent,
  type ViewIntentBinding,
  type ViewIntentControlAction,
  type ViewIntentControlIdentity,
  type ViewIntentControlRegistryPort,
  type ViewIntentControlTarget,
  type ViewIntentDataSurfaceIdentity,
  type ViewIntentDataSurfaceKind,
  type ViewIntentDataSurfaceRegistryPort,
  type ViewIntentDataSurfaceTarget,
  type ViewIntentDeclaration,
  type ViewIntentSubject,
  type ViewIntentTarget,
  type ViewIntentToolSpec,
  viewIntentToolName,
} from './intents.js';
