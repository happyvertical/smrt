import type { ConfirmGateAsk } from '@happyvertical/smrt-ui/feedback';

/**
 * A page's own form actions as WebMCP tools a person confirms (#6587).
 *
 * The call posts to the action the page's own button posts to, so it has
 * exactly the signed-in person's authority and the same server checks. This
 * module knows neither Svelte nor SvelteKit: the app passes kit's functions in.
 */

/** A value an agent may give, or a form may post. */
export type PageActionValue = string | number | boolean;

/** The checked arguments `plan` receives; an optional one may be missing. */
export type PageActionArgs = Record<string, PageActionValue | undefined>;

/** One argument of a page action tool. */
export interface PageActionToolArg {
  /** What the confirm calls this value. */
  label: string;
  /** JSON type; `string` when left out. */
  type?: 'string' | 'boolean' | 'integer' | 'number';
  /** What the agent reads; the label when left out. Never record text. */
  description?: string;
  optional?: boolean;
  maxLength?: number;
  /**
   * The string values allowed, as the person knows them. The agent sees only
   * `value`: labels are record text, which must stay out of a tool's schema.
   */
  choices?: ReadonlyArray<{ value: string; label: string }>;
}

/** What one call would do, worked out from the page's current data. */
export interface PageActionPlan {
  /** What it acts on, in the person's words. */
  target: string;
  /** The form fields to post. A list posts its name once per value. */
  fields?: Record<
    string,
    PageActionValue | readonly PageActionValue[] | undefined
  >;
  /** The body of a JSON call (`method`). */
  json?: Record<string, unknown>;
  /** Page facts the person must check. Arguments are always listed. */
  details?: ReadonlyArray<{ label: string; value: string }>;
}

/** One form action (or JSON call) of a page, offered to the browser's agent. */
export interface PageActionTool {
  name: string;
  /** Never put record text (titles, names) here. */
  description: string;
  /**
   * The page's form action, `?/archive`, or another route's,
   * `/mail?/approve`. It must be on the page's own origin.
   */
  action: string;
  /** Set for a button that calls a JSON API: `plan` then returns `json`. */
  method?: 'POST' | 'PATCH';
  args?: Record<string, PageActionToolArg>;
  /** The action as a verb phrase ("Remove section") and its button. */
  confirm: { action: string; label: string; destructive?: boolean };
  /**
   * The form posts a one-time key: each confirmed call gets its own. Give the
   * field's name when it is not `idempotencyKey`. A JSON call always sends an
   * `idempotency-key` header.
   */
  idempotent?: boolean | string;
  /**
   * For an action that answers 200 when the work itself failed: read its data
   * and return what went wrong, in words an agent may see, or nothing.
   */
  failure?: (data: Record<string, unknown>) => string | undefined;
  /**
   * Whether a redirect to this place means the action worked. Without it a
   * redirect is reported as an unknown outcome: a page that asks the person to
   * sign in again looks the same as one that saved.
   */
  redirected?: (location: string) => boolean;
  /**
   * What to post, from page data. It runs again after the confirm and the call
   * is refused if the answer changed, so return every version and amount the
   * form posts. Throw {@link PageActionError} for a call the page would not
   * offer.
   */
  plan: (args: PageActionArgs) => PageActionPlan;
}

/**
 * A form action's result, exactly as SvelteKit's `ActionResult`, so kit's own
 * functions can be passed as they are. This package does not import kit.
 */
export type PageActionResult =
  | {
      type: 'success';
      status: number;
      data?: Record<string, unknown>;
      location: string;
    }
  | {
      type: 'failure';
      status: number;
      data?: Record<string, unknown>;
      location: string;
    }
  | { type: 'redirect'; status: number; location: string }
  | {
      type: 'error';
      status?: number;
      // biome-ignore lint/suspicious/noExplicitAny: kit's `App.Error`, which each app declares for itself
      error: any;
      location?: string;
    };

/** The SvelteKit functions this needs; the app imports and passes them. */
export interface PageActionKit {
  /** `deserialize` from `$app/forms`. */
  deserialize: (text: string) => PageActionResult;
  /** `applyAction` from `$app/forms`. */
  applyAction: (result: PageActionResult) => Promise<void>;
  /** `invalidateAll` from `$app/navigation`. */
  invalidateAll: () => Promise<void>;
  /** `goto` from `$app/navigation`. */
  goto: (url: string) => Promise<unknown>;
  /** The page's current data: `() => page.data` with `page` from `$app/state`. */
  pageData: () => unknown;
}

