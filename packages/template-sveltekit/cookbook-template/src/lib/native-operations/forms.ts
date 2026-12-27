import { ISO_4217_MINOR_UNITS } from '@happyvertical/smrt-ui/currency';
import type { HostOperationDefinition } from '@happyvertical/smrt-core/operation-surface';

export interface NativeOperationField {
  label: string;
  widget?: 'date' | 'reference';
  model?: string;
  maxLength?: number;
  optionLabels?: Readonly<Record<string, string>>;
  /** Offer only records whose field holds one of these values. */
  among?: { field: string; values: readonly string[] };
  /** Start from this field of the record being changed. */
  from?: string;
}

export interface NativeOperationForm {
  recipeId: string;
  operation: string;
  title: string;
  consequence: string;
  success: string;
  /** The field that names the record this task changes, when it changes one. */
  record?: string;
  /** The list a person fills in row by row. Any other list has one row. */
  list?: string;
  fields: Record<string, NativeOperationField>;
}

interface NativeOperationDefinitionGroup {
  recipeId: string;
  operations: readonly HostOperationDefinition[];
}

export interface NativeOperationChoice {
  id: string;
  label: string;
}

export interface NativeOperationFormView extends Omit<NativeOperationForm, 'fields'> {
  fields: readonly (NativeOperationField & {
    name: string;
    required: boolean;
    kind: 'text' | 'number' | 'money' | 'date' | 'select';
    options?: readonly NativeOperationChoice[];
    /** Its row in the form's list, from 0. */
    row?: number;
  })[];
  /** Rows in the form's list; the last one is blank, for adding to it. */
  rows?: number;
}

/** The box that takes one row out of a form's list. */
export const removeRowField = (row: number) => `remove.${row}`;

/** A field's own name, without the row it is on. */
export const fieldBase = (name: string) => name.replace(/\.\d+$/, '');

/** Lists of any length are read, but a form stops here. */
export const MAX_FORM_ROWS = 100;

/** How many rows a sent form had, whatever its page now shows. */
export function sentRows(form: NativeOperationForm, formData: FormData) {
  const rows = [...formData.keys()].flatMap((name) => {
    const [list, , row = '0'] = name.split('.');
    return list === form.list && /^\d{1,3}$/.test(row) ? [Number(row) + 1] : [];
  });
  return Math.min(Math.max(1, ...rows), MAX_FORM_ROWS);
}

/** The admitted server definitions are the authority for whether a form exists. */
export function approvedOperationForms(
  definitions: readonly NativeOperationDefinitionGroup[],
  authored: readonly NativeOperationForm[],
) {
  return authored.flatMap((form) => {
    const operation = definitions.find(({ recipeId }) => recipeId === form.recipeId)
      ?.operations.find(({ name }) => name === form.operation);
    if (!operation || operation.inputSchema.type !== 'object') return [];
    const root = operation.inputSchema.properties ?? {};
    const properties = { ...root };
    const required: string[] = [];
    for (const name of operation.inputSchema.required ?? []) {
      const list = root[name];
      const item = list?.type === 'array' ? list.items : undefined;
      if (item?.type === 'object') {
        for (const [key, schema] of Object.entries(item.properties ?? {})) properties[`${name}.${key}`] = schema;
        for (const key of item.required ?? []) required.push(`${name}.${key}`);
      } else required.push(name);
    }
    const hiddenOperationId = operation.effect === 'write' && operation.idempotent;
    if (hiddenOperationId && properties.operationId?.type !== 'string') return [];
    if (required.some((name) => !form.fields[name] && !(hiddenOperationId && name === 'operationId'))) return [];
    for (const [name, field] of Object.entries(form.fields)) {
      const type = properties[name]?.type;
      if ((type !== 'number' && type !== 'string') || operation.secretFields?.includes(name)) return [];
      if (field.widget === 'reference' && (type !== 'string' || !field.model)) return [];
      if (field.widget === 'date' && type !== 'string') return [];
    }
    return [{ form, properties, required, hiddenOperationId }];
  });
}

/** Prices are stored in cents; people type them the way they say them. */
function isPrice(name: string, form: NativeOperationForm) {
  return name.endsWith('.unitPrice') && !!form.fields.currency;
}

/** "3.5" in a two-digit currency is 350. Undefined when it is not an exact price. */
export function priceInMinorUnits(text: string, currency: string): number | undefined {
  const match = /^(\d+)(?:[.,](\d+))?$/.exec(text.trim());
  const digits = ISO_4217_MINOR_UNITS.get(currency);
  if (!match || digits == null) return;
  const [, whole, fraction = ''] = match;
  if (fraction.length > digits) return;
  const amount = Number(whole + fraction.padEnd(digits, '0'));
  return Number.isSafeInteger(amount) ? amount : undefined;
}

/** 350 in a two-digit currency is "3.50", ready to be typed over. */
export function priceText(amount: number, currency: string): string {
  const digits = ISO_4217_MINOR_UNITS.get(currency);
  if (digits == null || !Number.isSafeInteger(amount) || amount < 0) return '';
  const text = String(amount).padStart(digits + 1, '0');
  return digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text;
}

