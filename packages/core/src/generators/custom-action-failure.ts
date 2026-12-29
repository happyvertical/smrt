/**
 * Server-side half of the custom-action failure contract. It is separate from
 * `custom-action.ts`, which build-time tools load and so cannot import the
 * shared redactor.
 */

import { redactSecretValuesByName } from '@happyvertical/smrt-config';
import type { CustomActionFailure } from './custom-action.js';

/**
 * Detect, validate, and redact an explicitly returned custom-action failure.
 * Unknown return values remain opaque successes. `status` defaults to 400 so
 * REST callers receive non-2xx semantics even when an adapter omits it.
 */
export function normalizeCustomActionFailure(
  value: unknown,
): CustomActionFailure | undefined {
  if (!isRecord(value) || value.ok !== false) return undefined;
  if (typeof value.code !== 'string' || typeof value.message !== 'string') {
    return undefined;
  }

  const status =
    typeof value.status === 'number' &&
    Number.isInteger(value.status) &&
    value.status >= 400 &&
    value.status <= 599
      ? value.status
      : 400;

  return {
    ok: false,
    code: value.code,
    message: redactText(value.message),
    status,
    ...(Object.hasOwn(value, 'details')
      ? { details: redactValue(value.details) }
      : {}),
    ...(typeof value.retryable === 'boolean'
      ? { retryable: value.retryable }
      : {}),
    ...(typeof value.correlationId === 'string'
      ? { correlationId: value.correlationId }
      : {}),
  };
}

function redactValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return redactText(value);
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[REDACTED]';
  seen.add(value);
  if (Array.isArray(value))
    return value.map((entry) => redactValue(entry, seen));
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return '[REDACTED]';
  const result: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value)) {
    result[key] = isSensitiveKey(key)
      ? '[REDACTED]'
      : redactValue(nested, seen);
  }
  return result;
}

function redactText(value: string): string {
  // Limit: `password=a, b` still shows `b`.
  return redactSecretValuesByName(
    value.replace(/\bBearer\s+[^\s,;]+/giu, 'Bearer [REDACTED]'),
    '[REDACTED]',
    /(?:authorization|token|secret|pepper|password|cookie|credential|api[-_]?key)/iu,
    [/(\b(?:token|secret|password|api[_-]?key)=)[^\s&]+/giu],
  );
}

function isSensitiveKey(key: string): boolean {
  return /(?:token|secret|pepper|password|authorization|cookie|credential|api[_-]?key)/iu.test(
    key,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