/** Who the page acts for, when another tab can change it: a workspace id. */
export type PageActionScope = string | null | undefined;

/** How a page keeps a confirmed call inside the scope the person saw. */
export interface PageActionScopeOptions {
  /** Read before and after the confirm; the call is refused if it changed. */
  scope?: () => PageActionScope;
  /** Headers that name the confirmed scope, so the server can refuse too. */
  scopeHeaders?: (scope: PageActionScope) => Record<string, string>;
  /** Whether a response means the server is in another scope: a 412, say. */
  isScopeConflict?: (response: Response) => boolean;
}

/** Everything one call needs from the page. */
export interface PageActionHost extends PageActionScopeOptions {
  /** The tool as the page offers it now; undefined once it does not. */
  tool: () => PageActionTool | undefined;
  kit: PageActionKit;
  /** Asks the person: `ConfirmGate`'s `ask`. */
  ask: ConfirmGateAsk;
  /** For a page that fetches its own records: reads them again. */
  reload?: () => Promise<void>;
  /** Words the confirm shows for values that have none of their own. */
  words?: { yes: string; no: string; empty: string };
}

/**
 * Why a call did not work, in words an agent may see. It has the `code`,
 * `status` and `message` of smrt-app-mcp's `HostOperationError`; compare those,
 * not the class.
 */
export class PageActionError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;
  constructor(
    code: string,
    message: string,
    status = 0,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'PageActionError';
    this.code = code;
    this.status = status;
    if (details !== undefined) this.details = details;
  }
}

const refuse = (message: string) =>
  new PageActionError('invalid_request', message);
const changed = (
  message = 'The page changed while waiting. Nothing changed.',
) => new PageActionError('conflict', message);
const NOT_SAVED = 'The change could not be saved.';
const UNKNOWN = 'The outcome is not known. Check the page before trying again.';
const ENGLISH = { yes: 'Yes', no: 'No', empty: '(empty)' };

/** The tool's input schema. It names choices by value, never by label. */
export function pageActionToolSchema(tool: PageActionTool) {
  const args = Object.entries(tool.args ?? {});
  return {
    type: 'object' as const,
    additionalProperties: false,
    properties: Object.fromEntries(
      args.map(([name, arg]) => [
        name,
        {
          type: arg.type ?? 'string',
          description: arg.description ?? arg.label,
          ...(arg.choices?.length
            ? { enum: arg.choices.map((choice) => choice.value) }
            : {}),
          ...(arg.maxLength ? { maxLength: arg.maxLength } : {}),
        },
      ]),
    ),
    required: args.filter(([, arg]) => !arg.optional).map(([name]) => name),
  };
}

function readArg(
  name: string,
  arg: PageActionToolArg,
  value: unknown,
): PageActionValue | undefined {
  if (value === undefined || value === null) {
    if (arg.optional) return undefined;
    throw refuse(`${name} is required.`);
  }
  const type = arg.type ?? 'string';
  const matches =
    type === 'integer'
      ? Number.isSafeInteger(value)
      : type === 'number'
        ? Number.isFinite(value)
        : typeof value === type;
  if (!matches) throw refuse(`${name} must be a valid ${type}.`);
  if (typeof value === 'string') {
    if (!arg.optional && !value.trim()) throw refuse(`${name} is required.`);
    if (arg.maxLength && value.length > arg.maxLength) {
      throw refuse(`${name} is longer than ${arg.maxLength} characters.`);
    }
  }
  if (arg.choices && !arg.choices.some((choice) => choice.value === value)) {
    throw refuse(`${name} is not one of the choices on this page.`);
  }
  return value as PageActionValue;
}

function shown(
  arg: PageActionToolArg,
  value: PageActionValue,
  words: typeof ENGLISH,
): string {
  if (typeof value === 'boolean') return value ? words.yes : words.no;
  const choice = arg.choices?.find((candidate) => candidate.value === value);
  if (choice) {
    // Two records can share a name; the person must see which one this is.
    const shared = arg.choices?.some(
      (other) => other !== choice && other.label === choice.label,
    );
    return shared ? `${choice.label} (${choice.value})` : choice.label;
  }
  return String(value).trim() ? String(value) : words.empty;
}

/** One checked call: what the person is shown and what would be posted. */
export interface PlannedPageAction {
  target: string;
  details: { label: string; value: string }[];
  fields: [string, string][];
  /** The serialized body of a JSON call. */
  body?: string;
}

