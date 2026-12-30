/**
 * Generated `_events` SSE route — live change signals (issue #1763, SERVER
 * half; parent PRD #1755).
 *
 * Handles `GET {basePath}/_events` in the REST generator: an auth-guarded,
 * tenant-scoped Server-Sent-Events stream of coarse change signals ({table,
 * operation, rowId, tenantId} + a `seq` cursor in the SSE `id:` field). It is
 * the push companion to the pull-based `_changes` route (#1758): a subscriber
 * reacts to a signal by re-reading through the authorized collection routes,
 * so **no row payload ever crosses this channel** — authorization stays
 * entirely on the read path.
 *
 * The stream lifecycle (subscribe, catch-up replay, heartbeat, teardown) lives
 * in {@link buildChangeEventStream} so it is written and tested once; both the
 * REST generator here and the generated SvelteKit route import it. `rest.ts`
 * only registers the path.
 *
 * Contract:
 * - **Fail-closed auth** (identical to `_changes`, #1540 posture): a
 *   host-resolved principal must be signed in; without one, no
 *   `authMiddleware` configured → 401. The middleware may return a Response to
 *   short-circuit (e.g. 403). The feed spans every table, so per-model
 *   `api: { public }` opt-outs deliberately do not apply.
 * - **Tenant scope is captured ONCE at connection open** — signal delivery
 *   happens from a different async context (the writer's afterSave, possibly
 *   another request or replica) with no tenant ALS active, so the filter must
 *   be the value resolved at subscribe time, not re-resolved per signal.
 * - **Cross-origin is opt-in** (#1861): `rest.ts` now wraps `_events` in its
 *   CORS layer. With the fail-closed default it stays same-origin only, but
 *   when the generator is configured with `enableCors`, an `allowedOrigins`
 *   allowlist, and `allowCredentials: true`, an allow-listed cross-origin
 *   browser client can subscribe with a credentialed `EventSource`
 *   (`withCredentials: true`) — the response echoes the specific origin (never
 *   `*`) plus `Access-Control-Allow-Credentials: true`, so its cookies reach
 *   the same fail-closed auth guard. The CORS layer only lets the cookie
 *   through; it never authorizes — the auth middleware + captured tenant scope
 *   are unchanged, so the read posture holds identically across origins.
 */

import { createLogger } from '@happyvertical/logger';
import type { DatabaseInterface } from '@happyvertical/sql';
import { isTransactionHandle } from '@happyvertical/sql/query';
import {
  type ChangeFeedPage,
  ensureChangeFeedTable,
  getChangesSinceUnlessCancelled,
} from '../change-feed.js';
import {
  type ChangeFeedReadAccess,
  type ChangeFeedRequestContext,
  filterVisibleChangeFeedEntries,
  hasChangeFeedEntryVisibilityHook,
  hasChangeFeedTableAuthorizerHook,
  isChangeFeedDenyAll,
  isChangeFeedEntryVisible,
  resolveAuthorizedChangeFeedTables,
} from '../change-feed-authz.js';
import {
  type ChangeSignal,
  changeSignalSubscriberCount,
  subscribeToChangeSignals,
  tryReserveChangeSignalSubscriberSlot,
} from '../change-signals.js';
import { changeStreamContextRefusal } from '../change-stream-context-guards.js';
import {
  type DispatchTenantScope,
  resolveDispatchTenantScope,
} from '../dispatch/tenant-resolver.js';
import {
  databaseReadScope,
  holdsWriteQueue,
  runOutsideWriteContext,
  usesPostgresDialect,
} from '../embedded-write-queue.js';
import { snapshotAsyncContext } from '../utils/async-context.js';
import {
  authenticateFeedRequest,
  type FeedAuthenticationOptions,
  resolveChangesDb,
} from './changes-route.js';

const logger = createLogger({ level: 'info' });

/** Options for the `_events` route handler. */
export interface EventsRouteOptions extends FeedAuthenticationOptions {
  /** The generator's `APIContext.db` (instance, config object, or URL string). */
  db?: unknown;
  /**
   * The build's web-collection shape digest (#1764). When supplied, the stream
   * emits it in a connection-open `manifest` event so long-lived tabs can latch
   * `updateAvailable.contract` on reconnect (#1859).
   */
  manifestHash?: string;
  /**
   * Per-process cap on active `_events` subscribers (#1860). Defaults to
   * {@link DEFAULT_EVENTS_MAX_SUBSCRIBERS}; new over-cap connections receive a
   * retryable 503 and existing subscribers are left untouched. Set to 0 for no
   * cap.
   */
  maxSubscribers?: number;
}

/**
 * Pseudo object name passed to the auth middleware for the events route, so
 * middlewares can recognize and specially authorize it (mirrors `_changes`).
 */
export const EVENTS_ROUTE_OBJECT_NAME = '_events';

/** Default heartbeat interval (ms). Overridable via stream options. */
export const DEFAULT_EVENTS_HEARTBEAT_MS = 15000;

/** Default per-process `_events` subscriber cap (#1860). */
export const DEFAULT_EVENTS_MAX_SUBSCRIBERS = 1000;

/** Retry hint for over-cap `_events` connections (#1860). */
export const DEFAULT_EVENTS_RETRY_AFTER_SECONDS = 5;

/** The SSE `retry:` reconnection hint every `_events` response carries. */
const EVENTS_RECONNECT_MS = 3000;

