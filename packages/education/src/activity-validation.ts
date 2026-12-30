export class ActivityValidationError extends Error {
  constructor(
    public readonly path: string,
    problem: string,
  ) {
    super(`${path}: ${problem}`);
    this.name = 'ActivityValidationError';
  }
}

export function invalid(path: string, problem: string): never {
  throw new ActivityValidationError(path, problem);
}

export function record(value: unknown, path: string, fields?: string[]) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    invalid(path, 'expected an object');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    invalid(path, 'expected a plain data object');
  }
  // Copy only own data properties. Never read a supplied accessor or an inherited field.
  const result: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') invalid(path, 'expected string field names');
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !('value' in descriptor)) {
      invalid(`${path}.${key}`, 'expected a data field');
    }
    if (fields && !fields.includes(key)) {
      invalid(`${path}.${key}`, 'unknown field');
    }
    result[key] = descriptor.value;
  }
  return result;
}

export function list<T>(
  value: unknown,
  path: string,
  parse: (entry: unknown, at: string) => T,
  { min = 0, max = 200 } = {},
): T[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    invalid(path, `expected an array with ${min} to ${max} entries`);
  }
  const result: T[] = [];
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'length') continue;
    if (
      typeof key !== 'string' ||
      !/^(0|[1-9]\d*)$/.test(key) ||
      Number(key) >= value.length
    ) {
      invalid(path, 'expected an array of data entries');
    }
  }
  for (let index = 0; index < value.length; index++) {
    const at = `${path}[${index}]`;
    const descriptor = Object.getOwnPropertyDescriptor(value, index);
    if (!descriptor?.enumerable || !('value' in descriptor)) {
      invalid(at, 'expected a data entry');
    }
    result.push(parse(descriptor.value, at));
  }
  return result;
}

export function unique(values: (string | number)[], path: string) {
  const seen = new Set<string | number>();
  values.forEach((value, index) => {
    if (seen.has(value)) invalid(`${path}[${index}]`, 'duplicate entry');
    seen.add(value);
  });
}

export function text(value: unknown, path: string, max = 20_000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    invalid(path, `expected non-empty text of at most ${max} characters`);
  }
  return value;
}

export function id(value: unknown, path: string) {
  const result = text(value, path, 200);
  if (
    !/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(result) ||
    result === 'constructor' ||
    result === 'prototype'
  ) {
    invalid(
      path,
      'expected an identifier using letters, digits, periods, hyphens, underscores, or colons',
    );
  }
  return result;
}

export function number(value: unknown, path: string) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    invalid(path, 'expected a finite number');
  }
  return value === 0 ? 0 : value;
}

export function integer(
  value: unknown,
  path: string,
  min: number,
  max: number,
) {
  const result = number(value, path);
  if (!Number.isSafeInteger(result) || result < min || result > max) {
    invalid(path, `expected an integer from ${min} to ${max}`);
  }
  return result;
}

export const maxItems = 200;
export const maxTextLength = 20_000;

export function closeToInteger(value: number) {
  const tolerance = Math.min(
    1e-9,
    Number.EPSILON * Math.max(1, Math.abs(value)) * 8,
  );
  return Math.abs(value - Math.round(value)) <= tolerance;
}

export function optional<Key extends string, T>(
  input: Record<string, unknown>,
  key: Key,
  path: string,
  parse: (value: unknown, at: string) => T,
): Partial<Record<Key, T>> {
  return input[key] === undefined
    ? {}
    : ({ [key]: parse(input[key], `${path}.${key}`) } as Record<Key, T>);
}
