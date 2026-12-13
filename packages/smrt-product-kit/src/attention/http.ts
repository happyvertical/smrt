import { OAuthServerError } from '@happyvertical/auth/server';

export const MAX_OAUTH_REQUEST_BYTES = 16 * 1024;
const PRIVATE_HEADERS = {
  'cache-control': 'private, no-store',
  pragma: 'no-cache',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};

export function jsonResponse(value: unknown, status = 200): Response {
  return jsonBody(JSON.stringify(value), status);
}

export function jsonBody(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { ...PRIVATE_HEADERS, 'content-type': 'application/json' },
  });
}

export function emptyResponse(
  status: number,
  headers?: Record<string, string>,
): Response {
  return new Response(null, {
    status,
    headers: { ...PRIVATE_HEADERS, ...headers },
  });
}

export function invalidRequest(): OAuthServerError {
  return new OAuthServerError('invalid_request', 'Invalid Attention request.');
}

export function accessDenied(): OAuthServerError {
  return new OAuthServerError('access_denied', 'Authorization denied.', 403);
}

export async function handleErrors<T>(
  action: () => Promise<T>,
): Promise<T | Response> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof OAuthServerError) {
      return jsonResponse(
        { error: error.error, error_description: error.description },
        error.status,
      );
    }
    return jsonResponse(
      {
        error: 'server_error',
        error_description: 'The Attention request could not be completed.',
      },
      503,
    );
  }
}

/** Keep native callback exceptions out of public OAuth errors. */
export async function readHost<T>(action: () => T | Promise<T>): Promise<T> {
  try {
    return await action();
  } catch {
    throw new Error('Attention host callback failed.');
  }
}

export function assertUniqueParams(params: URLSearchParams): void {
  const seen = new Set<string>();
  for (const key of params.keys()) {
    if (seen.has(key)) throw invalidRequest();
    seen.add(key);
  }
}

function bodyTooLarge(): OAuthServerError {
  return new OAuthServerError(
    'invalid_request',
    'The request body is too large.',
    413,
  );
}

export async function readForm(request: Request): Promise<URLSearchParams> {
  if (Number(request.headers.get('content-length')) > MAX_OAUTH_REQUEST_BYTES)
    throw bodyTooLarge();
  if (
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
      'application/x-www-form-urlencoded' ||
    !request.body
  )
    throw invalidRequest();

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_OAUTH_REQUEST_BYTES) throw bodyTooLarge();
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  } catch (error) {
    // Cancellation of one tee branch must not wait for the untouched fallback body.
    void reader.cancel().catch(() => {});
    throw error instanceof OAuthServerError ? error : invalidRequest();
  } finally {
    reader.releaseLock();
  }
  const params = new URLSearchParams(body);
  assertUniqueParams(params);
  return params;
}
