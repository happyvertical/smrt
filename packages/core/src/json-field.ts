import { ValidationError } from './errors.js';

/**
 * Runtime shape guard for plain JSON object records (`Record<string, unknown>`).
 * Rejects `null`, arrays, primitives, functions, and boxed/built-in instances
 * such as `Date` or `RegExp`.
 */
export function isJsonRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Create a runtime shape guard for JSON arrays, optionally validating every
 * element with `itemGuard`.
 */
export function isJsonArray<T = unknown>(
  itemGuard?: (item: unknown) => item is T,
): (value: unknown) => value is T[] {
  return (value: unknown): value is T[] =>
    Array.isArray(value) &&
    (itemGuard === undefined || value.every((item) => itemGuard(item)));
}

/**
 * Configuration for {@link parseGuardedJson}, {@link serializeGuardedJson},
 * and {@link createGuardedJsonField}.
 */
export interface GuardedJsonOptions<T> {
  /**
   * Fallback value (or factory) returned when raw data is empty, malformed
   * JSON, or rejected by {@link guard}. Arrays and plain objects are cloned on
   * each read so callers cannot mutate shared fallback state.
   */
  fallback: T | (() => T);
  /**
   * Optional runtime predicate verifying parsed JSON matches `T`.
   */
  guard?: (value: unknown) => value is T;
  /**
   * Field name included in {@link ValidationError} messages when serialization
   * rejects an invalid input with `onInvalid: 'throw'`.
   * @default 'json'
   */
  fieldName?: string;
  /**
   * Human-readable description of the expected shape for validation errors.
   * @default 'a valid JSON value matching the field schema'
   */
  expected?: string;
  /**
   * Behavior of {@link serializeGuardedJson} when given malformed JSON text or
   * a value rejected by {@link guard}.
   * - `'throw'` (default): throws {@link ValidationError.invalidValue} so bad
   *   writes fail closed instead of silently wiping data.
   * - `'fallback'`: serializes the configured {@link fallback}.
   *
   * Reads ({@link parseGuardedJson}) always return the safe cloned fallback so
   * legacy or empty rows never crash model hydration.
   *
   * @default 'throw'
   */
  onInvalid?: 'throw' | 'fallback';
}

function cloneJsonFallback<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => cloneJsonFallback(entry)) as unknown as T;
  }
  if (isJsonRecord(value)) {
    const copy: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key === '__proto__') {
        continue;
      }
      // Define as an own data property so legitimate keys like `'constructor'`
      // and `'prototype'` round-trip faithfully without invoking prototype
      // accessors or dropping stored metadata (#6626 review).
      Object.defineProperty(copy, key, {
        value: cloneJsonFallback(entry),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return copy as T;
  }
  return value;
}

function resolveFallback<T>(fallback: T | (() => T)): T {
  const value =
    typeof fallback === 'function' ? (fallback as () => T)() : fallback;
  return cloneJsonFallback(value);
}

/**
 * Safely parse a JSON-backed string or in-memory value into `T`, validating
 * its runtime shape with `options.guard` and returning a fresh clone of
 * `options.fallback` whenever the input is empty, unparseable, or wrong-shaped.
 */
export function parseGuardedJson<T>(
  raw: unknown,
  options: GuardedJsonOptions<T>,
): T {
  if (raw === null || raw === undefined || raw === '') {
    return resolveFallback(options.fallback);
  }

  let candidate: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return resolveFallback(options.fallback);
    }
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      return resolveFallback(options.fallback);
    }
  }

  if (options.guard && !options.guard(candidate)) {
    return resolveFallback(options.fallback);
  }

  return cloneJsonFallback(candidate as T);
}

/**
 * Validate and serialize a value (or pre-encoded JSON string) for storage in a
 * text-backed JSON column.
 *
 * Accepts either a typed value `T` or a JSON string encoding `T`. When the
 * input is malformed JSON or fails `options.guard`, throws
 * {@link ValidationError} by default (`onInvalid: 'throw'`) or serializes the
 * fallback when `onInvalid: 'fallback'`.
 */
export function serializeGuardedJson<T>(
  value: unknown,
  options: GuardedJsonOptions<T>,
): string {
  const fieldName = options.fieldName ?? 'json';
  const expected =
    options.expected ?? 'a valid JSON value matching the field schema';
  const mode = options.onInvalid ?? 'throw';

  if (value === undefined || value === '') {
    const fallbackValue = resolveFallback(options.fallback);
    if (!options.guard || options.guard(fallbackValue)) {
      return JSON.stringify(fallbackValue) ?? 'null';
    }
  }

  let candidate: unknown = value;
  if (typeof value === 'string') {
    try {
      candidate = JSON.parse(value);
    } catch {
      if (mode === 'fallback') {
        return JSON.stringify(resolveFallback(options.fallback)) ?? 'null';
      }
      throw ValidationError.invalidValue(fieldName, value, expected);
    }
  }

  if (options.guard && !options.guard(candidate)) {
    if (mode === 'fallback') {
      return JSON.stringify(resolveFallback(options.fallback)) ?? 'null';
    }
    throw ValidationError.invalidValue(fieldName, value, expected);
  }

  return JSON.stringify(cloneJsonFallback(candidate as T)) ?? 'null';
}

