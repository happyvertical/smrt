import { SupportKitError, validationError } from './errors.js';

/** Largest accepted support request body: room for a screenshot and a clip. */
export const MAX_SUPPORT_REQUEST_BODY_BYTES = 14 * 1024 * 1024;

function tooLarge(maxBytes: number): SupportKitError {
  return new SupportKitError(
    413,
    'payload_too_large',
    `Request body exceeds ${Math.round(maxBytes / (1024 * 1024))} MiB limit`,
  );
}

/**
 * Reads a request body, refusing more than `maxBytes`. A declared
 * Content-Length over the limit is refused before any byte is read; an
 * undeclared or understated length is caught while streaming.
 */
export async function readBoundedBody(
  request: Request,
  maxBytes: number = MAX_SUPPORT_REQUEST_BODY_BYTES,
): Promise<Uint8Array> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw tooLarge(maxBytes);
  }
  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge(maxBytes);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function readJsonBody(
  request: Request,
  maxBytes: number = MAX_SUPPORT_REQUEST_BODY_BYTES,
): Promise<unknown> {
  const bytes = await readBoundedBody(request, maxBytes);
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw validationError('Request body must be valid JSON');
  }
}

/** Like `readJsonBody`, but an empty body is `{}`. */
export async function readOptionalJsonBody(
  request: Request,
  maxBytes: number = MAX_SUPPORT_REQUEST_BODY_BYTES,
): Promise<unknown> {
  const bytes = await readBoundedBody(request, maxBytes);
  if (bytes.byteLength === 0) return {};
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw validationError('Request body must be valid JSON');
  }
}

export function isJsonContentType(contentType: string | null): boolean {
  return /^application\/(?:[\w.+-]+\+)?json\b/i.test(contentType ?? '');
}
