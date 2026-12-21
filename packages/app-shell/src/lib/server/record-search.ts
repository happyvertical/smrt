import { FIELD_NAME_PATTERN } from '../../engine/definition.ts';
import { EngineError } from '../../engine/errors.ts';
import type { AppHost } from '../../engine/host.ts';
import { slugFor } from '../../engine/permissions.ts';
import { type EnginePrincipal, holds } from '../../engine/principal.ts';
import {
  defaultRecordSearchField,
  isRecordSearchField,
  isRecordSearchQuery,
  parseRecordLink,
  type RecordSearchInput,
  type RecordSearchResult,
} from '../../engine/record-search-contract.ts';
import { HttpError } from './http.ts';
import { PolicyError } from './owner.ts';

const FIELD_NAME = new RegExp(FIELD_NAME_PATTERN);
const MAX_FIELD_LENGTH = 128;
const RECORD_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const LOCALE = /^[A-Za-z0-9-]{1,35}$/;

const fieldSchema = {
  type: 'string',
  maxLength: MAX_FIELD_LENGTH,
  pattern: FIELD_NAME_PATTERN,
};
export const recordSearchInputSchema = {
  type: 'object',
  properties: {
    query: {
      type: 'string',
      minLength: 1,
      description:
        'A declared choice is matched exactly. Text and integer queries are limited to 400 characters.',
    },
    field: fieldSchema,
    page: {
      type: 'integer',
      minimum: 1,
      maximum: Number.MAX_SAFE_INTEGER,
      default: 1,
    },
    sort: {
      type: 'object',
      properties: {
        field: fieldSchema,
        direction: { type: 'string', enum: ['asc', 'desc'] },
      },
      required: ['field', 'direction'],
      additionalProperties: false,
    },
    where: {
      type: 'object',
      properties: {
        field: fieldSchema,
        id: { type: 'string', pattern: RECORD_ID.source },
      },
      required: ['field', 'id'],
      additionalProperties: false,
    },
    locale: { type: 'string', pattern: LOCALE.source, default: 'en' },
  },
  required: ['query'],
  additionalProperties: false,
};

function invalidSearch(): never {
  throw new HttpError(400, 'Invalid record search.');
}

function objectWith(
  value: unknown,
  keys: string[],
): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null) &&
    Object.keys(value).every((key) => keys.includes(key))
  );
}

function fieldName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_FIELD_LENGTH &&
    FIELD_NAME.test(value)
  );
}

export function recordSearchFromUrl(
  params: URLSearchParams,
): Record<string, unknown> {
  const keys = [
    'search',
    'q',
    'searchField',
    'page',
    'sort',
    'where',
    'locale',
  ];
  for (const key of params.keys()) {
    if (!keys.includes(key) || params.getAll(key).length !== 1) invalidSearch();
  }
  if (params.get('search') !== '1') invalidSearch();
  const page = params.get('page');
  if (page !== null && !/^[1-9]\d{0,15}$/.test(page)) invalidSearch();
  const sort = params.get('sort');
  const where = params.get('where');
  const sortAt = sort?.indexOf(':') ?? -1;
  const whereAt = where?.indexOf(':') ?? -1;
  if ((sort !== null && sortAt < 1) || (where !== null && whereAt < 1))
    invalidSearch();
  return {
    query: params.get('q'),
    field: params.get('searchField') ?? undefined,
    page: page === null ? undefined : Number(page),
    sort:
      sort === null
        ? undefined
        : { field: sort.slice(0, sortAt), direction: sort.slice(sortAt + 1) },
    where:
      where === null
        ? undefined
        : { field: where.slice(0, whereAt), id: where.slice(whereAt + 1) },
    locale: params.get('locale') ?? undefined,
  };
}

/** Authenticate via the transport's current principal and the worker's existing list gate. */
export async function runRecordSearch(
  bind: () => Promise<{ host: AppHost; caller: EnginePrincipal }>,
  model: string,
  args: unknown,
): Promise<RecordSearchResult> {
  let host: AppHost;
  let caller: EnginePrincipal;
  try {
    ({ host, caller } = await bind());
  } catch (error) {
    if (error instanceof PolicyError)
      throw new HttpError(
        error.status,
        'Record search is unavailable to this caller.',
      );
    throw new HttpError(503, 'Could not complete the record search.');
  }
  if (
    caller.kind === 'guest' ||
    !Object.hasOwn(host.def.models, model) ||
    !holds(caller, slugFor(host.def, model, 'list'))
  )
    throw new HttpError(403, 'Record search is unavailable to this caller.');

  const modelDef = host.def.models[model];
  if (
    modelDef.extends ||
    !objectWith(args, Object.keys(recordSearchInputSchema.properties))
  )
    invalidSearch();
  const fields = modelDef.fields;
  const field =
    args.field === undefined ? defaultRecordSearchField(fields) : args.field;
  const { query, sort, where } = args;
  const page = args.page === undefined ? 1 : args.page;
  const locale = args.locale === undefined ? 'en' : args.locale;
  if (
    !fieldName(field) ||
    !Object.hasOwn(fields, field) ||
    !isRecordSearchField(fields[field]) ||
    !isRecordSearchQuery(fields[field], query) ||
    typeof page !== 'number' ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    typeof locale !== 'string' ||
    !LOCALE.test(locale)
  )
    invalidSearch();
  try {
    Intl.getCanonicalLocales(locale);
  } catch {
    invalidSearch();
  }
  const fieldDef = fields[field];
  if (
    (fieldDef.type === 'integer' &&
      (!/^[+-]?\d+$/.test(query) || !Number.isSafeInteger(Number(query)))) ||
    (fieldDef.type === 'choice' && !fieldDef.choices?.includes(query))
  )
    invalidSearch();

  const input: RecordSearchInput = { field, query, page, locale };
  if (sort !== undefined) {
    if (
      !objectWith(sort, ['field', 'direction']) ||
      !fieldName(sort.field) ||
      !Object.hasOwn(fields, sort.field) ||
      fields[sort.field].hidden ||
      fields[sort.field].type === 'json' ||
      (sort.direction !== 'asc' && sort.direction !== 'desc')
    )
      invalidSearch();
    input.sort = { field: sort.field, direction: sort.direction };
  }
  if (where !== undefined) {
    if (
      !objectWith(where, ['field', 'id']) ||
      !fieldName(where.field) ||
      typeof where.id !== 'string' ||
      !RECORD_ID.test(where.id) ||
      !parseRecordLink(`${where.field}:${where.id}`, fields)
    )
      invalidSearch();
    input.where = { field: where.field, id: where.id };
  }
  try {
    return await host.searchRecords(caller, model, input);
  } catch (error) {
    if (
      error instanceof EngineError &&
      (error.code === 'forbidden' || error.code === 'unauthorized')
    )
      throw new HttpError(403, 'Record search is unavailable to this caller.');
    throw new HttpError(503, 'Could not complete the record search.');
  }
}
