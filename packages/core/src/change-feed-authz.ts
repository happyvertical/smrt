/**
 * Change-feed table/row authorization seam (issue #3020).
 *
 * The generated `_changes`/`_events` routes authorize on "an authenticated
 * principal" plus tenant scope (`getTenantScopedChangesSince`,
 * `resolveDispatchTenantScope`) — see `change-feed-sensitivity.ts`'s scope
 * note. That is enough to keep one tenant from seeing another's rows, but it
 * cannot express "table X is readable by some principals of the tenant but
 * not others" or "principal P only sees their own rows of table X" (a
 * bay-tablet station versus the back office). `?tables=` was a client-chosen
 * filter, never enforcement: a table the client did not ask for was withheld
 * only because it did not ask, not because it could not have.
 *
 * This module is the consumer-supplied seam that closes that gap, evaluated
 * identically by **every** transport — the generated SvelteKit `_changes`/
 * `_events` routes AND the runtime REST generator's `_changes`/`_events`
 * (`generators/changes-route.ts`, `generators/events-route.ts`) — so no
 * transport can leak what another denies. Two independent hooks,
 * dependency-inverted onto `globalThis` exactly like
 * {@link resolveDispatchTenantScope} (`dispatch/tenant-resolver.ts`) so a
 * consumer app registers them once — wherever it already calls
 * `enableTenancy()`, or its `hooks.server.ts` — with **no change to the
 * generated "DO NOT EDIT" route files' imports**:
 *
 * - `authorizeChangeFeed({ locals, request, tables }) => allowedTables` —
 *   table-level. Its result is INTERSECTED with the client's `?tables=`
 *   filter (never unioned): a table the hook does not name is never queried,
 *   let alone returned, regardless of what the client asked for.
 * - `isChangeFeedEntryVisible({ locals, request, entry }) => boolean` —
 *   row-level, for scope narrower than a whole table (a station sees only its
 *   own rows). Applied per entry, after the table-level filter, before
 *   anything is serialized to the client — including a live `_events` signal,
 *   which never carries a payload but still carries the row id and write
 *   timing the row hook exists to withhold.
 *
 * ## `locals` vs. `request`
 *
 * SvelteKit routes pass both `event.locals` and `event.request`. The REST
 * generator has no `locals` concept, so it passes `locals: undefined` and the
 * `authMiddleware`-processed `Request` (whatever properties/headers the
 * middleware attached) as `request` — a REST-hosting consumer identifies the
 * principal from `request`, not `locals`. Every real caller supplies
 * `request`; it is typed optional only so a low-level unit test can omit it.
 *
 * ## Contributed checks
 *
 * `setChangeFeedEntryVisibility` holds one function, the app's. A package with
 * row rules of its own adds a {@link ChangeFeedVisibilityCheck} with
 * {@link registerChangeFeedVisibilityCheck} instead. An entry is served only
 * when every check and the hook allow it, so a contribution can only narrow
 * the feed. A check is asked about a page at a time and can batch its lookups.
 * A model names the check its table needs with `@smrt({ changeFeedCheck })`; a
 * process that knows the table but has not loaded the check withholds its
 * entries.
 *
 * Both hooks are optional and independent, and both only narrow what the
 * caller's own permissions open. A transport that enforces permissions (the
 * generated SvelteKit routes, and REST with `resolvePrincipal`) passes
 * `readAccess` (`changeFeedReadAccess`): a table is served only to a caller
 * holding `<collection>.read` for the models in it, as those models' list and
 * get are. The table hook may additionally name a table no read permission
 * covers (a model with no generated reads), which is otherwise withheld. On a
 * server whose `authMiddleware` decides alone there is no `readAccess`, and
 * with neither hook registered the feed is authenticated and tenant-scoped
 * only.
 *
 * ## Fail-closed
 *
 * The app's own hook that throws, or returns something other than the
 * documented shape, is treated as authorizing nothing for that call — the same posture
 * {@link resolveDispatchTenantScope} takes for a throwing tenant resolver
 * (fail closed rather than fail the request), and the same *shape* of answer
 * (200, empty `changes`, cursor still advances) the change-feed sensitivity
 * filter (#2937) already gives a request naming only tables it may not see.
 * A 5xx here would tell a caller its own hook is broken, which is
 * indistinguishable from "your hook denied me" from the caller's side and
 * would leak that distinction; the contract that matters — never an
 * unfiltered feed — holds identically either way.
 *
 * A contributed check is different: it looks things up, and a lookup that
 * fails for a moment says nothing about the entry. Hiding the entry while the
 * cursor moves on would lose it for a caller who may see it. So a check that
 * throws, or does not answer once per entry, fails the read: `_changes`
 * answers a generic 500 without a cursor, and `_events` closes before framing
 * anything of that page, so the client resumes from the last id it received.
 * Which check, entry or table it was is in the server log only. A check whose
 * package is not loaded cannot be waited for: the entries of a table that
 * names it stay withheld, which is logged once per table.
 *
 * ## Cursor correctness
 *
 * A client must advance past a denied entry without re-polling it forever. The
 * table, permission and tenant filters are part of the query, so its `LIMIT`
 * counts permitted entries only. Row visibility is decided after the query, so
 * a read continues until the page holds `limit` visible entries or its range
 * ends. The range is `(since, since + 5000]`, or up to the horizon if that is
 * nearer. The cursor is the last
 * visible entry of a full page, and otherwise the end of the range. A short or
 * empty page therefore does not mean the feed is exhausted: a client polls on
 * from every cursor, and has caught up when the cursor stops advancing. The
 * `_events` stream frames visible entries only and keeps its own position to
 * itself.
 *
 * Table denial is implemented via `getChangesSince`'s explicit
 * `denyAllTables` option rather than an empty `tables` array —
 * `getChangesSince` treats an omitted/empty `tables` as "no filter", so an
 * empty array would (perversely) widen the read to everything, and an
 * earlier version of this module instead passed a guaranteed-no-match
 * sentinel table name through the ordinary `table_name IN (...)` path; that
 * broke on PostgreSQL, which rejects a NUL byte in a text parameter, turning
 * a denied request into a 500 instead of the required 200 empty page. A
 * `denyAllTables` request skips the `IN (...)` clause entirely — no
 * synthesized value ever reaches the driver — while still running the same
 * horizon/pruned-cursor computation any other filter does, so the cursor
 * still advances correctly; it just matches zero rows.
 */

