/**
 * Table columns chosen by role (#3718 record page): the columns a related
 * records table shows for a child model, and the columns of a line-items
 * table. Pure and Node-tested; `deriveScreenRelations` attaches them to each
 * `children` / `items` relation, and `widgets/record-table.ts` re-exports
 * them for hosts that build their own.
 */
import type { RecordListColumn } from '../overview/widgets/data.js';
import { type DeriveScreenFieldsOptions, humanizeLabel } from './fields.js';
import type { FieldRole, ScreenFieldRoles } from './roles.js';
import type { ScreenCollectionDefinition, ScreenPolicy } from './types.js';

/** Roles that render one column each, in table order. */
const COLUMN_ROLE_ORDER: readonly FieldRole[] = [
  'identifier',
  'status',
  'date',
  'party',
  'total',
  'money',
];

/** A records column's role: the first of its roles a table renders specially. */
function renderRole(roles: readonly FieldRole[]): FieldRole | undefined {
  for (const role of [
    'identifier',
    'status',
    'date',
    'money',
    'quantity',
    'party',
    'title',
  ] as const) {
    if (roles.includes(role)) return role;
  }
  return undefined;
}

function eligibleColumns(
  definition: ScreenCollectionDefinition,
  roles: ScreenFieldRoles,
  options: { exclude?: readonly string[]; policy?: ScreenPolicy | null },
): string[] {
  const excluded = new Set(options.exclude ?? []);
  const policy =
    options.policy?.objectRef === definition.objectRef
      ? options.policy
      : undefined;
  return Object.keys(roles).filter((name) => {
    if (excluded.has(name) || !Object.hasOwn(definition.fields, name))
      return false;
    if (!policy) return true;
    return (
      Object.hasOwn(policy.fields, name) &&
      policy.fields[name]?.visibility !== 'hidden'
    );
  });
}

/**
 * Columns a related-records table shows for a child model, chosen by role:
 * identifier (else the title), status, the lead date, a party other than the
 * parent link, and the amount (the record's total, else its first money
 * field). `exclude` drops the FK back to the parent.
 */
export function relatedColumns(
  definition: ScreenCollectionDefinition,
  roles: ScreenFieldRoles,
  options: {
    exclude?: readonly string[];
    max?: number;
    policy?: ScreenPolicy | null;
  } & Pick<DeriveScreenFieldsOptions, 'translate' | 'hasMessage'> = {},
): RecordListColumn[] {
  const max = options.max ?? 4;
  const names = eligibleColumns(definition, roles, options);
  const pick = (role: FieldRole): string | undefined =>
    names.find((name) => roles[name]?.includes(role));
  const chosen: string[] = [];
  const add = (name: string | undefined) => {
    if (name && !chosen.includes(name)) chosen.push(name);
  };
  add(pick('identifier') ?? pick('title'));
  for (const role of COLUMN_ROLE_ORDER) {
    if (role === 'identifier') continue;
    if (role === 'money' && chosen.some((n) => roles[n]?.includes('money')))
      continue;
    if (role === 'date') {
      // The lead date: a business date before the system timestamps.
      add(
        names.find(
          (n) =>
            roles[n]?.includes('date') &&
            n !== 'createdAt' &&
            n !== 'updatedAt',
        ) ?? pick('date'),
      );
      continue;
    }
    add(pick(role));
  }
  return chosen.slice(0, max).map((name) => ({
    key: name,
    ...(definition.fields[name].enumLabels ||
    definition.fields[name].enumLabelKeys
      ? {
          enum: definition.fields[name].enum?.map(String),
          enumLabels: definition.fields[name].enumLabels,
          enumLabelKeys: definition.fields[name].enumLabelKeys,
        }
      : {}),
    label: humanizeColumnLabel(name, definition, options),
    ...(renderRole(roles[name] ?? [])
      ? { role: renderRole(roles[name] ?? []) }
      : {}),
  }));
}

/**
 * Columns of a line-items table: the item (description / title / name),
 * quantity, unit price and the line amount. `unitPrice` is the money field
 * named like a unit price; the amount is the last other money field.
 */
export function lineItemColumns(
  definition: ScreenCollectionDefinition,
  roles: ScreenFieldRoles,
  options: { exclude?: readonly string[]; policy?: ScreenPolicy | null } & Pick<
    DeriveScreenFieldsOptions,
    'translate' | 'hasMessage'
  > = {},
): RecordListColumn[] {
  const names = eligibleColumns(definition, roles, options);
  const textNames = names.filter((n) => definition.fields[n]?.type === 'text');
  const item =
    textNames.find((n) => /^(?:description|title|name|label)$/.test(n)) ??
    textNames.find((n) => roles[n]?.includes('title')) ??
    textNames.find((n) => !roles[n]?.includes('identifier'));
  const quantity = names.find((n) => roles[n]?.includes('quantity'));
  const money = names.filter((n) => roles[n]?.includes('money'));
  const unit = money.find((n) => /unit|price|rate/i.test(n));
  const amount =
    money.find((n) => /^(?:amount|lineTotal|total|lineAmount)$/.test(n)) ??
    [...money].reverse().find((n) => n !== unit);
  const out: RecordListColumn[] = [];
  if (item)
    out.push({
      key: item,
      label: humanizeColumnLabel(item, definition, options),
    });
  if (quantity)
    out.push({
      key: quantity,
      label: humanizeColumnLabel(quantity, definition, options),
      role: 'quantity',
    });
  if (unit)
    out.push({
      key: unit,
      label: humanizeColumnLabel(unit, definition, options),
      role: 'money',
      summarize: false,
    });
  if (amount && amount !== unit)
    out.push({
      key: amount,
      label: humanizeColumnLabel(amount, definition, options),
      role: 'money',
    });
  return out.map((column) => {
    const field = definition.fields[column.key];
    return field.enumLabels || field.enumLabelKeys
      ? {
          ...column,
          enum: field.enum?.map(String),
          enumLabels: field.enumLabels,
          enumLabelKeys: field.enumLabelKeys,
        }
      : column;
  });
}

function humanizeColumnLabel(
  name: string,
  definition: ScreenCollectionDefinition,
  options: { policy?: ScreenPolicy | null } & Pick<
    DeriveScreenFieldsOptions,
    'translate' | 'hasMessage'
  >,
): string {
  const field = definition.fields[name];
  const policy =
    options.policy?.objectRef === definition.objectRef
      ? options.policy.fields[name]
      : undefined;
  const key = policy
    ? Object.hasOwn(policy, 'labelKey')
      ? policy.labelKey
      : undefined
    : typeof field?.label === 'string'
      ? undefined
      : field && Object.hasOwn(field, 'labelKey')
        ? field.labelKey
        : undefined;
  if (typeof key === 'string' && options.translate && options.hasMessage?.(key))
    return options.translate(key);
  return typeof policy?.label === 'string'
    ? policy.label
    : typeof field?.label === 'string'
      ? field.label
      : humanizeLabel(name, field);
}
