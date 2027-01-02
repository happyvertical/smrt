// The owner's same-origin JSON transport for document intake: exactly what the
// published review components' `host` contract needs, and nothing else.
//
//   GET  /api/intake/items                          list (state, cursor, limit)
//   POST /api/intake/items                          upload one PDF (multipart `file`)
//   GET  /api/intake/items/:id                      load one item (?cursor)
//   POST /api/intake/items/:id/resolve              close as handled (If-Match)
//   GET  /api/intake/items/:id/evidence/:evidenceId the stored original
//
// Every route requires the owner's own browser session (`session`, which the
// host builds from the verified session locals: a bearer credential, an agent
// or any other principal is refused, nobody at all is 401). Every changing
// request must carry this server's Origin; reads are refused when the browser
// says the request came from another site. Nothing here is reachable from a
// tool, an MCP route or a generic REST route: the owner side of the service is
// handed in by the host and used nowhere else.

import {
  IntakeError,
  type LocalIntake,
  type OwnerSession,
  readPdfUpload,
} from './intake.js';

/** Resolve bodies are `{"requestId": "...", "reason": "..."}`; anything near this size is not one. */
export const MAX_INTAKE_JSON_BYTES = 4096;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function statusOf(code: IntakeError['code']): number {
  switch (code) {
    case 'unauthenticated':
      return 401;
    case 'forbidden':
      return 403;
    case 'not_found':
      return 404;
    case 'stale':
      return 412;
    case 'precondition_required':
      return 428;
    case 'invalid':
      return 400;
    case 'too_large':
      return 413;
    case 'unsupported':
      return 415;
    default:
      return 503;
  }
}

const baseHeaders = {
  'cache-control': 'private, no-store',
  'x-content-type-options': 'nosniff',
} as const;

/** A JSON answer that carries only what the caller needs; never an error's text. */
export const intakeJson = (
  value: unknown,
  status = 200,
  headers: Record<string, string> = {},
) => Response.json(value, { status, headers: { ...baseHeaders, ...headers } });

/** Failure as a status and a stable code; never a message from below. */
export function intakeFailureResponse(error: unknown): Response {
  const code = error instanceof IntakeError ? error.code : 'unavailable';
  return intakeJson({ code }, statusOf(code));
}

/** What a request handler is given: the request and its parsed address. */
export interface IntakeRequestEvent {
  request: Request;
  url: URL;
}

export interface IntakeApiOptions {
  /**
   * The owner session of this request, or a thrown `IntakeError`
   * (`unauthenticated`, `forbidden`). `changing` also demands this server's
   * Origin.
   */
  session(event: IntakeRequestEvent, changing: boolean): Promise<OwnerSession>;
  owner: LocalIntake['owner'];
  /** Where the routes are mounted; `/api/intake` when left out. */
  base?: string;
}