/** Checks the arguments against the tool and works out the call. */
export function planPageAction(
  tool: PageActionTool,
  input: unknown,
  words: typeof ENGLISH = ENGLISH,
): PlannedPageAction {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw refuse('The arguments must be an object.');
  }
  const given = input as Record<string, unknown>;
  const declared = tool.args ?? {};
  for (const name of Object.keys(given)) {
    if (!Object.hasOwn(declared, name)) {
      throw refuse(`Unknown argument: ${name.slice(0, 64)}.`);
    }
  }
  const args: PageActionArgs = {};
  const listed: { label: string; value: string; chosen: boolean }[] = [];
  for (const [name, arg] of Object.entries(declared)) {
    const value = readArg(
      name,
      arg,
      Object.hasOwn(given, name) ? given[name] : undefined,
    );
    if (value === undefined) continue;
    args[name] = value;
    listed.push({
      label: arg.label,
      value: shown(arg, value, words),
      chosen: Boolean(arg.choices),
    });
  }
  let plan: PageActionPlan;
  try {
    plan = tool.plan(args);
  } catch (error) {
    throw authored(error)
      ? error
      : new PageActionError(
          'operation_failed',
          'This page cannot do that now.',
        );
  }
  return {
    target: plan.target,
    details: [
      ...(plan.details ?? []).map(({ label, value }) => ({ label, value })),
      // The target already names the row the agent picked. Text the agent
      // wrote itself is listed even when it repeats the target.
      ...listed
        .filter((detail) => !detail.chosen || detail.value !== plan.target)
        .map(({ label, value }) => ({ label, value })),
    ],
    fields: Object.entries(plan.fields ?? {}).flatMap(([name, value]) =>
      value === undefined
        ? []
        : (Array.isArray(value) ? value : [value]).map(
            (one): [string, string] => [name, String(one)],
          ),
    ),
    ...(tool.method ? { body: JSON.stringify(plan.json ?? {}) } : {}),
  };
}

/** An error `plan` wrote for the agent; anything else may hold internals. */
function authored(error: unknown): boolean {
  return (
    error instanceof Error &&
    typeof (error as { code?: unknown }).code === 'string' &&
    typeof (error as { status?: unknown }).status === 'number'
  );
}

const FAILURE_CODES: Record<number, string> = {
  400: 'invalid_request',
  401: 'forbidden',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  422: 'invalid_request',
};

const MAX_MESSAGE_LENGTH = 300;

/** The words a failed action gave the person, and nothing else of its data. */
function failureMessage(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined;
  for (const [key, value] of Object.entries(data)) {
    if (!/(message|errors?)$/i.test(key)) continue;
    const text = Array.isArray(value)
      ? value.filter((one) => typeof one === 'string').join(' ')
      : value && typeof value === 'object'
        ? (value as { message?: unknown }).message
        : value;
    if (typeof text === 'string' && text.trim()) return text;
  }
  return undefined;
}

function failed(code: string, message: string | undefined, status = 0) {
  return new PageActionError(
    code,
    (message ?? NOT_SAVED).slice(0, MAX_MESSAGE_LENGTH),
    status,
  );
}

/** Why this result is not a success, or nothing when it is one. */
function problemWith(
  tool: PageActionTool,
  result: PageActionResult,
): PageActionError | undefined {
  if (result.type === 'redirect') {
    return tool.redirected?.(result.location)
      ? undefined
      : new PageActionError(
          'redirected',
          `The page sent the person somewhere else. ${UNKNOWN}`,
          result.status,
        );
  }
  if (result.type === 'success') {
    const problem = tool.failure?.(result.data ?? {});
    return problem ? failed('operation_failed', problem) : undefined;
  }
  const status = result.status ?? 500;
  return failed(
    FAILURE_CODES[status] ?? 'operation_failed',
    // An unexpected error can carry internals; only `fail()` text is authored.
    result.type === 'failure' && status < 500
      ? failureMessage(result.data)
      : undefined,
    status,
  );
}

/** Where the person is. The query can name the record, so it counts. */
const currentPath = () => `${location.pathname}${location.search}`;

