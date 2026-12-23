import {
  type OperationSchema,
  validateOperationInput,
} from '@happyvertical/smrt-core/operation-surface';

import { moneyText } from './record-tools.js';

/** Keys that only stop the same request running twice; they save nothing. */
const REPEAT_GUARDS = new Set(['idempotencyKey', 'operationId']);
/** Names people know for the models' own field names. */
const NAMED: Record<string, string> = {
  effectiveAt: 'Date',
  id: 'Record',
  qty: 'Quantity',
  sku: 'Product',
};
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
/** `effectiveAt`: a moment, unlike an id that only looks like one. */
const isTime = (field: string) => /[a-z]At$/.test(field);
/** A time as this computer's owner reads it, zone included. */
const localTime = (value: string) =>
  new Date(value).toLocaleString('en-CA', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const MAX_ROWS = 40;
const MAX_VALUE = 300;

const labelOf = (field: string) => {
  const name = field === 'id' ? field : field.replace(/Id$/, '');
  if (Object.hasOwn(NAMED, name)) return NAMED[name];
  const words = name
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const isReference = (field: string) =>
  field === 'id' || (field !== 'sourceId' && /[a-z\d]Id$/.test(field));

const isQuantity = (field: string) => field === 'qty' || field === 'quantity';
/** The stock item a quantity beside it counts, unless a unit is given too. */
const countedItem = (value: object) => {
  const { skuId, unit } = value as { skuId?: unknown; unit?: unknown };
  return typeof skuId === 'string' && !unit ? skuId : undefined;
};

/**
 * What a held change would save, as rows a person can check before approving.
 * Every value is listed: one that is cut or cannot be named says so.
 */
export async function approvalDetails(
  args: Readonly<Record<string, unknown>>,
  namesOf: (ids: readonly string[]) => Promise<ReadonlyMap<string, string>>,
  /** Fields held in minor units, shown as the amount the owner would save. */
  isMoney: (field: string) => boolean = () => false,
  /** What each stock item is counted in, by its id. */
  unitsOf: (
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, string>> = async () => new Map(),
  /** Fields of the owner's own that hold a record of another list. */
  isLink: (field: string) => boolean = () => false,
  /** The currency of an amount that names none. */
  currencyOf: (field: string) => unknown = () => undefined,
): Promise<{ label: string; value: string }[]> {
  const isRecord = (field: string) => isReference(field) || isLink(field);
  const found: {
    label: string;
    field: string;
    value: unknown;
    item?: string;
  }[] = [];
  const walk = (
    value: unknown,
    field: string,
    prefix: string,
    item?: string,
  ) => {
    if (Array.isArray(value) && value.some((v) => v && typeof v === 'object')) {
      value.forEach((entry, index) => {
        walk(entry, field, `${prefix}${labelOf(field)} ${index + 1}: `);
      });
      return;
    }
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length
    ) {
      for (const [key, entry] of Object.entries(value))
        if (field || !REPEAT_GUARDS.has(key))
          walk(entry, key, prefix, countedItem(value));
      return;
    }
    found.push({ label: `${prefix}${labelOf(field)}`, field, value, item });
  };
  if (Object.keys(args).length) walk(args, '', '');
  const ids = found.flatMap(({ field, value }) =>
    isRecord(field) && typeof value === 'string' && value ? [value] : [],
  );
  const names = ids.length ? await namesOf(ids) : new Map<string, string>();
  const items = found.flatMap(({ field, item }) =>
    item && isQuantity(field) ? [item] : [],
  );
  const units = items.length ? await unitsOf(items) : new Map<string, string>();
  const rows = found.map(({ label, field, value, item }) => {
    if (
      value === null ||
      value === undefined ||
      value === '' ||
      (typeof value === 'object' && !Object.keys(value).length)
    )
      return { label, value: '(empty)' };
    if (typeof value === 'boolean')
      return { label, value: value ? 'Yes' : 'No' };
    const text =
      isRecord(field) && typeof value === 'string'
        ? (names.get(value) ?? `Unknown record (${value})`)
        : Array.isArray(value)
          ? value.join(', ')
          : typeof value === 'string' && isTime(field) && isInstant(value)
            ? localTime(value)
            : isMoney(field) && Number.isFinite(Number(value))
              ? moneyText(
                  Number(value),
                  args[`${field}Currency`] ??
                    args.currency ??
                    currencyOf(field),
                )
              : isQuantity(field) && item && units.has(item)
                ? `${String(value)} ${units.get(item)}`
                : String(value);
    return {
      label,
      value:
        text.length > MAX_VALUE
          ? `${text.slice(0, MAX_VALUE)}… (${text.length} characters in all)`
          : text,
    };
  });
  return rows.length > MAX_ROWS
    ? [
        ...rows.slice(0, MAX_ROWS),
        { label: 'More', value: `${rows.length - MAX_ROWS} more values` },
      ]
    : rows;
}

/** An order is called a contract by the operations that act on it. */
const ALIASES: Record<string, readonly string[]> = {
  contract: ['order', 'purchaseorder'],
  line: ['contractlineitem'],
};

/** A real moment in full UTC form: 30 February is not one. */
const isInstant = (value: string) => {
  if (!INSTANT.test(value)) return false;
  const time = new Date(value);
  return (
    !Number.isNaN(time.getTime()) &&
    time.toISOString().slice(0, 19) === value.slice(0, 19)
  );
};

/**
 * Why a proposed change could not succeed, in words the model can act on, or
 * null. A small model sometimes makes up a record id or shortens a date; the
 * owner should never be asked to approve that.
 *
 * `models` are the kinds of record this app can look up, and `find` returns
 * which ids exist there, or null when this person cannot look there. An id of
 * any other kind is left to the tool itself.
 */
export async function changeProblem(
  args: Readonly<Record<string, unknown>>,
  models: readonly string[],
  find: (
    model: string,
    ids: readonly string[],
  ) => Promise<ReadonlySet<string> | null>,
  options: {
    /** The operation's own input schema: recipe operations only. */
    schema?: OperationSchema;
    /** The list a record's own `id` belongs to. */
    model?: string;
    /** The call changes a record, so it has to say what to change. */
    update?: boolean;
    /** The owner's own link fields, with the list each one links to. */
    links?: ReadonlyMap<string, string>;
  } = {},
): Promise<string | null> {
  const invalid = options.schema
    ? validateOperationInput(options.schema, args)
    : null;
  if (invalid) return invalid;
  if (
    options.update &&
    !Object.entries(args).some(
      ([key, value]) => key !== 'id' && value !== undefined,
    )
  )
    return 'This changes nothing. Say which fields to change. To delete the record, use its delete tool; if there is none, tell the owner to delete it on its page.';
  const kinds = models.map((model) => ({
    model,
    name: (model.split(':').at(-1) ?? model).toLowerCase(),
  }));
  const modelsOf = (field: string) => {
    if (field === 'id') return options.model ? [options.model] : [];
    const linked = options.links?.get(field);
    if (linked) return [linked];
    // `fromLocationId` and `locationId` both mean an InventoryLocation.
    const kind = field.slice(0, -2).toLowerCase();
    const wanted = Object.hasOwn(ALIASES, kind) ? ALIASES[kind] : [kind];
    return kinds.flatMap(({ model, name }) =>
      wanted.some((want) => want.endsWith(name) || name.endsWith(want))
        ? [model]
        : [],
    );
  };
  const references: { field: string; value: string }[] = [];
  let date: string | undefined;
  const walk = (value: unknown, field: string) => {
    if (Array.isArray(value)) for (const entry of value) walk(entry, field);
    else if (value && typeof value === 'object')
      for (const [key, entry] of Object.entries(value)) walk(entry, key);
    else if (typeof value !== 'string' || !value) return;
    else if (isReference(field) || options.links?.has(field))
      references.push({ field, value });
    else if (options.schema && isTime(field) && !isInstant(value))
      date ??= field;
  };
  walk(args, '');
  if (date)
    return `${date} must be a full UTC time such as 2026-01-31T12:00:00Z.`;
  for (const { field, value } of references) {
    const places = modelsOf(field);
    if (!places.length) continue;
    const found = await Promise.all(
      places.map((model) => find(model, [value])),
    );
    // A name is never an id, even in a list that cannot be looked up here.
    const isName = options.links?.has(field) && !UUID.test(value);
    if (!isName && found.some((ids) => !ids || ids.has(value))) continue;
    if (options.links?.has(field))
      return `${field} links to a record in another list, and there is no such record. If the user did not name one, make this same change again without ${field}. If they did, look it up by name and use its id. Do not add a record for it.`;
    return `${field} is not the id of such a record in this app. Look the record up by name with a tool first, then use the id from that result.`;
  }
  return null;
}