/** Read at most `limit` bytes of the body, whatever `Content-Length` says. */
async function readBounded(request: Request, limit: number): Promise<string> {
  if (Number(request.headers.get('content-length') ?? 0) > limit)
    throw new IntakeError('too_large', 'That request is too large.');
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new IntakeError('too_large', 'That request is too large.');
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

const isPdf = (mediaType: string, bytes: Uint8Array) =>
  mediaType === 'application/pdf' &&
  [0x25, 0x50, 0x44, 0x46, 0x2d].every((value, i) => bytes[i] === value);

/** Headers for the stored original: it must never run as a page of this app. */
export function evidenceHeaders(
  mediaType: string,
  bytes: Uint8Array,
): Record<string, string> {
  const pdf = isPdf(mediaType, bytes);
  return {
    ...baseHeaders,
    // Only a verified PDF is shown inline (the viewer frames it); anything
    // else downloads as opaque bytes. The name is fixed, never the client's.
    'content-type': pdf ? 'application/pdf' : 'application/octet-stream',
    'content-disposition': pdf
      ? 'inline; filename="document.pdf"'
      : 'attachment; filename="document.bin"',
    // No script, style, frame, form or fetch from the document; only this
    // app may frame it. (`sandbox` is left out on purpose: it stops the
    // browsers' built-in PDF viewers from drawing the file at all.)
    'content-security-policy':
      "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
    'cross-origin-resource-policy': 'same-origin',
    'referrer-policy': 'no-referrer',
    'content-length': String(bytes.byteLength),
  };
}

export function createIntakeApi(options: IntakeApiOptions) {
  /** A cross-site request the browser itself labels as such is refused, reads included. */
  const sameSite = (event: IntakeRequestEvent) => {
    const site = event.request.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin' && site !== 'none')
      throw new IntakeError('forbidden', 'Only the owner can do this.');
  };

  async function upload(event: IntakeRequestEvent) {
    const session = await options.session(event, true);
    const file = await readPdfUpload(event.request);
    const requestId = event.request.headers.get('idempotency-key');
    const kept = await options.owner.upload(session, {
      ...file,
      ...(requestId === null ? {} : { requestId }),
    });
    return intakeJson({ id: kept.id, duplicate: kept.duplicate }, 202);
  }

  async function list(event: IntakeRequestEvent) {
    const session = await options.session(event, false);
    const query = event.url.searchParams;
    const limit = query.get('limit');
    const page = await options.owner.list(session, {
      state: query.get('state') ?? undefined,
      cursor: query.get('cursor') ?? undefined,
      limit: limit === null ? undefined : Number(limit),
    });
    return intakeJson(page);
  }

  async function load(event: IntakeRequestEvent, id: string) {
    const session = await options.session(event, false);
    const loaded = await options.owner.load(
      session,
      id,
      event.url.searchParams.get('cursor') ?? undefined,
    );
    return intakeJson(loaded, 200, { etag: loaded.etag });
  }

  async function resolve(event: IntakeRequestEvent, id: string) {
    const session = await options.session(event, true);
    if (
      !/^application\/json\b/i.test(
        event.request.headers.get('content-type') ?? '',
      )
    )
      throw new IntakeError('unsupported', 'Send JSON.');
    let body: unknown;
    try {
      body = JSON.parse(
        await readBounded(event.request, MAX_INTAKE_JSON_BYTES),
      );
    } catch (error) {
      if (error instanceof IntakeError) throw error;
      throw new IntakeError('invalid', 'That request could not be read.');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new IntakeError('invalid', 'That request could not be read.');
    await options.owner.resolve(session, {
      itemId: id,
      etag: event.request.headers.get('if-match') ?? undefined,
      requestId: (body as { requestId?: unknown }).requestId,
      reason: (body as { reason?: unknown }).reason,
    });
    return intakeJson({ resolved: true });
  }

  async function evidence(
    event: IntakeRequestEvent,
    id: string,
    evidenceId: string,
  ) {
    const session = await options.session(event, false);
    const found = await options.owner.evidence(session, id, evidenceId);
    return new Response(found.bytes as BodyInit, {
      status: 200,
      headers: evidenceHeaders(found.mediaType, found.bytes),
    });
  }

  /** The one entry point behind the `/api/intake/**` route. */
  async function handle(event: IntakeRequestEvent): Promise<Response> {
    const method = event.request.method;
    const pathname = event.url.pathname;
    let end = pathname.length;
    while (end > 0 && pathname[end - 1] === '/') end--;
    const path = pathname.slice(0, end);
    const base = options.base ?? '/api/intake';
    const match = path.startsWith(`${base}/`)
      ? /^items(?:\/([^/]+)(?:\/(resolve)|\/evidence\/([^/]+))?)?$/.exec(
          path.slice(base.length + 1),
        )
      : null;
    if (!match) return intakeJson({ code: 'not_found' }, 404);
    const [, id, resolving, evidenceId] = match;
    if (id !== undefined && !UUID.test(id))
      return intakeJson({ code: 'not_found' }, 404);
    if (evidenceId !== undefined && !UUID.test(evidenceId))
      return intakeJson({ code: 'not_found' }, 404);
    const allowed = resolving ? 'POST' : id === undefined ? 'GET, POST' : 'GET';
    if (!allowed.split(', ').includes(method))
      return intakeJson({ code: 'method_not_allowed' }, 405, {
        allow: allowed,
      });
    try {
      sameSite(event);
      if (id === undefined)
        return method === 'POST' ? await upload(event) : await list(event);
      if (resolving) return await resolve(event, id);
      if (evidenceId !== undefined)
        return await evidence(event, id, evidenceId);
      return await load(event, id);
    } catch (error) {
      return intakeFailureResponse(error);
    }
  }

  return { handle };
}

export type IntakeApi = ReturnType<typeof createIntakeApi>;
