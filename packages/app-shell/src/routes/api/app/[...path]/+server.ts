/**
 * `/api/app/<route>` passes through to the user app's generated REST (the
 * worker's own routes, e.g. `/api/app/chores` -> `/api/chores`). The owner, or
 * staff within the models the owner granted them (#5197: reads and writes run
 * as the staff principal, a DELETE is the owner's alone). The copy is named by the `x-shell-target: live|draft`
 * header (default `live`; the query string here belongs to the app's own
 * REST). On live a DELETE does not run: it becomes an Approval and the
 * response is 202 `{ status: 'pending_approval', approvalId, summary, preview }`;
 * on the draft it runs.
 */

import { isPending, runRest } from '#lib/server/builder.js';
import {
  GUEST_MAX_LIST_LIMIT,
  guestPreflight,
  noteGuestRequest,
  runGuestCreate,
  runGuestRead,
  withGuestCors,
} from '#lib/server/guest-access.js';
import { hostFor } from '#lib/server/host.js';
import {
  type Caller,
  callerOf,
  guarded,
  HttpError,
  ident,
  json,
  MAX_BODY_BYTES,
  ownerOf,
  principalOfCaller,
} from '#lib/server/http.js';
import type { VerifiedGuest } from '#lib/server/owner.js';
import {
  EngineError,
  PermissionDeniedError,
  routeFor,
} from '../../../../engine/index.ts';
import type { RequestHandler } from './$types';

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);

/** A route-safe segment: no dot segments, separators or control characters. */
function safeSegment(s: string): boolean {
  if (s === '.' || s === '..' || s.includes('\\') || s.includes('/'))
    return false;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) < 0x20) return false;
  return true;
}

// SvelteKit has decoded `path` once; never decode again (that would let
// `%252e%252e` become `..` after the check).
function appUrl(path: string, search: string): string {
  const segments = path.split('/').filter((s) => s.length > 0);
  if (segments.length === 0 || !segments.every(safeSegment))
    throw new HttpError(400, 'invalid path');
  return `/api/${segments.map(encodeURIComponent).join('/')}${search}`;
}

async function passGuestApp(
  event: Parameters<RequestHandler>[0],
  guest: VerifiedGuest,
): Promise<Response> {
  const method = event.request.method.toUpperCase();
  const segments = (event.params.path ?? '')
    .split('/')
    .filter((s) => s.length > 0);
  if (segments.length === 0 || !segments.every(safeSegment))
    throw new HttpError(400, 'invalid path');

  if (method === 'POST') {
    if (segments.length !== 1) {
      noteGuestRequest(guest.tenantId, false, 'forbidden');
      return withGuestCors(
        json({ error: 'guests cannot call custom actions' }, 403),
        guest.corsOrigin,
        event.request.headers.has('origin'),
      );
    }
    return runGuestCreate(event, guest, { kind: 'route', route: segments[0] });
  }

  if (method !== 'GET' && method !== 'HEAD')
    throw new HttpError(405, 'method not allowed');
  if (segments.length > 2) throw new HttpError(404, 'not found');

  const rawLimit = event.url.searchParams.get('limit');
  let limit = GUEST_MAX_LIST_LIMIT;
  if (rawLimit !== null) {
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed < 1)
      throw new HttpError(400, 'invalid limit');
    limit = Math.min(GUEST_MAX_LIST_LIMIT, parsed);
  }

  return runGuestRead(event, guest, async ({ host, caller }) => {
    const matches = Object.entries(host.def.models).filter(
      ([m, md]) => routeFor(m, md) === segments[0],
    );
    if (matches.length !== 1)
      throw new PermissionDeniedError('permission denied');
    const [model, md] = matches[0];
    const asMethod = (res: Response) =>
      method === 'HEAD'
        ? new Response(null, { status: res.status, headers: res.headers })
        : res;

    if (segments.length === 1) {
      return asMethod(json(await host.list(caller, model, limit)));
    }
    const sub = segments[1];
    if (sub === 'count') {
      return asMethod(json({ count: await host.countRows(caller, model) }));
    }
    if (sub.startsWith('_') || Object.hasOwn(md.methods ?? {}, sub)) {
      throw new PermissionDeniedError('guests cannot call methods');
    }
    const id = ident(sub, 'id');
    try {
      return asMethod(json(await host.get(caller, model, id)));
    } catch (e) {
      if (
        e instanceof EngineError &&
        e.code === 'invalid' &&
        e.message === `no ${model} ${id}`
      ) {
        return asMethod(json({ error: 'not found' }, 404));
      }
      throw e;
    }
  });
}

async function pass(
  event: Parameters<RequestHandler>[0],
  who: Caller,
): Promise<Response> {
  if (who.kind === 'guest') return passGuestApp(event, who.guest);
  const method = event.request.method.toUpperCase();
  if (!METHODS.has(method)) throw new HttpError(405, 'method not allowed');
  let body: string | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const type = event.request.headers.get('content-type') ?? '';
    if (!/^application\/json\b/i.test(type) && method !== 'DELETE')
      throw new HttpError(415, 'send application/json');
    const text = await event.request.text();
    if (text.length > MAX_BODY_BYTES)
      throw new HttpError(413, 'body too large');
    body = text || undefined;
  }
  const url = appUrl(event.params.path ?? '', event.url.search);
  const out = await runRest(
    { method, url, body },
    who.principal,
    'live',
    who.kind === 'staff'
      ? await principalOfCaller(who, (await hostFor('live')).def)
      : undefined,
  );
  if (isPending(out)) return json(out, 202);
  return new Response(out.body, {
    status: out.status,
    headers: { 'content-type': out.contentType, 'cache-control': 'no-store' },
  });
}

/** Record writes that never admit guests (`PUT`, `PATCH`): the owner or staff. */
const record: RequestHandler = guarded(async (event) =>
  pass(event, await callerOf(event)),
);

/** Record reads and public submissions (`GET`, `HEAD`, `POST`): owner, staff, or fail-closed guest. */
const guestCapable: RequestHandler = guarded(async (event) =>
  pass(event, await callerOf(event, { allowGuest: true })),
);

export const OPTIONS: RequestHandler = (event) => guestPreflight(event);
export const GET = guestCapable;
export const HEAD = guestCapable;
export const POST = guestCapable;
export const PUT = record;
export const PATCH = record;
// A delete becomes an approval only the owner can decide: owner only.
export const DELETE: RequestHandler = guarded(async (event) =>
  pass(event, { kind: 'owner', principal: await ownerOf(event) }),
);