/** What a form shows when it opens on a stored record, and its list's rows. */
export function recordValues(
  form: NativeOperationForm,
  record: Readonly<Record<string, unknown>> & { id: string },
  rows: readonly Readonly<Record<string, unknown>>[] = [],
): Record<string, string> {
  const currency = String(record.currency ?? '');
  const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  const values: Record<string, string> = {};
  for (const [name, field] of Object.entries(form.fields)) {
    const [outer, inner] = name.split('.');
    if (inner && outer === form.list) {
      rows.forEach((row, index) => {
        values[index ? `${name}.${index}` : name] = isPrice(name, form) ? priceText(Number(row[inner]), currency) : text(row[inner]);
      });
    } else if (name === form.record) values[name] = record.id;
    else if (field.widget !== 'date') values[name] = text(record[field.from ?? name]);
  }
  return values;
}

export type ApprovedOperationForm = ReturnType<typeof approvedOperationForms>[number];

export function operationSetupLink({ recipeId, operation, title }: NativeOperationForm) {
  return { title, href: `/operations/setup/${encodeURIComponent(recipeId)}/${encodeURIComponent(operation)}` };
}

export async function operationFormView(
  admitted: ApprovedOperationForm,
  references: (model: string, field: string) => Promise<readonly NativeOperationChoice[]>,
  listRows = 1,
): Promise<NativeOperationFormView> {
  const { form, properties, required } = admitted;
  const rows = form.list ? listRows : undefined;
  const entries = Object.entries(form.fields);
  const inList = ([name]: (typeof entries)[number]) => !!form.list && name.startsWith(`${form.list}.`);
  const wanted = [
    ...entries.filter((entry) => !inList(entry)).map(([name, field]) => ({ name, field, row: undefined })),
    ...Array.from({ length: rows ?? 0 }, (_, row) => entries.filter(inList).map(([name, field]) => ({ name, field, row }))).flat(),
  ];
  const fields: NativeOperationFormView['fields'] = await Promise.all(
    wanted.map(async ({ name: authored, field, row }) => {
      const schema = properties[authored];
      const name = row ? `${authored}.${row}` : authored;
      const base = {
        ...field, maxLength: field.maxLength ?? schema.maxLength, name,
        // The blank row at the end may stay blank.
        required: required.includes(authored) && (row === undefined || rows === 1 || row < rows! - 1),
        ...(row === undefined ? {} : { row }),
      };
      if (field.widget === 'reference' && field.model) {
        return { ...base, kind: 'select', options: await references(field.model, name) };
      }
      if (schema.enum) {
        return { ...base, kind: 'select', options: schema.enum.map((value) => ({ id: value, label: field.optionLabels?.[value] ?? value })) };
      }
      if (isPrice(authored, form)) return { ...base, label: 'Price for one', kind: 'money' };
      if (name === 'currency') return { ...base, label: 'Currency', maxLength: 3, kind: 'text' };
      return { ...base, label: name === 'effectiveAt' ? 'Date' : field.label, kind: field.widget === 'date' ? 'date' : schema.type === 'number' ? 'number' : 'text' };
    }),
  );
  return { ...form, fields, ...(rows ? { rows } : {}) };
}

export function parseOperationForm(
  admitted: ApprovedOperationForm,
  view: NativeOperationFormView,
  formData: FormData,
) {
  const values: Record<string, string> = {};
  const input: Record<string, unknown> = {};
  const lists = new Map<string, Record<string, string | number>[]>();
  let invalidField: string | undefined;
  const removed = new Set<number>();
  const started = new Set<number>();
  for (let row = 0; row < (view.rows ?? 0); row++) {
    if (formData.get(removeRowField(row)) === 'on') {
      removed.add(row);
      values[removeRowField(row)] = 'on';
    } else if (view.fields.some((field) => field.row === row && String(formData.get(field.name) ?? '').trim())) started.add(row);
  }
  for (const field of view.fields) {
    const value = formData.get(field.name);
    if (typeof value === 'string') values[field.name] = value;
    const text = typeof value === 'string' ? value.trim() : '';
    let parsed: number | string | undefined;
    if (field.row !== undefined && !started.has(field.row)) continue;
    // A row someone started has to be finished, or it would be left out unseen.
    const needed = field.required || (field.row !== undefined && admitted.required.includes(fieldBase(field.name)));
    if (formData.getAll(field.name).length > 1 || (!text && needed)) {
      invalidField ??= field.label;
    } else if (text) {
      if (field.kind === 'money') {
        parsed = priceInMinorUnits(text, String(formData.get('currency') ?? '').trim().toUpperCase());
        if (parsed === undefined) invalidField ??= field.label;
      } else if (field.kind === 'number') {
        const number = Number(text);
        if (!Number.isFinite(number)) invalidField ??= field.label;
        else parsed = number;
      } else if (field.kind === 'date') {
        const date = new Date(`${text}T00:00:00.000Z`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
          invalidField ??= field.label;
        } else parsed = date.toISOString();
      } else if (field.options && !field.options.some(({ id }) => id === text)) {
        invalidField ??= field.label;
      } else parsed = field.name === 'currency' ? text.toUpperCase() : text;
    }
    if (parsed !== undefined) {
      const [outer, inner] = field.name.split('.');
      if (inner) {
        const rows = lists.get(outer) ?? [];
        const row = field.row ?? 0;
        rows[row] = { ...rows[row], [inner]: parsed };
        lists.set(outer, rows);
      } else input[outer] = parsed;
    }
  }
  // Rows taken out or left blank leave gaps.
  for (const [key, rows] of lists) input[key] = rows.filter(Boolean);
  const emptyList = !!view.rows && !started.size;
  if (admitted.hiddenOperationId) {
    const key = formData.get('operationId');
    if (typeof key !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(key) || formData.getAll('operationId').length !== 1) {
      invalidField ??= 'Operation';
    } else input.operationId = key;
  }
  return { values, input, invalidField, emptyList };
}
