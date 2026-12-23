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

/**
 * What a held change would save, as rows a person can check before approving.
 * Every value is listed: one that is cut or cannot be named says so.
 */
export async function approvalDetails(
  args: Readonly<Record<string, unknown>>,
  namesOf: (ids: readonly string[]) => Promise<ReadonlyMap<string, string>>,
): Promise<{ label: string; value: string }[]> {
  const found: { label: string; field: string; value: unknown }[] = [];
  const walk = (value: unknown, field: string, prefix: string) => {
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
        if (field || !REPEAT_GUARDS.has(key)) walk(entry, key, prefix);
      return;
    }
    found.push({ label: `${prefix}${labelOf(field)}`, field, value });
  };
  if (Object.keys(args).length) walk(args, '', '');
  const ids = found.flatMap(({ field, value }) =>
    isReference(field) && typeof value === 'string' && value ? [value] : [],
  );
  const names = ids.length ? await namesOf(ids) : new Map<string, string>();
  const rows = found.map(({ label, field, value }) => {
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
      isReference(field) && typeof value === 'string'
        ? (names.get(value) ?? `Unknown record (${value})`)
        : Array.isArray(value)
          ? value.join(', ')
          : typeof value === 'string' &&
              INSTANT.test(value) &&
              !Number.isNaN(Date.parse(value))
            ? localTime(value)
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

/**
 * Why a proposed change could not succeed, in words the model can act on, or
 * null. A small model sometimes makes up a record id or shortens a date; the
 * owner should never be asked to approve that. `models` are the kinds of record
 * this app can look up: an id of any other kind is left to the tool itself.
 */
export async function changeProblem(
  args: Readonly<Record<string, unknown>>,
  models: readonly string[],
  namesOf: (ids: readonly string[]) => Promise<ReadonlyMap<string, string>>,
  options: { instants?: boolean; id?: boolean } = {},
): Promise<string | null> {
  const kinds = models.map((model) =>
    (model.split(':').at(-1) ?? model).toLowerCase(),
  );
  const references: { field: string; value: string }[] = [];
  let date: string | undefined;
  const walk = (value: unknown, field: string) => {
    if (Array.isArray(value)) for (const entry of value) walk(entry, field);
    else if (value && typeof value === 'object')
      for (const [key, entry] of Object.entries(value)) walk(entry, key);
    else if (typeof value !== 'string' || !value) return;
    else if (field === 'id' ? options.id : /[a-z\d]Id$/.test(field)) {
      // `fromLocationId` and `locationId` both mean an InventoryLocation.
      const kind = field.slice(0, -2).toLowerCase();
      if (
        field === 'id' ||
        kinds.some((name) => kind.endsWith(name) || name.endsWith(kind))
      )
        references.push({ field, value });
    } else if (options.instants && /[a-z]At$/.test(field))
      if (!INSTANT.test(value) || Number.isNaN(Date.parse(value)))
        date ??= field;
  };
  walk(args, '');
  if (date)
    return `${date} must be a full UTC time such as 2026-01-31T12:00:00Z.`;
  if (!references.length) return null;
  const names = await namesOf(references.map(({ value }) => value));
  const wrong = references.find(({ value }) => !names.has(value));
  return wrong
    ? `${wrong.field} is not the id of a record in this app. Look the record up by name with a tool first, then use the id from that result.`
    : null;
}
