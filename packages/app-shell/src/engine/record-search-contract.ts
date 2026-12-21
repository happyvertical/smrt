import type { FieldDef } from './definition.ts';

export const RECORD_SEARCH_PAGE_SIZE = 25;
export const RECORD_SEARCH_QUERY_LENGTH = 400;

export interface RecordSearchInput {
  field: string;
  query: string;
  page: number;
  sort?: { field: string; direction: 'asc' | 'desc' };
  where?: { field: string; id: string };
  locale?: string;
}

export type SearchRecord = Record<string, unknown> & {
  id: string;
  createdAt?: string | null;
};

export interface RecordSearchResult {
  rows: SearchRecord[];
  references: Record<string, SearchRecord[]>;
  total: number;
  page: number;
}

export function isRecordSearchField(field: FieldDef | undefined): boolean {
  return (
    field != null &&
    !field.hidden &&
    (field.type === 'text' ||
      field.type === 'choice' ||
      field.type === 'integer')
  );
}

/** A choice may contain whitespace; other fields need a nonblank query. */
export function hasRecordSearchQuery(
  field: FieldDef | undefined,
  query: string,
): boolean {
  return field?.type === 'choice' ? query.length > 0 : !!query.trim();
}

/** Exact choices are constrained by their declaration, not the text limit. */
export function isRecordSearchQuery(
  field: FieldDef,
  query: unknown,
): query is string {
  return (
    typeof query === 'string' &&
    hasRecordSearchQuery(field, query) &&
    (field.type === 'choice' || query.length <= RECORD_SEARCH_QUERY_LENGTH)
  );
}

export function parseRecordLink(
  raw: string | null | undefined,
  fields: Record<string, FieldDef>,
): { field: string; id: string; ref: string } | null {
  if (!raw) return null;
  const at = raw.indexOf(':');
  if (at < 1) return null;
  const field = raw.slice(0, at);
  const id = raw.slice(at + 1);
  if (!Object.hasOwn(fields, field) || !/^[A-Za-z0-9_.:-]{1,128}$/.test(id))
    return null;
  const def = fields[field];
  if (def.type !== 'reference' || !def.ref || def.hidden) return null;
  return { field, id, ref: def.ref };
}

export function recordDateField(
  fields: Record<string, FieldDef>,
): string | null {
  const dates = Object.entries(fields).filter(
    ([, field]) => field.type === 'date' && !field.hidden,
  );
  const preferred = dates.find(([name, field]) =>
    /^(date|day|when|start|starts?_?at|on)$/i.test(
      (field.label ?? name).replace(/[\s_-]/g, ''),
    ),
  );
  return (preferred ?? dates[0])?.[0] ?? null;
}

export function humanizeRecordField(name: string): string {
  const spaced = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function recordFieldLabel(name: string, def: FieldDef): string {
  return def.label?.trim() || humanizeRecordField(name);
}

export function recordLabelFields(
  fields: Record<string, FieldDef>,
  titleField?: string,
): string[] {
  const texts = Object.entries(fields).filter(
    ([, field]) => field.type === 'text' && !field.hidden,
  );
  const nameLike = ([name, field]: [string, FieldDef]) =>
    /(^|\s)(name|title)$/i.test(recordFieldLabel(name, field));
  const ordered = [
    ...texts.filter(nameLike),
    ...texts.filter((text) => !nameLike(text)),
  ].map(([name]) => name);
  return titleField && ordered.includes(titleField)
    ? [titleField, ...ordered.filter((name) => name !== titleField)]
    : ordered;
}

export function defaultRecordSearchField(
  fields: Record<string, FieldDef>,
  names = Object.keys(fields),
): string | undefined {
  const options = names.filter(
    (name) => Object.hasOwn(fields, name) && isRecordSearchField(fields[name]),
  );
  return (
    recordLabelFields(fields).find((name) => options.includes(name)) ??
    options[0]
  );
}

export function displayRecordLabel(
  fields: Record<string, FieldDef>,
  record: SearchRecord,
  titleField?: string,
): string {
  for (const name of recordLabelFields(fields, titleField)) {
    const value = record[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return record.id.length > 8 ? `${record.id.slice(0, 8)}…` : record.id;
}
