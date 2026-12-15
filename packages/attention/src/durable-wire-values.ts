export const MAX_ID_LENGTH = 128;
export const MAX_TOKEN_LENGTH = 64;
export const ID_PATTERN = '^[A-Za-z0-9][A-Za-z0-9._~-]*$';
export const TOKEN_PATTERN = '^[a-z0-9][a-z0-9._-]*$';

const idPattern = new RegExp(ID_PATTERN, 'u');
const tokenPattern = new RegExp(TOKEN_PATTERN, 'u');

export function isDurableAttentionId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_ID_LENGTH &&
    idPattern.test(value)
  );
}

export function isDurableAttentionSourceId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_TOKEN_LENGTH &&
    tokenPattern.test(value)
  );
}

export function hasFields<K extends string, O extends string = never>(
  value: unknown,
  required: readonly K[],
  optional: readonly O[] = [],
): value is Record<K, unknown> & Partial<Record<O, unknown>> {
  const allowed: readonly string[] = [...required, ...optional];
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    required.every((field) => Object.hasOwn(value, field)) &&
    Object.entries(value).every(
      ([field, entry]) => entry !== undefined && allowed.includes(field),
    )
  );
}