import { createLogger } from '@happyvertical/logger';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  type ChangeFeedPage,
  effectiveChangesLimit,
  type GetChangesOptions,
  getChangesSince,
  getTenantScopedChangesSince,
  MAX_CHANGES_LIMIT,
} from './change-feed.js';
import {
  hasRequiredChangeFeedVisibilityChecks,
  tablesMissingRequiredChecks,
} from './change-feed-required-checks.js';

const logger = createLogger({ level: 'info' });

/**
 * Minimal shape shared by a durable {@link ChangeFeedEntry} (`change-feed.ts`)
 * and a live `ChangeSignal` (`change-signals.ts`) — both carry exactly
 * table/row/operation/tenant/seq and nothing else observable, so one
 * visibility hook covers catch-up entries and live signals alike.
 */
export interface ChangeFeedVisibilityEntry {
  table: string;
  rowId: string | null;
  operation: string;
  tenantId: string | null;
  seq: number;
}

/**
 * The requesting principal's context, common to both hooks. `locals` is
 * SvelteKit's `event.locals`, or `undefined` on the REST transport (which has
 * no `locals` concept). `request` is the SvelteKit route's `event.request`,
 * or the REST route's `authMiddleware`-processed `Request` — a
 * REST-hosting consumer identifies the principal from `request`, since
 * `locals` is never populated there. Every generated route supplies
 * `request`; it is optional only so a low-level unit test can omit it.
 */
export interface ChangeFeedRequestContext {
  locals: unknown;
  request?: Request;
  /**
   * What the caller's `<collection>.read` permissions open, set by a transport
   * that enforces permissions (`changeFeedReadAccess`). Absent on a server
   * whose `authMiddleware` decides alone.
   */
  readAccess?: ChangeFeedReadAccess;
  /**
   * The database the feed is read from, set by every feed read. Handed to
   * contributed checks ({@link ChangeFeedVisibilityCheck}), not to the hooks.
   */
  db?: DatabaseInterface;
}

/** The change-feed tables one caller's read permissions open and close. */
export interface ChangeFeedReadAccess {
  /** Tables the caller may read. */
  readonly readable: ReadonlySet<string>;
  /** Tables holding a model the caller may not read; no hook reopens one. */
  readonly refused: ReadonlySet<string>;
}

