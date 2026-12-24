import { buildI18nSnapshot } from '@happyvertical/smrt-svelte/i18n/server';
import { getRegisteredDefault } from '@happyvertical/smrt-ui/i18n/server';
import { applicationCatalog } from '../../i18n/application.js';
import { languageCookie, resolveRequestLocale } from '../../i18n/locales.js';
import { M } from '../../i18n/messages.js';
// Shared plumbing for the shell's JSON routes: owner session required,
// same-origin for writes, bounded JSON bodies, errors without internals.

import { LocalServiceRefusal as HttpError } from '@happyvertical/smrt-cli/local-services';
import { error as kitError } from '@sveltejs/kit';
import type { EnginePrincipal } from '../../engine/index.ts';
import { EngineError, METHOD_CODE_DENIED } from '../../engine/index.ts';
import {
  admitShellGuest,
  type GuestEventLike,
  hasSessionCookie,
  resolveGuestCorsOrigin,
  withGuestCors,
} from './guest-access.ts';
import {
  guestPrincipalFor,
  isOwner,
  PolicyError,
  type Principal,
  principalFor,
  principalFromLocals,
  requireOwner,
  staffPrincipalFor,
  staffRoleOf,
  type VerifiedGuest,
} from './owner.ts';

export const MAX_BODY_BYTES = 1_000_000;

/** Shared, so a refusal of backup or phone access is one of these too. */
export { HttpError };

export function json(data: unknown, status = 200, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

interface EventLike extends GuestEventLike {
  request: Request;
  url: URL;
  locals: Parameters<typeof principalFromLocals>[0];
}

const guestCorsByEvent = new WeakMap<
  object,
  { corsOrigin: string | null; hadOrigin: boolean }
>();

/** Writes must come from this origin (cookie sessions are ambient). */
export function assertSameOrigin(event: EventLike): void {
  const method = event.request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
  const origin = event.request.headers.get('origin');
  const site = event.request.headers.get('sec-fetch-site');
  if (
    origin !== null
      ? origin !== event.url.origin
      : site === 'cross-site' || site === 'same-site'
  )
    throw new HttpError(403, 'cross-origin request refused');
}

/** The verified owner of the request, or a 401/403. */
export async function ownerOf(event: EventLike): Promise<Principal> {
  assertSameOrigin(event);
  return requireOwner(principalFromLocals(event.locals));
}

/** The verified authenticated caller of a shell route (owner or staff). */
export type AuthenticatedCaller =
  | { kind: 'owner'; principal: Principal }
  | { kind: 'staff'; principal: Principal };

/** The verified caller of a record route (#5197): owner, staff, or fail-closed guest. */
export type Caller =
  | AuthenticatedCaller
  | { kind: 'guest'; guest: VerifiedGuest; corsOrigin: string | null };

export interface CallerOptions {
  /**
   * True ONLY on the 6 guest-capable record handlers (`/api/shell/records/[model]`
   * `GET`/`POST`, `/api/shell/records/[model]/[id]` `GET`, and `/api/app/[...path]`
   * `GET`/`HEAD`/`POST`). Cookie-bearing requests NEVER take the guest branch.
   */
  allowGuest?: boolean;
}

/**
 * The verified owner, staff member, or (when `allowGuest: true` and NO session
 * cookie is present) fail-closed guest caller of the request.
 */
export function callerOf(
  event: EventLike,
  options: { allowGuest: true },
): Promise<Caller>;
export function callerOf(
  event: EventLike,
  options?: { allowGuest?: false },
): Promise<AuthenticatedCaller>;
export async function callerOf(
  event: EventLike,
  options?: CallerOptions,
): Promise<Caller> {
  const principal = principalFromLocals(event.locals);
  const cookiePresent = hasSessionCookie(event);
  if (!options?.allowGuest || principal !== null || cookiePresent) {
    assertSameOrigin(event);
    if (!principal) throw new PolicyError(401, 'sign in first', 'sign_in');
    if (await isOwner(principal)) return { kind: 'owner', principal };
    if ((await staffRoleOf(principal)) !== null)
      return { kind: 'staff', principal };
    throw new PolicyError(
      403,
      'you are not a member of this app',
      'not_member',
    );
  }

  // Session-less request on a guest-capable record route: check cross-origin
  // allow-list BEFORE guest admission, and NEVER relax `assertSameOrigin`
  // unless `Origin` exactly matches one of the addressed tenant's origins.
  const rawOrigin = event.request.headers.get('origin');
  const hadOrigin = rawOrigin !== null;
  let corsOrigin: string | null = null;
  if (rawOrigin !== null && rawOrigin !== event.url.origin) {
    corsOrigin = await resolveGuestCorsOrigin(event);
    guestCorsByEvent.set(event, { corsOrigin, hadOrigin: true });
    if (corsOrigin === null) {
      throw new HttpError(403, 'cross-origin request refused');
    }
  } else {
    guestCorsByEvent.set(event, { corsOrigin: null, hadOrigin });
    const method = event.request.method.toUpperCase();
    if (method !== 'POST' && method !== 'GET' && method !== 'HEAD') {
      assertSameOrigin(event);
    } else if (method === 'POST') {
      assertSameOrigin(event);
    }
  }

  const guest = await admitShellGuest(event, corsOrigin);
  return { kind: 'guest', guest, corsOrigin };
}

/**
 * The engine principal a record route acts as: the owner's (every slug of the
 * app), the staff member's (only what the owner's grants allow), or the
 * verified guest's (`read` / `create` ceiling). Never built from a request.
 */
export function principalOfCaller(
  caller: Caller,
  def: Parameters<typeof principalFor>[1],
  hostVersion = -1,
): Promise<EnginePrincipal> | EnginePrincipal {
  if (caller.kind === 'owner') return principalFor(caller.principal, def);
  if (caller.kind === 'staff')
    return staffPrincipalFor(caller.principal, caller.principal.tenantId, def);
  return guestPrincipalFor(caller.guest, def, hostVersion);
}

/** A page `load`'s refusal: the policy error's status as a SvelteKit error page. */
export async function loadError(
  e: unknown,
  event?: NativePresentationEvent,
): Promise<never> {
  if (e instanceof PolicyError) {
    const reason = e.presentation;
    const known =
      reason === 'sign_in' ||
      reason === 'owner_only' ||
      reason === 'not_member';
    const message =
      event && known
        ? await nativeText(event, `app_shell.native.policy.${reason}`)
        : e.message;
    kitError(e.status, message);
  }
  throw e;
}

export async function readJson(
  request: Request,
  maxBytes = MAX_BODY_BYTES,
): Promise<Record<string, unknown>> {
  const type = request.headers.get('content-type') ?? '';
  if (!/^application\/json\b/i.test(type))
    throw new HttpError(415, 'send application/json');
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'body too large');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'body is not valid JSON');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new HttpError(400, 'body must be a JSON object');
  return value as Record<string, unknown>;
}

