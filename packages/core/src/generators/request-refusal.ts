/**
 * The refusal a request's principal is answered with. A leaf module: the
 * object layer throws it too, and must stay loadable in a browser, where
 * `request-principal.ts` and the route generator behind it are not.
 */

/**
 * A refusal decided from the principal. Carries the HTTP status and code the
 * REST error boundary (`normalizeTypedHttpError`) answers with.
 */
export class RequestPrincipalRefusal extends Error {
  readonly status: number;
  readonly code: string;
  readonly publicMessage: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'RequestPrincipalRefusal';
    this.status = status;
    this.code = code;
    this.publicMessage = message;
  }
}

/** 403 `PERMISSION_DENIED`. */
export function permissionDenied(): RequestPrincipalRefusal {
  return new RequestPrincipalRefusal(
    403,
    'PERMISSION_DENIED',
    'Permission denied.',
  );
}