/** Input to the table-level {@link ChangeFeedTableAuthorizer} hook. */
export interface ChangeFeedTableAuthorizationRequest
  extends ChangeFeedRequestContext {
  /**
   * The client's `?tables=` filter, or `undefined` when it named none (the
   * unrestricted default). On `_events`, which has no `?tables=` param, this
   * is always `undefined` — the hook's answer alone bounds what the
   * connection may ever see.
   */
  tables: string[] | undefined;
}

/**
 * Table-level change-feed authorization hook (#3020). Returns the tables the
 * requester may read from the feed at all; a table it does not name is denied
 * regardless of the client's own `?tables=` filter. Register with
 * {@link setChangeFeedAuthorizer}.
 */
export type ChangeFeedTableAuthorizer = (
  request: ChangeFeedTableAuthorizationRequest,
) => string[] | Promise<string[]>;

/** Input to the row-level {@link ChangeFeedEntryVisibility} hook. */
export interface ChangeFeedEntryVisibilityRequest
  extends ChangeFeedRequestContext {
  entry: ChangeFeedVisibilityEntry;
}

/**
 * Row-level change-feed visibility hook (#3020), for scope narrower than a
 * whole table (a station sees only its own rows). Register with
 * {@link setChangeFeedEntryVisibility}.
 */
export type ChangeFeedEntryVisibility = (
  request: ChangeFeedEntryVisibilityRequest,
) => boolean | Promise<boolean>;

/** Input to a contributed {@link ChangeFeedVisibilityCheck}. */
export interface ChangeFeedVisibilityCheckRequest {
  locals: unknown;
  request?: Request;
  /** The database the feed is read from; absent only on a direct call. */
  db?: DatabaseInterface;
  /** The entries no earlier check has hidden; never empty. */
  entries: readonly ChangeFeedVisibilityEntry[];
}

/**
 * A page-at-a-time visibility check contributed by a package or the app
 * ({@link registerChangeFeedVisibilityCheck}). Returns one boolean per entry,
 * in order; answer `true` for tables the check has no rule for. Only `true`
 * keeps an entry. A check that cannot decide must throw: that, or anything but an
 * array of the same length, fails the read, and the client asks again.
 */
export type ChangeFeedVisibilityCheck = (
  request: ChangeFeedVisibilityCheckRequest,
) => readonly boolean[] | Promise<readonly boolean[]>;

declare global {
  // eslint-disable-next-line no-var
  var __smrtChangeFeedTableAuthorizer: ChangeFeedTableAuthorizer | undefined;
  // eslint-disable-next-line no-var
  var __smrtChangeFeedEntryVisibility: ChangeFeedEntryVisibility | undefined;
  // eslint-disable-next-line no-var
  var __smrtChangeFeedVisibilityChecks:
    | Map<string, ChangeFeedVisibilityCheck>
    | undefined;
}

/**
 * Register the table-level change-feed authorization hook used by both
 * generated routes. `undefined` clears it, restoring the pre-#3020 default
 * (tenant-scoped only, no per-table check).
 */
export function setChangeFeedAuthorizer(
  authorizeChangeFeed: ChangeFeedTableAuthorizer | undefined,
): void {
  globalThis.__smrtChangeFeedTableAuthorizer = authorizeChangeFeed;
}

/**
 * Register the row-level change-feed visibility hook used by both generated
 * routes. `undefined` clears it; checks contributed with
 * {@link registerChangeFeedVisibilityCheck} stay in force either way.
 */
export function setChangeFeedEntryVisibility(
  isChangeFeedEntryVisible: ChangeFeedEntryVisibility | undefined,
): void {
  globalThis.__smrtChangeFeedEntryVisibility = isChangeFeedEntryVisible;
}

/**
 * Contribute a visibility check to every change-feed read, beside the hook of
 * {@link setChangeFeedEntryVisibility} and the checks of other packages. An
 * entry is served only when all of them allow it.
 *
 * @param name - Identifies the check, e.g. `<package>:<rule>`. Registering the
 *   same name again replaces the check (a module evaluated twice).
 * @returns Removes this check, unless the name has been registered again
 */
