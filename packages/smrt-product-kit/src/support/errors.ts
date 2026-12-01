import { SupportApiError } from '@happyvertical/smrt-support-contract';

/**
 * An error the kit turns into an HTTP response. `message` is safe to show to
 * a caller; it never carries configuration, secrets or upstream detail.
 */
export class SupportKitError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'SupportKitError';
  }
}

export const validationError = (message: string) =>
  new SupportKitError(400, 'invalid_request', message);

export const unauthorizedError = (message: string) =>
  new SupportKitError(401, 'unauthorized', message);

export const forbiddenError = (message: string) =>
  new SupportKitError(403, 'forbidden', message);

export const unavailableError = (message: string) =>
  new SupportKitError(503, 'support_unavailable', message);

/** Maps what Work answered to what a product's caller may be told. */
export function mapUpstreamError(err: unknown): never {
  if (err instanceof SupportApiError) {
    if (err.status === 400 || err.status === 422) {
      // Work's code is only passed through when it has the expected shape.
      const code = /^[a-z_]{1,40}$/.test(String(err.code)) ? err.code : null;
      throw validationError(
        code ? `Support request rejected: ${code}` : 'Support request rejected',
      );
    }
    if (err.status === 401 || err.status === 403) {
      throw forbiddenError('Not authorized for this support request');
    }
    if (err.status === 404) {
      throw new SupportKitError(404, 'not_found', 'Support request not found');
    }
    if (err.status === 429) {
      throw new SupportKitError(
        429,
        'rate_limited',
        'Support rate or transcription limit reached; please try again shortly',
        30,
      );
    }
    throw unavailableError(
      'Upstream support service is temporarily unavailable',
    );
  }
  throw err;
}