/**
 * Chunks the stream buffers ahead of its reader. The connection reads the
 * feed only while the buffer has room, so an unread connection holds at most
 * this many chunks plus one feed page — live writes add nothing to it.
 */
const EVENTS_STREAM_HIGH_WATER_MARK = 64;

const encoder = new TextEncoder();

/** Options for {@link buildChangeEventStream}. */
export interface ChangeEventStreamOptions {
  /**
   * Catch-up cursor. When a non-negative number, changes after it are replayed
   * before going live; `null` means live-forward only (no catch-up).
   */
  cursor: number | null;
  /**
   * Tenant scope captured at connection open. Delivery filters against this
   * fixed value — it must NOT be re-resolved per signal (delivery runs outside
   * any tenant ALS context).
   */
  tenantScope: DispatchTenantScope;
  /** Heartbeat interval (ms). Defaults to {@link DEFAULT_EVENTS_HEARTBEAT_MS}. */
  heartbeatMs?: number;
  /**
   * Optional server manifest hash emitted once at connection open as
   * `event: manifest`. The hash carries no tenant/user data.
   */
  manifestHash?: string;
  /**
   * Reservation claimed at the route boundary before the streaming response was
   * returned. Released when the stream subscribes, or during teardown if the
   * stream never reaches `start()`.
   */
  releaseSubscriberSlot?: () => void;
  /**
   * Request `locals` (SvelteKit) and the authenticated `request`, forwarded
   * to the consumer-supplied change-feed authorization hooks (#3020) —
   * `authorizeChangeFeed` and `isChangeFeedEntryVisible`, see
   * `change-feed-authz.ts`. Resolved and captured ONCE at connection open,
   * exactly like `tenantScope`: delivery runs from a different async context
   * (the writer's `afterSave`, possibly another request or replica) with no
   * per-signal opportunity to re-derive it. The REST generator has no
   * `locals`, so it passes `locals: undefined` and the
   * `authMiddleware`-processed `Request` as `request` — a REST-hosting
   * consumer identifies the principal from `request`.
   */
  locals?: unknown;
  request?: Request;
  /** The caller's read permissions on feed tables, captured at open too. */
  readAccess?: ChangeFeedReadAccess;
}

/**
 * Normalize an `_events` subscriber cap.
 *
 * `0` means unlimited rather than reject-all, matching common limit semantics.
 * Invalid values fall back to the default operational cap.
 */
export function normalizeEventsMaxSubscribers(
  value: number | undefined,
): number | null {
  if (value === undefined) return DEFAULT_EVENTS_MAX_SUBSCRIBERS;
  if (value === 0) return null;
  if (!Number.isFinite(value) || value < 0) {
    return DEFAULT_EVENTS_MAX_SUBSCRIBERS;
  }
  return Math.floor(value);
}

/** True when opening a new `_events` stream would exceed the configured cap. */
export function changeEventSubscribersAtCapacity(
  db: DatabaseInterface,
  maxSubscribers?: number,
): boolean {
  const normalizedMaxSubscribers =
    normalizeEventsMaxSubscribers(maxSubscribers);
  return (
    normalizedMaxSubscribers !== null &&
    changeSignalSubscriberCount(db) >= normalizedMaxSubscribers
  );
}

/**
 * Atomically claim one `_events` subscriber slot at the route boundary.
 * Returns null when the configured cap is already reached.
 */
export function tryReserveChangeEventSubscriberSlot(
  db: DatabaseInterface,
  maxSubscribers?: number,
): (() => void) | null {
  return tryReserveChangeSignalSubscriberSlot(
    db,
    normalizeEventsMaxSubscribers(maxSubscribers),
  );
}

/** Retryable over-cap response shared by REST and generated SvelteKit routes. */
export function eventStreamCapacityExceededResponse(): Response {
  return new Response(
    JSON.stringify({
      error: 'Live events unavailable: subscriber capacity reached',
    }),
    {
      status: 503,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(DEFAULT_EVENTS_RETRY_AFTER_SECONDS),
      },
    },
  );
}

/**
 * Response for an `_events` connection whose start could not be resolved (the
 * head sample failed: a statement or pool timeout, or the refusal inside a
 * framework write transaction), or whose client went away while it was
 * resolved. Shared by REST and generated SvelteKit routes.
 *
 * It behaves like a stream whose own head read failed: a
 * `200 text/event-stream` that ends at once, so an `EventSource` reconnects
 * instead of failing for good (a non-200 response closes an `EventSource`
 * permanently). It carries no cursor and no detail of the failure; pass the
 * error to have it logged server-side.
 */