/** The action's address, or a refusal when it leaves the page's origin. */
function actionUrl(action: string, path: string): string {
  let url: URL | undefined;
  try {
    // Exactly how the browser resolves `<form action>`, so `//host` and
    // `/\host` are seen as the other origins they are.
    url = new URL(action, new URL(path, location.origin));
  } catch {
    url = undefined;
  }
  if (
    !url ||
    url.origin !== location.origin ||
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new PageActionError(
      'operation_failed',
      'This page tried to send the change to another site. Nothing changed.',
    );
  }
  return url.href;
}

/** Everything the person agreed to, for an exact comparison. */
const fingerprint = (
  tool: PageActionTool,
  url: string,
  planned: PlannedPageAction,
) =>
  JSON.stringify([
    tool.name,
    url,
    tool.method ?? null,
    tool.idempotent ?? false,
    tool.confirm.action,
    tool.confirm.label,
    Boolean(tool.confirm.destructive),
    planned,
  ]);

/**
 * Asks the person, checks the page still says the same, then posts.
 *
 * Resolves with a status only: an action's data can hold a credential or a
 * share link. Everything else is a {@link PageActionError}.
 */
export async function runPageAction(
  host: PageActionHost,
  input: unknown,
  signal?: AbortSignal,
): Promise<{ status: 'done' }> {
  const tool = host.tool();
  if (!tool) {
    throw new PageActionError('not_found', 'This page no longer offers that.');
  }
  // A copy: the caller cannot edit the arguments while the person reads them.
  const args =
    input && typeof input === 'object' && !Array.isArray(input)
      ? { ...input }
      : input;
  const path = currentPath();
  const scope = host.scope?.();
  const url = actionUrl(tool.action, path);
  const planned = planPageAction(tool, args, host.words);
  const agreed = fingerprint(tool, url, planned);

  const allowed = await host.ask({
    action: tool.confirm.action,
    target: planned.target,
    details: planned.details,
    confirmLabel: tool.confirm.label,
    destructive: tool.confirm.destructive,
    signal,
  });
  if (allowed !== true) {
    throw new PageActionError(
      'cancelled_by_person',
      'The person did not confirm, or is answering another request. Nothing changed.',
    );
  }

  // The record can change under an open confirm. Post only what the person saw.
  await refresh(host);
  const current = host.tool();
  if (
    !current ||
    currentPath() !== path ||
    host.scope?.() !== scope ||
    !agrees(host, current, args, path, agreed)
  ) {
    throw changed();
  }
  if (signal?.aborted) {
    throw new PageActionError(
      'cancelled',
      'The call was cancelled. Nothing changed.',
    );
  }

  // The person's yes stands from here on, so an abort no longer stops it:
  // half-stopping a write would leave everyone guessing.
  const result = await post(host, current, url, planned, scope);
  await settle(host, current, url, result, path, scope);
  const problem = problemWith(current, result);
  if (problem) throw problem;
  return { status: 'done' };
}

function agrees(
  host: PageActionHost,
  tool: PageActionTool,
  args: unknown,
  path: string,
  agreed: string,
): boolean {
  try {
    const url = actionUrl(tool.action, path);
    const planned = planPageAction(tool, args, host.words);
    return fingerprint(tool, url, planned) === agreed;
  } catch {
    return false;
  }
}

async function refresh(host: PageActionHost): Promise<void> {
  const before = host.kit.pageData();
  try {
    await host.kit.invalidateAll();
    await host.reload?.();
  } catch {
    // Whatever failed here was not written for an agent to read.
    throw changed('The page could not be read again. Nothing changed.');
  }
  // A navigation or a second reload drops this one without an error, which
  // leaves old data. A page without loads has no data to replace.
  if (
    host.kit.pageData() === before &&
    Object.keys((before as object | null) ?? {}).length > 0
  ) {
    throw changed('The page is changing. Nothing changed.');
  }
}

const RESULT_TYPES = new Set(['success', 'failure', 'redirect', 'error']);