export function registerChangeFeedVisibilityCheck(
  name: string,
  check: ChangeFeedVisibilityCheck,
): () => void {
  globalThis.__smrtChangeFeedVisibilityChecks ??= new Map();
  const checks = globalThis.__smrtChangeFeedVisibilityChecks;
  checks.set(name, check);
  return () => {
    if (checks.get(name) === check) checks.delete(name);
  };
}

/** Whether a table authorizer is currently registered. */
export function hasChangeFeedTableAuthorizerHook(): boolean {
  return globalThis.__smrtChangeFeedTableAuthorizer !== undefined;
}

/**
 * Whether entries are decided one by one: a row visibility hook or a
 * contributed check is registered, or a table names a check it needs.
 */
export function hasChangeFeedEntryVisibilityHook(): boolean {
  return (
    globalThis.__smrtChangeFeedEntryVisibility !== undefined ||
    (globalThis.__smrtChangeFeedVisibilityChecks?.size ?? 0) > 0 ||
    hasRequiredChangeFeedVisibilityChecks()
  );
}

/**
 * Whether a resolved allow-list means "match no tables" (an explicit empty
 * array — every table was denied or no hook answer was authorized) as
 * opposed to `undefined` (no hook registered — unchanged "no filter"
 * default). Callers pass this through to `getChangesSince`'s
 * `denyAllTables` option rather than an empty `tables` array — see the
 * module docs' "Cursor correctness" section for why.
 */
export function isChangeFeedDenyAll(tables: string[] | undefined): boolean {
  return tables !== undefined && tables.length === 0;
}

/**
 * Whether `name` is a usable change-feed table name: a non-empty string
 * containing no NUL byte. A NUL byte is PostgreSQL's hard failure mode — it
 * rejects one outright in a text parameter — so a hook returning one would
 * otherwise reach the ordinary `table_name IN (...)` clause (built from the
 * hook's OWN answer, not a client-supplied value) and turn a legitimate
 * authorization decision into a 500 instead of the documented fail-closed
 * 200/empty contract. An empty string is equally never a real table name.
 */
function isValidChangeFeedTableName(name: string): boolean {
  return name.length > 0 && !name.includes('\u0000');
}

/**
 * Resolve the tables a request may read from the feed. Under
 * `ctx.readAccess`, only tables the caller's read permissions open are
 * returned; a registered hook may narrow them, and may also name a table that
 * no read permission covers, but never one the caller may not read.
 *
 * Without it, the registered
 * {@link ChangeFeedTableAuthorizer}'s answer intersected with the client's
 * own `?tables=` filter (never widened by it). Returns `requestedTables`
 * unchanged when no hook is registered — the unmodified default behavior —
 * EXCEPT that an explicit empty `requestedTables` (`tables: []`) is
 * normalized to `undefined`: `getChangesSince` (and this module's own
 * {@link isChangeFeedDenyAll}) treat an omitted filter and an empty one as
 * equivalent "no filter", so with no hook registered to actually narrow
 * anything, a client-sent `tables: []` must stay a no-op rather than being
 * read as "deny every table" (#3020 Copilot follow-up).
 *
 * Once a hook is registered, the result is always an explicit array (possibly
 * empty): a throwing or malformed hook fails closed to `[]` (logged, never
 * surfaced as a 5xx — see module docs). A returned table name that is not
 * {@link isValidChangeFeedTableName} (at minimum: contains a NUL byte, or is
 * empty) is treated the same way — the hook's own answer must never be able
 * to reach the database with an unusable value.
 */