export function eventStreamStartFailedResponse(error?: unknown): Response {
  if (error !== undefined) {
    logger.warn('_events: could not resolve the stream start; client retries', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return new Response(`retry: ${EVENTS_RECONNECT_MS}\n\n`, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}

/**
 * Whether a signal is visible to a captured tenant scope. Exact same rule as
 * `getChangesSince`'s tenantId filter, run **synchronously server-side** inside
 * the enqueue callback before any byte hits the wire:
 * - not enforced → visible.
 * - enforced, no active tenant (`tenantId === null`) → only global signals.
 * - enforced, tenant `T` → `T`'s signals plus global signals.
 */
export function signalVisibleToTenant(
  sig: Pick<ChangeSignal, 'tenantId'>,
  scope: DispatchTenantScope,
): boolean {
  if (!scope.enforced) return true;
  if (scope.tenantId === null) return sig.tenantId === null;
  return sig.tenantId === scope.tenantId || sig.tenantId === null;
}

/**
 * SSE frame for a change signal. The `data` JSON is EXACTLY
 * `{table, operation, rowId, tenantId}` — the `seq` lives only in the `id:`
 * field (the EventSource `Last-Event-ID` a client echoes to resume).
 */
function encodeSseEvent(sig: ChangeSignal): Uint8Array {
  const data = JSON.stringify({
    table: sig.table,
    operation: sig.operation,
    rowId: sig.rowId,
    tenantId: sig.tenantId,
  });
  return encoder.encode(`id: ${sig.seq}\nevent: change\ndata: ${data}\n\n`);
}

/**
 * SSE frame for a signal with no feed sequence: same data, no `id:` line, so
 * the client's resume cursor (`Last-Event-ID`) is left where it was.
 */
function encodeSseUnsequencedEvent(sig: ChangeSignal): Uint8Array {
  const data = JSON.stringify({
    table: sig.table,
    operation: sig.operation,
    rowId: sig.rowId,
    tenantId: sig.tenantId,
  });
  return encoder.encode(`event: change\ndata: ${data}\n\n`);
}

/** SSE manifest frame emitted at connection open for live contract detection. */
function encodeSseManifestEvent(manifestHash: string): Uint8Array {
  return encoder.encode(
    `event: manifest\ndata: ${JSON.stringify({ manifestHash })}\n\n`,
  );
}

/** SSE resync frame. The id advances EventSource past an unservable cursor. */
function encodeSseResyncEvent(cursor: number): Uint8Array {
  return encoder.encode(`id: ${cursor}\nevent: resync\ndata: {}\n\n`);
}

/** SSE comment line (used for heartbeats — ignored by EventSource). */
function encodeSseComment(text: string): Uint8Array {
  return encoder.encode(`: ${text}\n\n`);
}

/**
 * Delay before one re-read when a wake-up named a sequence the feed did not
 * yet serve (a signal can be published by a writer whose commit is not yet
 * visible to this reader's connection). After that one retry the outstanding
 * wake-up is re-read on each heartbeat until the feed reaches it — or until a
 * later write moves the feed past it, if the write was rolled back.
 */
const SHORT_READ_RETRY_MS = 250;

/**
 * Most row-visibility checks one connection may have outstanding for signals
 * that carry no feed sequence; further such signals are dropped until a
 * check settles.
 */
const MAX_PENDING_UNSEQUENCED_CHECKS = 16;

/**
 * Identical feed reads in flight, keyed by the database's read scope and then
 * by cursor and drain mode. Every caught-up connection on a database sits at
 * the same cursor, so one write wakes them all onto the same read: they share
 * its result instead of each issuing it. Entries live only while the read is
 * in flight, so no connection ever receives a stale page.
 *
 * The scope is the write queue's key (`databaseReadScope`): the URL for a
 * shared database, but the handle itself for a per-connection in-memory
 * database (`:memory:`, `file::memory:`, `memory://…`) — two such handles are
 * different databases even when their URLs are equal, and must never share
 * a page. Within a scope, the key also carries the reader's own scope (see
 * `readFeedPage`), so streams that may see different rows never share a read.
 */
const inflightFeedReads = new Map<
  string | object,
  Map<
    string,
    {
      promise: Promise<ChangeFeedPage | null>;
      /** Each sharing connection's "still open?" check. */
      interested: Set<() => boolean>;
    }
  >
>();

/**
 * Read one unfiltered feed page after `since`, sharing an identical read that
 * is already in flight. Tenant, table and row filters are applied by each
 * connection afterwards, so the shared page is never narrowed for one reader
 * at another's expense. Credential tables are refused inside
 * `getChangesSince` itself.
 *
 * A read queued behind a write transaction is skipped when it reaches the
 * front if every connection that asked for it has closed meanwhile, and
 * resolves to `null`: a client that disconnects while its read is queued
 * leaves no database work behind it.
 *
 * A shared read runs in the async context of the connection that started it.
 * `readerScope` is part of the sharing key: on PostgreSQL it names the tenant
 * scope the connection was opened under, so connections whose reads may run
 * under different session settings (row-level security) never share one.
 */
function readFeedPage(
  db: DatabaseInterface,
  since: number,
  drain: boolean,
  stillOpen: () => boolean,
  readerScope: string,
): Promise<ChangeFeedPage | null> {
  let scope: string | object;
  try {
    scope = databaseReadScope(db);
  } catch {
    return getChangesSinceUnlessCancelled(
      db,
      { since, drain },
      () => !stillOpen(),
    );
  }
  const key = `${since}\u0000${drain ? 1 : 0}\u0000${readerScope}`;
  let reads = inflightFeedReads.get(scope);
  const pending = reads?.get(key);
  if (pending) {
    pending.interested.add(stillOpen);
    return pending.promise;
  }
  const interested = new Set<() => boolean>([stillOpen]);
  const promise = getChangesSinceUnlessCancelled(
    db,
    { since, drain },
    () => ![...interested].some((open) => open()),
  );
  if (!reads) {
    reads = new Map();
    inflightFeedReads.set(scope, reads);
  }
  const entry = { promise, interested };
  reads.set(key, entry);
  const clear = () => {
    const current = inflightFeedReads.get(scope);
    if (current?.get(key) !== entry) return;
    current.delete(key);
    if (current.size === 0) inflightFeedReads.delete(scope);
  };
  promise.then(clear, clear);
  return promise;
}

/**
 * The feed's current head, read outside the caller's write context: on an
 * embedded engine it waits for an open framework write transaction instead
 * of counting that transaction's uncommitted rows. `null` when it was
 * cancelled while it waited: no statement ran.
 */
async function sampleChangeFeedHead(
  db: DatabaseInterface,
  isCancelled: () => boolean = () => false,
): Promise<number | null> {
  const head = await runOutsideWriteContext(() =>
    getChangesSinceUnlessCancelled(
      db,
      { since: 0, denyAllTables: true },
      isCancelled,
    ),
  );
  if (head === null) return null;
  return head.resyncRequired ? (head.resyncCursor ?? 0) : head.cursor;
}

/**
 * Refuse a stream source that reads inside a transaction (#5291). A stream
 * outlives the call that builds it, so no transaction is a valid source:
 * before commit its reads see rows that may roll back, and after commit its
 * session settings are gone. A transaction handle is recognised by the SDK's
 * transaction marker (`isTransactionHandle`, which spread copies, prototypes
 * and Proxies keep); a transaction held in another package's async context is
 * named by a registered context guard (`registerChangeStreamContextGuard`).
 */
function refuseTransactionStreamSource(db: DatabaseInterface): void {
  if (isTransactionHandle(db)) {
    throw new Error(
      'An _events stream cannot be built from a transaction handle: the ' +
        'stream outlives the transaction, and its reads would see rows that ' +
        'may roll back. Build the stream from the root database, outside ' +
        'the transaction.',
    );
  }
  const reason = changeStreamContextRefusal();
  if (reason !== undefined) {
    throw new Error(
      `An _events stream cannot be built inside a transaction (${reason}). ` +
        'Build the stream from the root database, outside the transaction.',
    );
  }
}

/**
 * The cursor a new `_events` connection starts from: the client's `cursor`
 * when it sent one, else the feed's current head. The generated routes
 * resolve it BEFORE they build the response and pass it to
 * {@link buildChangeEventStream} as `cursor`, so a client that sees the
 * response (`EventSource` `onopen`) has a fixed start: everything committed
 * before it is visible to a state load made then, and everything committed
 * after it is framed. Behind an open framework write transaction on an
 * embedded engine the head waits for that transaction, so the response
 * follows its commit. Refused inside such a transaction on the same
 * database, where the head would wait for the caller itself.
 *
 * Refused (rejects, with or without a `cursor`) for a transaction handle or
 * inside a transaction a registered context guard names, exactly like
 * {@link buildChangeEventStream}; the generated routes answer that with
 * `eventStreamStartFailedResponse`.
 *
 * Pass the request's `signal`: when the client goes away the promise rejects
 * at once, so the route gives back its subscriber slot without waiting for
 * the transaction or a slow database, and a head read still queued is skipped.
 */
export async function resolveChangeEventStartCursor(
  db: DatabaseInterface,
  cursor: number | null,
  signal?: AbortSignal,
): Promise<number> {
  refuseTransactionStreamSource(db);
  if (cursor != null) return cursor;
  if (signal?.aborted) throw clientGone();
  if (holdsWriteQueue(db)) {
    throw new Error(
      'An _events connection cannot be opened inside a framework write ' +
        'transaction on the same database: its start waits for that ' +
        'transaction to finish.',
    );
  }
  const sample = sampleChangeFeedHead(db, () => signal?.aborted === true);
  let onAbort: () => void = () => {};
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(clientGone());
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  try {
    // The losing promise keeps its handler from the race: a sample that fails
    // after the client has gone is not an unhandled rejection.
    const head = await Promise.race([sample, aborted]);
    if (head === null) throw clientGone();
    return head;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

function clientGone(): Error {
  return new Error('The _events client disconnected while its start resolved.');
}

/**
 * Build the SSE body stream for an `_events` connection.
 *
 * **Delivery invariant.** Every `change` frame with an `id:` is read from the durable feed,
 * in sequence order, starting after the connection's own sent cursor. A live
 * signal is only a wake-up: it tells the connection that the feed has moved,
 * and the connection then reads from its cursor. So the stream never emits a
 * sequence at or below one it already sent, and never emits a sequence while
 * an earlier committed one it may see is still unsent — the `id:` a client
 * resumes from (`Last-Event-ID`) always covers everything before it. Rows
 * the connection may not see still advance its cursor; they are simply not
 * framed.
 *
 * A signal that carries no feed sequence is framed directly, without an
 * `id:` (see `frameUnsequenced`). An idle heartbeat also reads the feed, so a
 * change committed without any signal is still delivered.
 *
 * A read that fails closes the stream. The client reconnects with the last id
 * it actually received and the server replays from there; staying open
 * live-only would let a later id overtake the changes the failed read was
 * meant to deliver.
 *
 * **Supported handles.** `db` is a root, or a statement-scoped root: a
 * root-shaped handle whose every statement runs in a transaction of its own
 * that first applies the caller's scope (the hosted engine's `scopeDatabase`,
 * without its ownership `fence`: a fenced handle stages every append and its
 * drains allocate nothing, so nothing written through it is framed, #5570).
 * Each read then sees committed rows only and resolves the scope's own feed,
 * helpers and head lock. Hosted v1 runs one app per core instance, so the
 * process-global authorization hooks and sensitive-table set are that app's.
 *
 * **Transactions are refused (#5291).** A transaction handle (the SDK's
 * transaction marker, kept by copies and Proxies) throws synchronously,
 * before any subscription, timer or read, as does a build inside a
 * transaction a registered context guard names; a supplied
 * `releaseSubscriberSlot` is released first. Every callback the stream runs
 * later (feed reads, the head sample, heartbeats, retries, and the table and
 * row authorization hooks) runs in the async context captured at build time,
 * outside any framework write context, never in the context of the writer
 * whose signal woke it.
 *
 * A stream built without a `cursor` is live from its first frame, not from
 * its construction: it samples the head in `start()`. A caller that hands
 * out a response before that (as the generated routes do) resolves the start
 * first with {@link resolveChangeEventStartCursor} and passes it as `cursor`.
 *
 * `start(controller)`:
 *  a. Live-forward only (no `cursor`): sample the feed's current head
 *     BEFORE subscribing. Sequences are allocated under the feed's head lock
 *     (PostgreSQL) or the write queue (embedded), so nothing commits at or
 *     below the sampled head afterwards, and the exhaustive catch-up in (e)
 *     reads every sequence above it whether or not its signal ever arrives.
 *     The start never depends on a signal: a writer publishes only after its
 *     own commit, so its signal can arrive after the head already includes
 *     its row, and a sequenced wake-up need not come from this feed at all.
 *  b. **Subscribe.** Signals published from now on raise the connection's
 *     wanted sequence; nothing is emitted until the starting cursor is set,
 *     and the first read covers everything signalled meanwhile. With a
 *     supplied `cursor` this is the first step.
 *  c. Resolve the change-feed table authorization (#3020), if a hook is
 *     registered, and capture it for the life of the connection — exactly
 *     like `tenantScope`, and for the same reason (delivery runs outside this
 *     call's context). Because the starting cursor was fixed before this
 *     await, a write that commits while the hook is pending is still read.
 *  d. Write the `retry:` reconnection hint with the start as its `id:`, and
 *     the optional manifest frame.
 *  e. Read from the starting cursor until the feed is exhausted (catch-up),
 *     applying the captured tenant scope and table/row authorization; on
 *     `resyncRequired`, emit `event: resync` at the server's fresh horizon
 *     and continue from it.
 *  f. Start the heartbeat interval (skipped while the reader is not
 *     draining).
 *
 * **Bounded buffering.** The connection reads the feed only while the
 * reader has room (`pull()`), and live signals only raise a sequence number,
 * so a connection whose client stops reading holds at most the high-water
 * mark plus one feed page, however many writes happen meanwhile.
 *
 * `cancel()` tears down on disconnect: clears the timers and unsubscribes,
 * so a dropped client never leaks its subscription (which would pin the dead
 * controller and keep the cross-replica listener refcount above 0).
 */
export function buildChangeEventStream(
  db: DatabaseInterface,
  options: ChangeEventStreamOptions,
): ReadableStream<Uint8Array> {
  try {
    refuseTransactionStreamSource(db);
  } catch (error) {
    options.releaseSubscriberSlot?.();
    throw error;
  }
  // Captured after the refusal, so it is outside any transaction core or a
  // registered guard knows about.
  const inBuildContext = snapshotAsyncContext();
  const inStreamContext = <T>(operation: () => T): T =>
    inBuildContext(() => runOutsideWriteContext(operation));
  const { cursor, tenantScope, manifestHash, locals, request, readAccess } =
    options;
  const requestContext: ChangeFeedRequestContext = {
    locals,
    request,
    db,
    ...(readAccess ? { readAccess } : {}),
  };
  const readerScope = usesPostgresDialect(db)
    ? JSON.stringify([tenantScope.enforced, tenantScope.tenantId])
    : '';
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_EVENTS_HEARTBEAT_MS;

  let unsubscribe: (() => void) | null = null;
  let releaseSubscriberSlot = options.releaseSubscriberSlot ?? null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let capacityWaiter: (() => void) | null = null;
  let closed = false;
  let streamController: ReadableStreamDefaultController<Uint8Array> | null =
    null;

  // Delivery state (see the delivery invariant above).
  /** Highest sequence delivered or passed over; null until the start is fixed. */
  let sentCursor: number | null = null;
  /** Highest sequence a wake-up has announced. */
  let wantedSeq = 0;
  let pumping = false;
  let pumpRequested = false;
  let pumpExhaustive = false;
  let shortReadRetried = false;

  // Captured table authorization (#3020). `null` = no table hook, or not yet
  // resolved (wake-ups are then not pre-filtered; reads still are, below).
  let allowedTableSet: Set<string> | null = null;
  let denyAllTables = false;
  /** True once the table authorization (if any) has been captured. */
  let authorizationSettled = false;
  /** Row-visibility checks in flight for unsequenced signals. */
  let pendingUnsequencedChecks = 0;

  const teardown = () => {
    if (closed) return;
    closed = true;
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    wakeCapacityWaiter();
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    if (releaseSubscriberSlot) {
      releaseSubscriberSlot();
      releaseSubscriberSlot = null;
    }
  };

  /** End the stream; the client reconnects from the last id it received. */
  const closeStream = () => {
    if (closed) return;
    teardown();
    try {
      streamController?.close();
    } catch {
      // Already closed or errored by the platform.
    }
  };

  /** End the stream after a failed read; the client resumes from its last id. */
  const failClosed = (error: unknown) => {
    if (closed) return;
    logger.warn(
      '_events: change-feed read failed; closing the stream so the client resumes from its last delivered id',
      { error: error instanceof Error ? error.message : String(error) },
    );
    closeStream();
  };

  /**
   * Tenant scope, captured table allow-list and the caller's read permissions:
   * the synchronous filters.
   */
  const passesStaticFilters = (entry: {
    table: string;
    tenantId: string | null;
  }): boolean => {
    if (denyAllTables) return false;
    if (!signalVisibleToTenant(entry, tenantScope)) return false;
    if (allowedTableSet && !allowedTableSet.has(entry.table)) return false;
    if (!readAccess) return true;
    // The caller's permissions are captured at open, but the tables they open
    // follow the registry: a model can be activated while a stream is live.
    return allowedTableSet
      ? !readAccess.refused.has(entry.table)
      : readAccess.readable.has(entry.table);
  };

  /** True while the reader has room for at least one more chunk. */
  const hasCapacity = (): boolean => {
    const size = streamController?.desiredSize;
    return size === null || size === undefined || size > 0;
  };

  /**
   * Resolve once the reader has room again (`pull()`), or the stream ends.
   * The connection reads the feed only after this, so an unread connection
   * stops reading instead of buffering every live write.
   */
  const waitForCapacity = (): Promise<void> => {
    if (closed || hasCapacity()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      capacityWaiter = resolve;
    });
  };

  function wakeCapacityWaiter(): void {
    const waiter = capacityWaiter;
    capacityWaiter = null;
    waiter?.();
  }

  /**
   * Read forward from `sentCursor`, emitting what this connection may see.
   * `exhaustive` keeps reading until the feed stops advancing (catch-up);
   * otherwise reading stops once the announced sequence is covered.
   */
  const pumpOnce = async (exhaustive: boolean): Promise<void> => {
    for (;;) {
      if (closed || sentCursor === null || streamController === null) return;
      await waitForCapacity();
      if (closed) return;
      const since = sentCursor;
      // Catch-up reads sequence staged entries first (#2649); wake-up reads
      // were triggered by an already-sequenced entry and stay SELECT-only.
      const page = await readFeedPage(
        db,
        since,
        exhaustive,
        () => !closed,
        readerScope,
      );
      if (closed || page === null) return;
      if (page.resyncRequired) {
        const resyncCursor =
          typeof page.resyncCursor === 'number' &&
          Number.isFinite(page.resyncCursor) &&
          page.resyncCursor >= 0
            ? page.resyncCursor
            : since;
        streamController.enqueue(encodeSseResyncEvent(resyncCursor));
        sentCursor = resyncCursor;
        if (resyncCursor === since) return;
        continue;
      }
      const candidates = page.changes.filter(
        (change) => change.seq > since && passesStaticFilters(change),
      );
      // Row-level visibility (#3020) — the same filter the `_changes` read
      // path applies; never touches the cursor, so a denied entry is passed
      // over rather than re-read forever.
      const deliverable = await filterVisibleChangeFeedEntries(
        requestContext,
        candidates,
      );
      if (closed) return;
      for (const change of deliverable) {
        streamController.enqueue(
          encodeSseEvent({
            table: change.table,
            operation: change.operation,
            rowId: change.rowId,
            tenantId: change.tenantId,
            seq: change.seq,
          }),
        );
      }
      if (page.cursor <= since) {
        // The feed did not move. A wake-up that named a later sequence came
        // from a write this connection cannot see yet: read once more
        // shortly, then leave it to the next signal or heartbeat.
        if (wantedSeq > since) {
          if (!shortReadRetried) {
            shortReadRetried = true;
            scheduleRetry();
          }
        }
        return;
      }
      sentCursor = page.cursor;
      shortReadRetried = false;
      if (!exhaustive && sentCursor >= wantedSeq) return;
    }
  };

  const schedulePump = (exhaustive = false) => {
    if (exhaustive) pumpExhaustive = true;
    pumpRequested = true;
    if (pumping || closed || sentCursor === null) return;
    pumping = true;
    // Detached from the caller's write context: a wake-up can arrive from a
    // commit callback that still holds the database's write queue, and reads
    // that inherited that hold would stop waiting for later transactions —
    // and could then see their uncommitted feed rows. Run in the build
    // context, too: the waking writer's own async state (another package's
    // transaction store) must not reach these reads or their hooks.
    void inStreamContext(async () => {
      try {
        while (pumpRequested && !closed) {
          pumpRequested = false;
          const runExhaustive = pumpExhaustive;
          pumpExhaustive = false;
          await pumpOnce(runExhaustive);
        }
      } catch (error) {
        failClosed(error);
      } finally {
        pumping = false;
      }
    });
  };

  const scheduleRetry = () => {
    if (retryTimer || closed) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      schedulePump();
    }, SHORT_READ_RETRY_MS);
    (retryTimer as { unref?: () => void }).unref?.();
  };

  /**
   * A signal that carries no feed sequence (`seq` not a positive integer) —
   * published by a producer that writes no feed row — is framed directly,
   * as before the ordered cursor read existed, but without an `id:` line:
   * an id would move the client's resume cursor to a value the feed never
   * assigned. Best-effort, like any signal: dropped when the reader is not
   * draining, so it can never grow the buffer.
   */
  const frameUnsequenced = (sig: ChangeSignal) => {
    // Nothing is framed before the connection's authorization is settled:
    // until then the table allow-list is unknown, and an unsequenced signal
    // has no feed read that would apply it later. Such signals are dropped
    // (best-effort, like every signal).
    if (!authorizationSettled) return;
    if (!passesStaticFilters(sig)) return;
    if (closed || !streamController || !hasCapacity()) return;
    const enqueue = () => {
      if (closed || !streamController || !hasCapacity()) return;
      try {
        streamController.enqueue(encodeSseUnsequencedEvent(sig));
      } catch {
        teardown();
      }
    };
    if (!hasChangeFeedEntryVisibilityHook()) {
      enqueue();
      return;
    }
    // Bound the asynchronous row checks a connection can have outstanding,
    // and drop excess signals before asking the hook, so a slow hook cannot
    // make one connection hold an unbounded number of signals.
    if (pendingUnsequencedChecks >= MAX_PENDING_UNSEQUENCED_CHECKS) return;
    pendingUnsequencedChecks++;
    // The publisher's context is the writer's: check visibility in the
    // stream's own context, so the hook cannot read the writer's
    // uncommitted rows.
    void inStreamContext(() => isChangeFeedEntryVisible(requestContext, sig))
      .then((visible) => {
        if (visible) enqueue();
      })
      // Not decided: dropped, as any signal may be.
      .catch(() => {})
      .finally(() => {
        pendingUnsequencedChecks--;
      });
  };

  /**
   * A signal that carries a feed sequence is a wake-up only; the frame comes
   * from the ordered feed read, so its id can never overtake an unsent
   * earlier change.
   */
  const onSignal = (sig: ChangeSignal) => {
    if (closed) return;
    if (!Number.isSafeInteger(sig.seq) || sig.seq <= 0) {
      frameUnsequenced(sig);
      return;
    }
    // Pre-filtering is an optimisation only: a change this connection may not
    // see never needs a read of its own — the next visible wake-up's read
    // passes over it.
    if (!passesStaticFilters(sig)) return;
    if (sentCursor !== null && sig.seq <= sentCursor) return;
    if (sig.seq > wantedSeq) wantedSeq = sig.seq;
    schedulePump();
  };

  const inner = new ReadableStream<Uint8Array>(
    {
      async start(controller) {
        streamController = controller;
        let startCursor = cursor;
        try {
          // (a) Live-forward only: the feed's current head, sampled before
          // subscribing (one bounds read via `denyAllTables`, no row scan).
          // Detached from the caller's write context, like every stream read,
          // so it waits for an open write transaction instead of seeing its
          // uncommitted rows.
          if (startCursor == null) {
            startCursor = await sampleChangeFeedHead(db, () => closed);
          }
          if (closed || startCursor === null) return;
          // (b) Subscribe; see the delivery invariant.
          unsubscribe = subscribeToChangeSignals(db, onSignal);
          if (releaseSubscriberSlot) {
            releaseSubscriberSlot();
            releaseSubscriberSlot = null;
          }
          // (c) Table authorization, captured once for the connection.
          if (hasChangeFeedTableAuthorizerHook()) {
            const allowedTables = await inStreamContext(() =>
              resolveAuthorizedChangeFeedTables(requestContext, undefined),
            );
            // The client may have disconnected while that awaited (#3020 P2);
            // teardown already unsubscribed and released the slot.
            if (closed) return;
            allowedTableSet = allowedTables ? new Set(allowedTables) : null;
            denyAllTables = isChangeFeedDenyAll(allowedTables);
          }
          authorizationSettled = true;
        } catch (error) {
          // A rejected start errors the stream, and cancelling an errored
          // stream never reaches `cancel()` — tear down here or the
          // subscription and any reserved slot stay allocated forever.
          teardown();
          throw error;
        }

        // (d) Reconnection hint and contract advertisement (#1859). The
        // opening frame carries the start as its `id:`, so a client that
        // reconnects before any change frame resumes from where this
        // connection started instead of a later head.
        controller.enqueue(
          encoder.encode(
            `retry: ${EVENTS_RECONNECT_MS}\nid: ${startCursor}\n\n`,
          ),
        );
        if (manifestHash !== undefined) {
          controller.enqueue(encodeSseManifestEvent(manifestHash));
        }

        // (e) Ordered catch-up from the starting cursor. Wake-ups received so
        // far are covered by the same reads.
        sentCursor = startCursor;
        schedulePump(true);

        // (f) Heartbeat keeps intermediaries from idling the connection out,
        // and re-reads when a wake-up is still outstanding. A reader that is
        // not draining gets no heartbeat — its buffer must not grow.
        if (closed) return;
        heartbeat = setInterval(() => {
          if (closed) return;
          if (hasCapacity()) {
            try {
              controller.enqueue(encodeSseComment('heartbeat'));
            } catch {
              teardown();
              return;
            }
          }
          // A bounded durable read once per interval while idle: a change
          // committed with no signal reaching this process (another replica
          // without a notification channel, a lost notification, a write the
          // framework did not signal) is still delivered. Exhaustive, so it
          // also sequences staged PostgreSQL work, and shared with any
          // identical read in flight.
          if (sentCursor !== null && !pumping) schedulePump(true);
        }, heartbeatMs);
        // Do not keep the event loop alive solely for heartbeats.
        (heartbeat as { unref?: () => void }).unref?.();
      },
      pull() {
        // The reader has room again; resume a read that waited for it.
        wakeCapacityWaiter();
      },
      cancel() {
        // Client disconnected (abort) — release the subscription + timers.
        teardown();
      },
    },
    { highWaterMark: EVENTS_STREAM_HIGH_WATER_MARK },
  );

  // The stream handed to the caller pulls from `inner` only when its reader
  // asks for data. That is the one moment a read can be known to wait on the
  // reader's own write transaction: every feed read waits in the database's
  // write queue, so a reader inside a live framework write transaction on the
  // same database, waiting for a frame, would wait for itself — and stall
  // every writer queued behind it. That read is refused with a clear error;
  // building the stream inside a transaction and reading it after commit is
  // fine.
  const innerReader = inner.getReader();
  return new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (holdsWriteQueue(db)) {
          const error = new Error(
            'An _events stream cannot be read inside a framework write ' +
              'transaction on the same database: its feed reads wait for that ' +
              'transaction to finish. Read the stream outside the transaction.',
          );
          teardown();
          void innerReader.cancel(error).catch(() => undefined);
          controller.error(error);
          return;
        }
        return innerReader.read().then(
          ({ value, done }) => {
            if (done) controller.close();
            else controller.enqueue(value);
          },
          (error) => controller.error(error),
        );
      },
      cancel(reason) {
        return innerReader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
}

/**
 * Handle a request against the generated `_events` route.
 *
 * Returns 405 for non-GET; 401 when the request is not authenticated
 * (`authenticateFeedRequest`: fail-closed) or the middleware rejects; 503 when the generator has no
 * database; otherwise a 200 `text/event-stream` response whose body is the
 * live signal stream (built by {@link buildChangeEventStream}).
 */
export async function handleEventsRoute(
  req: Request,
  options: EventsRouteOptions,
): Promise<Response> {
  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Fail-closed (#1540): the signal stream spans every table, so it is never
  // public.
  const authResult = await authenticateFeedRequest(
    req,
    EVENTS_ROUTE_OBJECT_NAME,
    options,
  );
  if (authResult instanceof Response) {
    return authResult;
  }

  if (options.db == null) {
    return new Response(
      JSON.stringify({
        error:
          'Live events unavailable: no database configured for the API generator',
      }),
      { status: 503, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const db = await resolveChangesDb(options.db);
  // Refuse a transaction before any statement runs on it (#5291): the feed
  // table check below would otherwise run inside the caller's transaction.
  try {
    refuseTransactionStreamSource(db);
  } catch (error) {
    return eventStreamStartFailedResponse(error);
  }
  // A raw handle passed straight to the generator may not have gone through
  // framework init; the feed table backs cursor catch-up.
  await ensureChangeFeedTable(db);
  // Capture the tenant scope ONCE at connection open — delivery runs outside
  // any tenant ALS context and must filter against this fixed value. Captured
  // before a subscriber slot is reserved, so nothing between the reservation
  // and the response can fail without releasing it.
  const tenantScope = resolveDispatchTenantScope();
  // Likewise before the reservation: a hand-built request may carry no usable
  // signal, which `AbortSignal.any` would throw on.
  const client = AbortSignal.any(
    [req.signal, authResult.signal].filter(
      (signal) => signal instanceof AbortSignal,
    ),
  );
  const releaseSubscriberSlot = tryReserveChangeEventSubscriberSlot(
    db,
    options.maxSubscribers,
  );
  if (!releaseSubscriberSlot) {
    return eventStreamCapacityExceededResponse();
  }

  // Cursor: Last-Event-ID (reconnection) takes precedence over ?since=.
  // Default = live-forward only (no catch-up), from the head sampled now,
  // before the response: see resolveChangeEventStartCursor.
  let cursor: number;
  try {
    cursor = await resolveChangeEventStartCursor(
      db,
      parseCursor(authResult),
      client,
    );
  } catch (error) {
    releaseSubscriberSlot();
    return eventStreamStartFailedResponse(client.aborted ? undefined : error);
  }
  // The client may have gone while the start was resolved (it can wait for
  // an open embedded transaction): build nothing it would never cancel.
  if (client.aborted) {
    releaseSubscriberSlot();
    return eventStreamStartFailedResponse();
  }

  return new Response(
    buildChangeEventStream(db, {
      cursor,
      tenantScope,
      manifestHash: options.manifestHash,
      releaseSubscriberSlot,
      // REST has no `locals`; the authorization hooks (#3020) identify the
      // principal from the authMiddleware-processed request instead.
      locals: undefined,
      request: authResult,
      ...(options.readAccess ? { readAccess: options.readAccess } : {}),
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    },
  );
}

/**
 * Resolve the catch-up cursor for a request: `Last-Event-ID` header first
 * (what an auto-reconnecting EventSource sends), then `?since=`. Returns a
 * non-negative integer, or `null` for live-forward only.
 */
function parseCursor(req: Request): number | null {
  const lastEventId = req.headers.get('Last-Event-ID');
  if (lastEventId !== null && lastEventId.trim() !== '') {
    const n = Number(lastEventId);
    if (Number.isFinite(n) && n >= 0) return Math.floor(n);
  }

  const since = new URL(req.url).searchParams.get('since');
  if (since !== null && since.trim() !== '') {
    const n = Number(since);
    if (Number.isFinite(n) && n >= 0) return Math.floor(n);
  }

  return null;
}