/** Like readJson, but an empty body is `{}` (for routes whose body is optional). */
export async function readOptionalJson(
  request: Request,
): Promise<Record<string, unknown>> {
  const text = await request.clone().text();
  return text.trim() ? readJson(request) : {};
}

const ENGINE_STATUS: Record<string, number> = {
  invalid: 400,
  not_found: 404,
  unauthorized: 401,
  forbidden: 403,
  refused: 409,
  changes_waiting: 409,
  approval_required: 409,
  migration_failed: 409,
  worker_crashed: 503,
  unavailable: 503,
  stale_fence: 409,
};

/**
 * app-runtime's refusal of a write on a device that must not write to its
 * vault account (#4810). Told by its code: the runtime may be another copy.
 */
function vaultRefusal(error: unknown): { error: string; code: string } | null {
  const { code, publicMessage } = (error ?? {}) as Record<string, unknown>;
  return code === 'must_restore_first' && typeof publicMessage === 'string'
    ? { error: publicMessage, code }
    : null;
}

/** Turn a thrown error into a response that carries no stack or internals. */
export function errorResponse(error: unknown): Response {
  if (error instanceof PolicyError)
    return json({ error: error.message }, error.status);
  if (error instanceof HttpError)
    return json({ error: error.message }, error.status);
  if (error instanceof EngineError)
    return json(
      {
        ...error.details,
        error: error.message,
        // A cap or entitlement refusal's own code survives; every other code is the engine's.
        code:
          error.details?.code === 'app_limit' ||
          error.details?.code === METHOD_CODE_DENIED
            ? error.details.code
            : error.code,
      },
      ENGINE_STATUS[error.code] ?? 400,
    );
  const refused = vaultRefusal(error);
  if (refused) return json(refused, 409);
  // biome-ignore lint/suspicious/noConsole: message only, never a stack or body
  console.error(
    'shell route failed:',
    error instanceof Error ? error.message : 'unknown error',
  );
  return json({ error: 'internal error' }, 500);
}

/** Wrap a handler so thrown errors become JSON responses. */
export function guarded<E extends EventLike>(
  handler: (event: E) => Promise<Response>,
): (event: E) => Promise<Response> {
  return async (event) => {
    try {
      return await handler(event);
    } catch (error) {
      const res = errorResponse(error);
      const cors = guestCorsByEvent.get(event);
      return cors ? withGuestCors(res, cors.corsOrigin, cors.hadOrigin) : res;
    }
  };
}

class InvalidIdentifier extends HttpError {
  constructor(readonly parameter: string) {
    super(400, `invalid ${parameter}`);
  }
}

/** Segment-safe model / id parameter. */
export function ident(value: string | undefined, what: string): string {
  if (!value || !/^[A-Za-z0-9_.:-]{1,128}$/.test(value))
    throw new InvalidIdentifier(what);
  return value;
}

/** Validate the page ID using the same parser and status as the JSON route. */
export async function assertNativeRecordId(
  value: string,
  event: NativePresentationEvent,
): Promise<void> {
  try {
    ident(value, 'id');
  } catch (cause) {
    if (!(cause instanceof InvalidIdentifier)) throw cause;
    kitError(
      cause.status,
      await nativeText(event, 'app_shell.native.record.invalid_id'),
    );
  }
}

/** Same locale policy as the owning layout, including actions before a layout load. */
export interface NativePresentationEvent {
  url: URL;
  request: Request;
  cookies: { get(name: string): string | undefined };
  locals: {
    tenantId?: string | null;
    i18n?: { messages: Record<string, string> };
  };
}
export async function nativeSnapshot(event: NativePresentationEvent) {
  return (
    event.locals.i18n ??
    buildI18nSnapshot({
      locale: resolveRequestLocale({
        explicit: event.url.searchParams.get('lang'),
        cookie: event.cookies.get(languageCookie),
        acceptLanguage: event.request.headers.get('accept-language'),
      }),
      defaultLocale: 'en',
      tenantId: event.locals.tenantId ?? null,
      catalog: applicationCatalog,
    })
  );
}

export async function nativeText(
  event: NativePresentationEvent,
  key: keyof typeof M,
): Promise<string> {
  const snapshot = await nativeSnapshot(event);
  return snapshot.messages[M[key]] ?? getRegisteredDefault(M[key]) ?? key;
}