export async function resolveAuthorizedChangeFeedTables(
  ctx: ChangeFeedRequestContext,
  requestedTables: string[] | undefined,
): Promise<string[] | undefined> {
  const authorizer = globalThis.__smrtChangeFeedTableAuthorizer;
  const { readAccess, db: _db, ...hookContext } = ctx;
  if (!authorizer) {
    if (readAccess) {
      return withinRequestedTables([...readAccess.readable], requestedTables);
    }
    return requestedTables && requestedTables.length === 0
      ? undefined
      : requestedTables;
  }

  let allowed: string[];
  try {
    const result = await authorizer({
      ...hookContext,
      tables: requestedTables,
    });
    if (
      !Array.isArray(result) ||
      result.some(
        (t) => typeof t !== 'string' || !isValidChangeFeedTableName(t),
      )
    ) {
      logger.error(
        'authorizeChangeFeed() returned a non-string-array or invalid table name; failing closed to no tables',
      );
      return [];
    }
    allowed = readAccess
      ? result.filter((table) => !readAccess.refused.has(table))
      : result;
  } catch (error) {
    logger.error('authorizeChangeFeed() threw; failing closed to no tables', {
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }

  return withinRequestedTables(allowed, requestedTables);
}

/** `allowed`, narrowed to the client's own filter when it sent one. */
function withinRequestedTables(
  allowed: readonly string[],
  requestedTables: string[] | undefined,
): string[] {
  if (!requestedTables || requestedTables.length === 0) return [...allowed];
  const allowedSet = new Set(allowed);
  return requestedTables.filter((table) => allowedSet.has(table));
}

/** The single hook's answer for one entry; fails closed to `false`. */
async function hookAllows(
  hook: ChangeFeedEntryVisibility,
  ctx: ChangeFeedRequestContext,
  entry: ChangeFeedVisibilityEntry,
): Promise<boolean> {
  const { readAccess: _readAccess, db: _db, ...hookContext } = ctx;
  try {
    return (await hook({ ...hookContext, entry })) === true;
  } catch (error) {
    logger.error('isChangeFeedEntryVisible() threw; failing closed to hidden', {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

/** The entries one contributed check keeps; throws when it cannot decide. */
async function keptByCheck<T extends ChangeFeedVisibilityEntry>(
  name: string,
  check: ChangeFeedVisibilityCheck,
  ctx: ChangeFeedRequestContext,
  entries: readonly T[],
): Promise<T[]> {
  const { readAccess: _readAccess, ...checkContext } = ctx;
  let failure = 'did not answer once per entry';
  try {
    const answer = await check({ ...checkContext, entries });
    if (Array.isArray(answer) && answer.length === entries.length) {
      return entries.filter((_entry, index) => answer[index] === true);
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  logger.error('Change feed visibility check failed; the read is refused', {
    check: name,
    error: failure,
  });
  // Can reach a client or an app's error hook, so it names nothing.
  throw new Error('Change feed visibility could not be decided');
}

/** Tables already reported by {@link withoutUncheckedTables}. */
const reportedUnchecked = new Set<string>();

/** `entries` less those of tables whose declared check is not registered. */
function withoutUncheckedTables<T extends ChangeFeedVisibilityEntry>(
  entries: readonly T[],
): T[] {
  const unchecked = tablesMissingRequiredChecks(
    new Set(entries.map(({ table }) => table)),
    (name) => globalThis.__smrtChangeFeedVisibilityChecks?.has(name) ?? false,
  );
  for (const [table, check] of unchecked) {
    if (reportedUnchecked.has(table)) continue;
    reportedUnchecked.add(table);
    logger.error(
      'Change feed entries withheld: the visibility check of their table is not registered',
      { table, check },
    );
  }
  return entries.filter(({ table }) => !unchecked.has(table));
}

/**
 * Whether `entry` is visible to the requester: every contributed
 * {@link ChangeFeedVisibilityCheck} and the {@link ChangeFeedEntryVisibility}
 * hook must allow it. `true` when none is registered — the unmodified default.
 * A hook that throws hides the entry; a check that cannot decide throws (module
 * docs, "Fail-closed"). Neither falls back to visible.
 */
export async function isChangeFeedEntryVisible(
  ctx: ChangeFeedRequestContext,
  entry: ChangeFeedVisibilityEntry,
): Promise<boolean> {
  return (await filterVisibleChangeFeedEntries(ctx, [entry])).length === 1;
}

/**
 * {@link isChangeFeedEntryVisible}, applied to a page of entries in order.
 * Contributed checks are asked first, each once for the whole page; the
 * single hook is then asked per remaining entry. Returns `entries` unchanged
 * (same array reference) when nothing is registered.
 */
export async function filterVisibleChangeFeedEntries<
  T extends ChangeFeedVisibilityEntry,
>(ctx: ChangeFeedRequestContext, entries: readonly T[]): Promise<T[]> {
  if (entries.length === 0 || !hasChangeFeedEntryVisibilityHook()) {
    return entries as T[];
  }
  let visible: readonly T[] = withoutUncheckedTables(entries);
  for (const [name, check] of [
    ...(globalThis.__smrtChangeFeedVisibilityChecks ?? []),
  ]) {
    if (visible.length === 0) return [];
    visible = await keptByCheck(name, check, ctx, visible);
  }
  const hook = globalThis.__smrtChangeFeedEntryVisibility;
  if (!hook) return [...visible];
  const allowed: T[] = [];
  for (const entry of visible) {
    if (await hookAllows(hook, ctx, entry)) allowed.push(entry);
  }
  return allowed;
}

interface AuthorizedChangesInput
  extends Omit<GetChangesOptions, 'tables' | 'denyAllTables' | 'until'>,
    Omit<ChangeFeedRequestContext, 'db'> {
  tables?: string[];
}

/** Sequences one filtered request covers. */
const FILTERED_RANGE = MAX_CHANGES_LIMIT;

/** Smallest page a filtered read fetches; later ones double. */
const MIN_FILTERED_PAGE = 100;

/** Shared implementation behind {@link getAuthorizedChangesSince} and {@link getAuthorizedTenantScopedChangesSince}. */
async function readAuthorized(
  ctx: ChangeFeedRequestContext,
  requestedTables: string[] | undefined,
  options: GetChangesOptions,
  read: (options: GetChangesOptions) => Promise<ChangeFeedPage>,
): Promise<ChangeFeedPage> {
  const effectiveTables = await resolveAuthorizedChangeFeedTables(
    ctx,
    requestedTables,
  );
  const denyAllTables = isChangeFeedDenyAll(effectiveTables);
  const scoped = {
    ...options,
    tables: denyAllTables ? undefined : effectiveTables,
    denyAllTables,
  };
  if (denyAllTables || !hasChangeFeedEntryVisibilityHook()) return read(scoped);

  // Fill the page with visible entries (module docs, "Cursor correctness").
  const limit = effectiveChangesLimit(options.limit);
  const changes: ChangeFeedPage['changes'] = [];
  const until = Math.floor(options.since) + FILTERED_RANGE;
  let cursor = options.since;
  let size = Math.max(limit, MIN_FILTERED_PAGE);
  for (;;) {
    const page = await read({ ...scoped, since: cursor, until, limit: size });
    if (page.resyncRequired) return { ...page, cursor: options.since };
    for (const entry of await filterVisibleChangeFeedEntries(
      ctx,
      page.changes,
    )) {
      changes.push(entry);
      if (changes.length === limit) return { changes, cursor: entry.seq };
    }
    cursor = page.cursor;
    if (page.changes.length < size || cursor >= until)
      return { changes, cursor };
    size = Math.min(size * 2, FILTERED_RANGE);
  }
}

/**
 * {@link getChangesSince}, additionally applying the registered table and
 * row-level authorization hooks (#3020). Used where the tenant filter (if
 * any) is resolved by the caller rather than the active DispatchBus context —
 * the `_events` catch-up replay (both transports), which captures its tenant
 * scope once at connection open, and the REST `_changes` route, which has no
 * DispatchBus tenant context of its own to resolve.
 */
export async function getAuthorizedChangesSince(
  db: DatabaseInterface,
  options: AuthorizedChangesInput,
): Promise<ChangeFeedPage> {
  const { locals, request, readAccess, tables, ...rest } = options;
  return readAuthorized(
    { locals, request, db, ...(readAccess ? { readAccess } : {}) },
    tables,
    rest,
    (scoped) => getChangesSince(db, scoped),
  );
}

/**
 * {@link getTenantScopedChangesSince}, additionally applying the registered
 * table and row-level authorization hooks (#3020). This is what the
 * generated SvelteKit `_changes` route calls.
 *
 * Table authorization narrows `tables` BEFORE the query runs (a denied table
 * is never queried, let alone returned); row visibility filters the fetched
 * page's `changes` AFTER, reading on until the page is full. See the module
 * docs' "Cursor correctness" section.
 */
export async function getAuthorizedTenantScopedChangesSince(
  db: DatabaseInterface,
  options: Omit<AuthorizedChangesInput, 'tenantId'>,
): Promise<ChangeFeedPage> {
  const { locals, request, readAccess, tables, ...rest } = options;
  return readAuthorized(
    { locals, request, db, ...(readAccess ? { readAccess } : {}) },
    tables,
    rest,
    (scoped) => getTenantScopedChangesSince(db, scoped),
  );
}
