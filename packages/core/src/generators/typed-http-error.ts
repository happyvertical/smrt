/**
 * Safe serialization boundary for expected model-level client denials.
 *
 * A model may deliberately throw an error carrying a 4xx `status` (for
 * example a policy lock or permission refusal). Those are safe to return as a
 * structured failure. Untyped errors and every 5xx remain opaque so transport
 * layers never turn implementation failures into client-visible detail.
 */
import { notWritableFieldOf } from '../write-input';

export interface TypedHttpFailure {
  code: string;
  message: string;
  ok: false;
  status: number;
  /**
   * The field a write may not change (`VALIDATION_FIELD_NOT_WRITABLE`).
   * Present on that refusal only.
   */
  details?: { field: string };
}

/**
 * Shared structured error envelope across REST, MCP, and CLI transports (#6627).
 */
export type TransportErrorEnvelope = TypedHttpFailure;

const TENANT_ISOLATION_CODE = 'TENANT_ISOLATION_VIOLATION';
const TENANT_ISOLATION_REFUSAL: TypedHttpFailure = Object.freeze({
  code: 'permission_denied',
  message: 'Permission denied.',
  ok: false,
  status: 403,
});

function hasPublicMessage(details: { publicMessage?: unknown }): boolean {
  return (
    typeof details.publicMessage === 'string' &&
    details.publicMessage.length > 0
  );
}

const TENANT_CONTEXT_CODE = 'TENANT_CONTEXT_REQUIRED';
const TENANT_CONTEXT_REFUSAL: TypedHttpFailure = Object.freeze({
  code: TENANT_CONTEXT_CODE,
  message: 'Tenant context required.',
  ok: false,
  status: 403,
});

export function normalizeTypedHttpError(
  error: unknown,
): TypedHttpFailure | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const details = error as {
    code?: unknown;
    publicMessage?: unknown;
    status?: unknown;
  };
  // A row another tenant owns (a save-time ownership check, a filter outside
  // the caller's tenant, a caller whose tenant differs from the active one)
  // is refused like any other permission denial: the answer says nothing
  // about the other tenant or its rows. An isolation error that states its
  // own public message was written for the caller and keeps it.
  if (details.code === TENANT_ISOLATION_CODE && !hasPublicMessage(details)) {
    return TENANT_ISOLATION_REFUSAL;
  }
  // A tenant-scoped operation reached with no tenant is a refusal, not a
  // server fault.
  if (
    details.code === TENANT_CONTEXT_CODE &&
    details.status === undefined &&
    !hasPublicMessage(details)
  ) {
    return TENANT_CONTEXT_REFUSAL;
  }
  const status = details.status;
  if (
    typeof status !== 'number' ||
    !Number.isInteger(status) ||
    status < 400 ||
    status > 499
  ) {
    return undefined;
  }

  const field = notWritableFieldOf(error);
  return {
    code:
      typeof details.code === 'string'
        ? details.code
        : status === 403
          ? 'permission_denied'
          : 'request_rejected',
    message:
      typeof details.publicMessage === 'string' &&
      details.publicMessage.length > 0
        ? details.publicMessage
        : error instanceof Error && error.message.length > 0
          ? error.message
          : 'Request rejected',
    ok: false,
    status,
    ...(field ? { details: { field } } : {}),
  };
}

export interface TransportErrorFallback {
  code?: string;
  message?: string;
  status?: number;
}

/**
 * Normalize an arbitrary thrown value into the canonical structured transport
 * error envelope shared by REST, MCP, and CLI (`--json` / `--format json`).
 *
 * Typed 4xx and tenancy errors retain their normalized code/status; untyped
 * runtime errors resolve to an opaque or caller-supplied fallback envelope.
 */
export function toTransportErrorEnvelope(
  error: unknown,
  fallback: TransportErrorFallback = {},
): TransportErrorEnvelope {
  const typed = normalizeTypedHttpError(error);
  if (typed) {
    return typed;
  }

  const candidate =
    error && typeof error === 'object'
      ? (error as {
          code?: unknown;
          publicMessage?: unknown;
          status?: unknown;
        })
      : undefined;

  if (
    candidate &&
    typeof candidate.code === 'string' &&
    /^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/.test(candidate.code) &&
    typeof candidate.publicMessage === 'string' &&
    candidate.publicMessage.length > 0
  ) {
    const status =
      typeof candidate.status === 'number' &&
      Number.isInteger(candidate.status) &&
      candidate.status >= 400 &&
      candidate.status <= 599
        ? candidate.status
        : (fallback.status ?? 400);
    if (status >= 500) {
      return {
        ok: false,
        code: 'internal_error',
        message: 'Internal server error.',
        status,
      };
    }
    return {
      ok: false,
      code: candidate.code,
      message: candidate.publicMessage,
      status,
    };
  }

  const status = fallback.status ?? 500;
  const code = fallback.code ?? 'internal_error';
  const message =
    fallback.message ??
    (status < 500 && error instanceof Error && error.message.length > 0
      ? error.message
      : 'Internal server error.');

  return {
    ok: false,
    code,
    message,
    status,
  };
}
