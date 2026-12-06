import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
// Which columns a list shows, and how a cell reads.
import { fieldLabel, recordLabel } from './fields.ts';
import { formatMoney } from './money.ts';
import type { FieldDef, ModelInfo, RecordRow } from './types.ts';

export interface Column {
  name: string;
  label: string;
  def: FieldDef;
}

/** Visible fields, the long free-form ones last, at most `max` columns. */
export function selectColumns(
  model: Pick<ModelInfo, 'fields'>,
  max = 5,
): Column[] {
  const cols = Object.entries(model.fields)
    .filter(([, d]) => !d.hidden)
    .map(([name, def]) => ({ name, label: fieldLabel(name, def), def }));
  const plain = cols.filter((c) => c.def.type !== 'json');
  return plain.slice(0, max);
}

/** Newest first by creation time (ties keep the server order). */
export function orderByCreated<T extends { createdAt?: string | null }>(
  rows: T[],
): T[] {
  return rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) => {
      const x = a.row.createdAt ?? '';
      const y = b.row.createdAt ?? '';
      if (x === y) return a.i - b.i;
      return x < y ? 1 : -1;
    })
    .map((e) => e.row);
}

/**
 * The date field a model's rows are ordered by: the first visible date field,
 * preferring one named like the record's own date (date, when, day...).
 */
export function mainDateField(
  model: Pick<ModelInfo, 'fields'> | undefined,
): string | null {
  const dates = Object.entries(model?.fields ?? {}).filter(
    ([, d]) => d.type === 'date' && !d.hidden,
  );
  const own = dates.find(([name, d]) =>
    /^(date|day|when|start|starts?_?at|on)$/i.test(
      (d.label ?? name).replace(/[\s_-]/g, ''),
    ),
  );
  return (own ?? dates[0])?.[0] ?? null;
}

/**
 * Rows in list order: by the model's main date, newest first (rows with no
 * date last), else newest created first. Ties keep the creation order.
 */
export function orderRows<T extends { createdAt?: string | null }>(
  model: Pick<ModelInfo, 'fields'> | undefined,
  rows: T[],
): T[] {
  const ordered = orderByCreated(rows);
  const field = mainDateField(model);
  if (!field) return ordered;
  const time = (row: T) => {
    const v = (row as Record<string, unknown>)[field];
    const t =
      v === null || v === undefined || v === '' ? NaN : Date.parse(String(v));
    return Number.isFinite(t) ? t : null;
  };
  return ordered
    .map((row, i) => ({ row, i, t: time(row) }))
    .sort((a, b) =>
      a.t === b.t
        ? a.i - b.i
        : a.t === null
          ? 1
          : b.t === null
            ? -1
            : b.t - a.t,
    )
    .map((e) => e.row);
}

export function formatDate(
  v: unknown,
  locale = 'en',
  timeZone = 'UTC',
): string {
  if (v === null || v === undefined || v === '') return '';
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return String(v);
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(String(v));
  return dateOnly || /T00:00:00(\.000)?Z$/.test(String(v))
    ? d.toLocaleDateString(locale, { timeZone: 'UTC' })
    : d.toLocaleString(locale, { timeZone });
}

export type ReferenceLookup = Record<string, Record<string, RecordRow>>;

/** Text for one cell. References show the target record's label. */
export function cellText(
  def: FieldDef,
  value: unknown,
  models: Record<string, ModelInfo> = {},
  refs: ReferenceLookup = {},
  locale = 'en',
  timeZone = 'UTC',
  translate: InterfaceTranslator = englishTranslate,
): string {
  if (value === null || value === undefined || value === '') return '';
  switch (def.type) {
    case 'boolean':
      return value === true || value === 1 || value === '1'
        ? translate('app_shell.values.yes')
        : translate('app_shell.values.no');
    case 'money':
      return formatMoney(value, def.money?.currency, locale, def.money?.scale);
    case 'date':
      return formatDate(value, locale, timeZone);
    case 'reference': {
      const target = def.ref ? refs[def.ref]?.[String(value)] : undefined;
      return target
        ? recordLabel(def.ref ? models[def.ref] : undefined, target)
        : String(value);
    }
    case 'json':
      return typeof value === 'string' ? value : JSON.stringify(value);
    default:
      return String(value);
  }
}

/** Index records of each model by id for reference lookups. */
export function indexReferences(
  records: Record<string, RecordRow[]>,
): ReferenceLookup {
  const out: ReferenceLookup = {};
  for (const [model, rows] of Object.entries(records))
    out[model] = Object.fromEntries(rows.map((r) => [r.id, r]));
  return out;
}

/** Models a set of fields refers to (for loading their records). */
export function referencedModels(fields: Record<string, FieldDef>): string[] {
  return [
    ...new Set(
      Object.values(fields)
        .filter((d) => d.type === 'reference' && d.ref)
        .map((d) => d.ref as string),
    ),
  ];
}

/** Request-local formatting facade; stored values and identifiers are never changed. */
export function createLocalizedColumns(
  translate: InterfaceTranslator = englishTranslate,
  locale = 'en',
  timeZone = 'UTC',
) {
  return {
    selectColumns,
    orderByCreated,
    mainDateField,
    orderRows,
    indexReferences,
    referencedModels,
    formatDate: (value: unknown) => formatDate(value, locale, timeZone),
    cellText: (
      def: FieldDef,
      value: unknown,
      models: Record<string, ModelInfo> = {},
      refs: ReferenceLookup = {},
    ) => cellText(def, value, models, refs, locale, timeZone, translate),
  };
}
