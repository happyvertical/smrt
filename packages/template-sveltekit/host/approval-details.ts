/** Keys that only stop the same request running twice; they save nothing. */
const REPEAT_GUARDS = new Set(['idempotencyKey', 'operationId']);
/** Names people know for the models' own field names. */
const NAMED: Record<string, string> = {
  effectiveAt: 'Date',
  id: 'Record',
  qty: 'Quantity',
  sku: 'Product',
};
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
  field === 'id' || /[a-z\d]Id$/.test(field);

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
