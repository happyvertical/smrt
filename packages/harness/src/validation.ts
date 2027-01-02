import type { ArtifactReference, JobScope } from './contracts.js';

export function identifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9_.:@/+~-]{0,255}$/.test(value)
  );
}

export function exactKeys(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

export function hasAllowedKeys(
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const allowed = new Set([...required, ...optional]);
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => allowed.has(key))
  );
}

const scopeKeys = [
  'actorId',
  'tenantId',
  'projectId',
  'taskId',
  'claimId',
  'contextId',
  'jobId',
] as const;

export function validScope(value: unknown): value is JobScope {
  return (
    exactKeys(value, scopeKeys) &&
    scopeKeys.every((key) => identifier(value[key]))
  );
}

export function sameScope(left: JobScope, right: unknown): boolean {
  return (
    validScope(right) && scopeKeys.every((key) => left[key] === right[key])
  );
}

export function artifactReference(value: unknown): value is ArtifactReference {
  return (
    exactKeys(value, ['kind', 'ref']) &&
    identifier(value.kind) &&
    identifier(value.ref)
  );
}

export function artifactReferences(
  value: unknown,
): value is readonly ArtifactReference[] {
  return (
    Array.isArray(value) && value.length <= 64 && value.every(artifactReference)
  );
}

export function positiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}