async function post(
  host: PageActionHost,
  tool: PageActionTool,
  url: string,
  planned: PlannedPageAction,
  scope: PageActionScope,
): Promise<PageActionResult> {
  // The app's headers go first, so they can add to ours but never replace one.
  const headers = new Headers(host.scopeHeaders?.(scope));
  headers.set('accept', 'application/json');
  let body: BodyInit;
  if (tool.method) {
    headers.set('content-type', 'application/json');
    headers.set('idempotency-key', crypto.randomUUID());
    body = planned.body ?? '{}';
  } else {
    // The browser writes the content type, with the form's boundary.
    headers.delete('content-type');
    headers.set('x-sveltekit-action', 'true');
    body = formBody(tool, planned.fields);
  }

  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method: tool.method ?? 'POST',
      headers,
      body,
      credentials: 'same-origin',
      cache: 'no-store',
      // An action answers with its redirect as data. A real one could carry
      // what the person confirmed to another place.
      redirect: 'error',
    });
    text = await response.text();
  } catch {
    await host.kit.invalidateAll().catch(() => undefined);
    throw new PageActionError('operation_failed', UNKNOWN);
  }
  if (host.isScopeConflict?.(response)) {
    throw new PageActionError(
      'conflict',
      'The page now acts for someone else. Nothing changed.',
      response.status,
    );
  }
  try {
    if (!tool.method) {
      const result = host.kit.deserialize(text);
      if (!RESULT_TYPES.has(result.type)) throw new Error('not a result');
      return result;
    }
  } catch {
    // Not an action result: a proxy error, or a sign-in page.
    throw failed('operation_failed', undefined, response.status);
  }
  return {
    type: response.ok ? 'success' : 'failure',
    status: response.status,
    data: jsonObject(text),
    location: url,
  };
}

function jsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const data: unknown = JSON.parse(text);
    return data && typeof data === 'object'
      ? (data as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function formBody(
  tool: PageActionTool,
  fields: ReadonlyArray<[string, string]>,
): FormData {
  const body = new FormData();
  for (const [name, value] of fields) body.append(name, value);
  // Its own key: the page's keys last one load, and a reused one replays.
  if (tool.idempotent) {
    body.set(
      tool.idempotent === true ? 'idempotencyKey' : tool.idempotent,
      crypto.randomUUID(),
    );
  }
  return body;
}

/**
 * Where the browser would land after posting to this action: the action's page
 * without its `?/name`, which is also the `location` kit puts on a result.
 */
function landingPath(url: string, result: PageActionResult): string {
  // An older kit sends no location.
  const landing = new URL(result.location ?? url, location.origin);
  if (landing.origin !== location.origin) return '';
  const query = landing.search
    .slice(1)
    .split('&')
    .filter((part) => part && !part.startsWith('/'));
  return `${landing.pathname}${query.length ? `?${query.join('&')}` : ''}`;
}

/** Whether two paths are one page; kit ignores the order of the query too. */
function samePage(one: string, other: string): boolean {
  const [a, b] = [one, other].map((path) => {
    const { pathname, searchParams } = new URL(path, location.origin);
    searchParams.sort();
    return `${pathname}?${searchParams}`;
  });
  return a === b;
}

/**
 * Shows the person what their own click would show, on fresh data. A result
 * belongs to the page its action is on, so another route's is shown there, as
 * kit's `enhance` does, and never on the page that offered the tool.
 */
async function settle(
  host: PageActionHost,
  tool: PageActionTool,
  url: string,
  result: PageActionResult,
  path: string,
  scope: PageActionScope,
): Promise<void> {
  const { kit } = host;
  // Another tab can change the scope at any await. The write is done, but its
  // result is not for the page as it is now.
  const sameScope = () => host.scope?.() === scope;
  const here = () => currentPath() === path && sameScope();
  try {
    if (!sameScope()) return;
    if (result.type === 'redirect') {
      if (here()) await kit.applyAction(result);
      return;
    }
    // An `error` would replace the whole page, so only the agent hears of it.
    const shows = !tool.method && result.type !== 'error';
    const landing = shows ? landingPath(url, result) : path;
    if (landing && !samePage(landing, path)) {
      // The person's own click would have left with them. If they already went
      // somewhere else, let them be. This page is not refreshed first: its
      // record may be gone, and its load would then send them elsewhere.
      if (!here()) return;
      await kit.goto(landing);
      if (!sameScope() || !samePage(landing, currentPath())) return;
      await kit.applyAction(result);
      await kit.invalidateAll();
      return;
    }
    // Fresh versions first, so the agent's next call does not reuse spent ones.
    await kit.invalidateAll();
    if (!sameScope()) return;
    if (shows) {
      if (!landing) return;
      // The person may have moved to another record, which must not show this
      // result. If they leave again, drop it.
      if (currentPath() !== path) await kit.goto(path);
      if (!here()) return;
      await kit.applyAction(result);
    }
    if (here()) await host.reload?.();
  } catch (error) {
    // The write already has its answer. A failed refresh must not read as a
    // failed write, or the agent would do it again.
    console.warn('[smrt-svelte] page refresh after an action failed', error);
  }
}
