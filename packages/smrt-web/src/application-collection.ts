import type { ApplicationDataScope } from './application-data.js';
import type { SmrtWebCollectionDefinition, SmrtWebRow } from './index.js';
import {
  fields,
  json,
  MAX_RESULT,
  SEED_AGE_MS,
  snapshotScope,
  text,
} from './view-registry.js';

/** A complete, server-authorized list bound to one hosted collection. */
export interface ApplicationCollectionSeed {
  readonly scope: ApplicationDataScope;
  readonly name: string;
  readonly endpoint: string;
  readonly className: string;
  readonly idField: string;
  readonly objectRef?: string;
  readonly issuedAt: number;
  readonly rows: readonly unknown[];
  readonly revision?: string;
}

/**
 * Return an unchanged revision only after authorizing the complete current list.
 * For an expired seed, retry with a fresh collection read without hydration.
 */
export interface ApplicationCollectionHydration<T extends object> {
  readonly policy: 'protected' | 'public';
  readonly seed: ApplicationCollectionSeed;
  parseRow(input: unknown): SmrtWebRow<T>;
  admit?(
    revision: string,
    signal: AbortSignal,
  ): Promise<
    | { kind: 'unchanged'; revision: string }
    | { kind: 'data'; value: unknown }
    | { kind: 'denied' }
  >;
}

function invalid(): never {
  throw new TypeError('Invalid application collection hydration');
}

function hostedScope(input: ApplicationDataScope) {
  const scope = snapshotScope(input);
  if (scope.mode === 'local') invalid();
  return scope;
}

function identity(definition: SmrtWebCollectionDefinition) {
  return {
    name: text(definition.name),
    endpoint: text(definition.endpoint),
    className: text(definition.className),
    idField: text(definition.idField),
    ...(definition.objectRef !== undefined && {
      objectRef: text(definition.objectRef),
    }),
  };
}

function checkAge(issuedAt: unknown): asserts issuedAt is number {
  if (
    typeof issuedAt !== 'number' ||
    !Number.isSafeInteger(issuedAt) ||
    issuedAt < 0
  )
    invalid();
  const age = Date.now() - issuedAt;
  if (age < 0 || age > SEED_AGE_MS) invalid();
}

function readRows(input: unknown, idField: string) {
  const rows = json(input, MAX_RESULT).value;
  if (!Array.isArray(rows)) invalid();
  const ids = new Set<string>();
  const keys = new Set<string>();
  return rows.map((row) => {
    const record = fields(row);
    const id = text(record.id);
    const key = text(record[idField]);
    if (
      ids.has(id) ||
      keys.has(key) ||
      Object.keys(record).some((field) => field.startsWith('$'))
    )
      invalid();
    ids.add(id);
    keys.add(key);
    return row as SmrtWebRow<Record<string, unknown>>;
  });
}

export function createApplicationCollectionSeed<T extends object>(
  scope: ApplicationDataScope,
  definition: SmrtWebCollectionDefinition<T>,
  rows: readonly SmrtWebRow<T>[],
  revision?: string,
): ApplicationCollectionSeed {
  const collection = identity(definition);
  return Object.freeze({
    scope: hostedScope(scope),
    ...collection,
    issuedAt: Date.now(),
    rows: Object.freeze(readRows(rows, collection.idField)),
    ...(revision !== undefined && { revision: text(revision) }),
  });
}

export function prepareCollectionHydration<T extends object>(
  scope: ApplicationDataScope,
  definition: SmrtWebCollectionDefinition<T>,
  hydration: ApplicationCollectionHydration<T>,
): {
  rows: SmrtWebRow<T>[];
  revision?: string;
  admit?: (signal: AbortSignal) => Promise<SmrtWebRow<T>[]>;
} {
  const collection = identity(definition);
  const options = fields(hydration, ['policy', 'seed', 'parseRow', 'admit']);
  const seed = fields(options.seed, [
    'scope',
    ...Object.keys(collection),
    'issuedAt',
    'rows',
    'revision',
  ]);
  const { policy } = options;
  const parseRow =
    options.parseRow as ApplicationCollectionHydration<T>['parseRow'];
  const admit = options.admit as ApplicationCollectionHydration<T>['admit'];
  const revision =
    seed.revision === undefined ? undefined : text(seed.revision);
  if (
    (policy !== 'protected' && policy !== 'public') ||
    typeof parseRow !== 'function' ||
    (admit !== undefined && typeof admit !== 'function') ||
    ((policy === 'protected' || admit) && !revision) ||
    (policy === 'protected' && !admit) ||
    JSON.stringify(hostedScope(seed.scope as ApplicationDataScope)) !==
      JSON.stringify(hostedScope(scope)) ||
    Object.entries(collection).some(([key, value]) => seed[key] !== value)
  )
    invalid();
  const issuedAt = seed.issuedAt;
  checkAge(issuedAt);

  function parse(input: unknown): SmrtWebRow<T>[] {
    const wire = readRows(input, collection.idField);
    const parsed = readRows(
      wire.map((row) => parseRow(row)),
      collection.idField,
    );
    // The revision covers the original list and its engine keys.
    if (
      parsed.some(
        (row, index) =>
          row.id !== wire[index].id ||
          row[collection.idField] !== wire[index][collection.idField],
      )
    )
      invalid();
    return parsed as SmrtWebRow<T>[];
  }

  const rows = parse(seed.rows);
  checkAge(issuedAt);
  if (!admit || !revision) return { rows, revision };
  return {
    rows: [...rows],
    revision,
    async admit(signal) {
      signal.throwIfAborted();
      checkAge(issuedAt);
      const result = fields(await admit(revision, signal), [
        'kind',
        'revision',
        'value',
      ]);
      signal.throwIfAborted();
      if (result.kind === 'denied' && Object.keys(result).length === 1) {
        throw Object.assign(new Error('Collection access denied'), {
          status: 403,
        });
      }
      if (
        result.kind === 'unchanged' &&
        result.revision === revision &&
        !('value' in result)
      ) {
        checkAge(issuedAt);
        return [...rows];
      }
      if (
        result.kind === 'data' &&
        'value' in result &&
        !('revision' in result)
      ) {
        const current = parse(result.value);
        signal.throwIfAborted();
        return current;
      }
      return invalid();
    },
  };
}
