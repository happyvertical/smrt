import { getPackageConfig } from '@happyvertical/smrt-config';
import type {
  SmrtCollection,
  SmrtListOptions,
  SmrtSelectedRow,
  SmrtSelectField,
} from './collection.js';
import type { SmrtObject } from './object.js';

/** Package-owned projection policy. Configuration supplies no predicates or authority. */
export interface NamedQueryDefinition<
  Allowed extends string,
  Required extends Allowed,
> {
  packageName: string;
  name: string;
  select: readonly Allowed[];
  allowedSelect: readonly Allowed[];
  requiredSelect: readonly Required[];
  batchSize: number;
  maxBatchSize: number;
}

export interface NamedQueryOverride {
  select?: {
    mode: 'extend' | 'restrict' | 'replace';
    fields: readonly string[];
  };
  batchSize?: number;
}

export interface ResolvedNamedQuery<Allowed extends string = string> {
  select: readonly Allowed[];
  batchSize: number;
}

/** Only invariant required columns are guaranteed after an app override. */
export type NamedQueryRow<
  T extends SmrtObject,
  A extends string,
  R extends A,
> = SmrtSelectedRow<T, readonly Extract<R, SmrtSelectField<T>>[]> &
  Partial<SmrtSelectedRow<T, readonly Extract<A, SmrtSelectField<T>>[]>>;

export interface NamedQuery<A extends string, R extends A> {
  resolve(): ResolvedNamedQuery<A>;
  /** One bounded page through the collection's normal projection and scope gates. */
  list<T extends SmrtObject>(
    collection: SmrtCollection<T>,
    options?: Omit<SmrtListOptions<T>, 'select' | 'include'>,
  ): Promise<NamedQueryRow<T, A, R>[]>;
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  ) {
    throw new Error(`Invalid named query ${label}: expected an object`);
  }
  return value as Record<string, unknown>;
}

function keys(
  value: Record<string, unknown>,
  allowed: string[],
  label: string,
) {
  if (Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new Error(`Invalid named query ${label}: unknown option`);
  }
}

function fields(value: unknown, allowed?: ReadonlySet<string>): string[] {
  if (
    !Array.isArray(value) ||
    value.some(
      (item) =>
        typeof item !== 'string' ||
        !/^[A-Za-z_][A-Za-z0-9_]*$/.test(item) ||
        (allowed && !allowed.has(item)),
    ) ||
    new Set(value).size !== value.length
  ) {
    throw new Error('Invalid named query selection');
  }
  return [...value];
}

function bound(value: unknown, maximum: number): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > maximum
  ) {
    throw new Error('Invalid named query batchSize');
  }
  return value;
}

/** Resolve config afresh on every call; descriptors retain no request or collection state. */
export function defineNamedQuery<const A extends string, const R extends A>(
  definition: NamedQueryDefinition<A, R>,
): NamedQuery<A, R> {
  keys(
    record(definition, 'definition'),
    [
      'packageName',
      'name',
      'select',
      'allowedSelect',
      'requiredSelect',
      'batchSize',
      'maxBatchSize',
    ],
    'definition',
  );
  const { packageName, name } = definition;
  if (
    ![packageName, name].every(
      (value) =>
        typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]*$/.test(value),
    )
  ) {
    throw new Error('Invalid named query name');
  }
  const allowed = new Set(fields(definition.allowedSelect));
  const defaults = fields(definition.select, allowed);
  const required = fields(definition.requiredSelect, allowed);
  const maximum = bound(definition.maxBatchSize, Number.MAX_SAFE_INTEGER);
  const defaultBatch = bound(definition.batchSize, maximum);
  const checkRequired = (selection: string[]) => {
    if (
      !selection.length ||
      required.some((field) => !selection.includes(field))
    ) {
      throw new Error(
        'Invalid named query selection: required columns missing',
      );
    }
  };
  checkRequired(defaults);
  const resolve = (): ResolvedNamedQuery<A> => {
    const config = getPackageConfig(packageName);
    let override: Record<string, unknown> = {};
    if (config.queries !== undefined) {
      const queries = record(config.queries, 'queries');
      if (Object.hasOwn(queries, name)) override = record(queries[name], name);
    }
    keys(override, ['select', 'batchSize'], name);
    let select = [...defaults];
    if (override.select !== undefined) {
      const selection = record(override.select, 'select');
      keys(selection, ['mode', 'fields'], 'select');
      const requested = fields(selection.fields, allowed);
      switch (selection.mode) {
        case 'extend':
          select = [...new Set([...defaults, ...requested])];
          break;
        case 'restrict':
          if (requested.some((field) => !defaults.includes(field)))
            throw new Error('Invalid named query restriction');
          select = requested;
          break;
        case 'replace':
          select = requested;
          break;
        default:
          throw new Error('Invalid named query selection mode');
      }
    }
    checkRequired(select);
    return {
      select: Object.freeze(select) as readonly A[],
      batchSize:
        override.batchSize === undefined
          ? defaultBatch
          : bound(override.batchSize, maximum),
    };
  };
  return Object.freeze({
    resolve,
    async list<T extends SmrtObject>(
      collection: SmrtCollection<T>,
      options: Omit<SmrtListOptions<T>, 'select' | 'include'> = {},
    ) {
      const resolved = resolve();
      // Reject JS callers attempting to bypass the descriptor's projection contract.
      if ('select' in options || 'include' in options)
        throw new Error('Named query owns select and include');
      if (
        options.limit !== undefined &&
        (!Number.isSafeInteger(options.limit) ||
          options.limit < 0 ||
          options.limit > resolved.batchSize)
      )
        throw new Error('Invalid named query limit');
      return collection.list({
        ...options,
        limit: options.limit ?? resolved.batchSize,
        select: resolved.select as readonly SmrtSelectField<T>[],
      }) as Promise<NamedQueryRow<T, A, R>[]>;
    },
  });
}