/**
 * Reusable guarded JSON codec and instance accessor helper for a single field.
 */
export interface GuardedJsonField<T> {
  /** Parse a stored string or raw input value into a validated, cloned `T`. */
  parse(raw: unknown): T;
  /** Validate and serialize a `T` (or JSON string encoding `T`) to JSON text. */
  serialize(value: T | string | null | undefined): string;
  /** Read and parse `instance[property]` safely. */
  read<Host extends object>(instance: Host, property: keyof Host & string): T;
  /** Validate, serialize, and assign `instance[property]`. */
  write<Host extends object>(
    instance: Host,
    property: keyof Host & string,
    value: T | string | null | undefined,
  ): string;
  /** Read-modify-write `instance[property]` through `updater`. */
  update<Host extends object>(
    instance: Host,
    property: keyof Host & string,
    updater: (current: T) => T,
  ): T;
}

/**
 * Create a canonical guarded JSON field helper with typed fallback defaults,
 * runtime shape validation, and safe string serialization.
 *
 * @example
 * ```typescript
 * const metadataJson = guardedJsonRecord({ fieldName: 'metadata' });
 *
 * @smrt()
 * export class Event extends SmrtObject {
 *   metadata: string = '';
 *
 *   getMetadata(): Record<string, unknown> {
 *     return metadataJson.parse(this.metadata);
 *   }
 *
 *   setMetadata(data: Record<string, unknown> | string): void {
 *     this.metadata = metadataJson.serialize(data);
 *   }
 * }
 * ```
 */
export function createGuardedJsonField<T>(
  options: GuardedJsonOptions<T>,
): GuardedJsonField<T> {
  return {
    parse(raw: unknown): T {
      return parseGuardedJson(raw, options);
    },
    serialize(value: T | string | null | undefined): string {
      return serializeGuardedJson(value, options);
    },
    read<Host extends object>(
      instance: Host,
      property: keyof Host & string,
    ): T {
      return parseGuardedJson(
        (instance as Record<string, unknown>)[property],
        options,
      );
    },
    write<Host extends object>(
      instance: Host,
      property: keyof Host & string,
      value: T | string | null | undefined,
    ): string {
      const encoded = serializeGuardedJson(value, {
        ...options,
        fieldName: options.fieldName ?? property,
      });
      (instance as Record<string, unknown>)[property] = encoded;
      return encoded;
    },
    update<Host extends object>(
      instance: Host,
      property: keyof Host & string,
      updater: (current: T) => T,
    ): T {
      const next = updater(
        parseGuardedJson(
          (instance as Record<string, unknown>)[property],
          options,
        ),
      );
      const encoded = serializeGuardedJson(next, {
        ...options,
        fieldName: options.fieldName ?? property,
      });
      (instance as Record<string, unknown>)[property] = encoded;
      return parseGuardedJson(encoded, options);
    },
  };
}

/**
 * Convenience preset for plain-object JSON fields (`Record<string, unknown>`
 * or a narrower record type verified by `guard`). Rejects arrays, `null`, and
 * primitive JSON literals such as `"string"` or `123`.
 */
export function guardedJsonRecord<
  T extends Record<string, unknown> = Record<string, unknown>,
>(
  options: {
    fallback?: T | (() => T);
    guard?: (value: Record<string, unknown>) => value is T;
    fieldName?: string;
    expected?: string;
    onInvalid?: 'throw' | 'fallback';
  } = {},
): GuardedJsonField<T> {
  const recordGuard = (value: unknown): value is T =>
    isJsonRecord(value) && (options.guard ? options.guard(value) : true);
  return createGuardedJsonField<T>({
    fallback: options.fallback ?? (() => ({}) as unknown as T),
    guard: recordGuard,
    fieldName: options.fieldName,
    expected: options.expected ?? 'a plain JSON object',
    onInvalid: options.onInvalid,
  });
}

/**
 * Convenience preset for array-valued JSON fields (`T[]`), optionally checking
 * every element with `itemGuard`. Rejects non-array JSON payloads (`{}`,
 * `null`, strings, numbers).
 */
export function guardedJsonArray<T = unknown>(
  options: {
    itemGuard?: (item: unknown) => item is T;
    fallback?: T[] | (() => T[]);
    fieldName?: string;
    expected?: string;
    onInvalid?: 'throw' | 'fallback';
  } = {},
): GuardedJsonField<T[]> {
  return createGuardedJsonField<T[]>({
    fallback: options.fallback ?? (() => []),
    guard: isJsonArray(options.itemGuard),
    fieldName: options.fieldName,
    expected: options.expected ?? 'a JSON array',
    onInvalid: options.onInvalid,
  });
}
