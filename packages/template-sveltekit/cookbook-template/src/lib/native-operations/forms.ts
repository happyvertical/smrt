import type { HostOperationDefinition } from '@happyvertical/smrt-core/operation-surface';

export interface NativeOperationField {
  label: string;
  widget?: 'date' | 'reference';
  model?: string;
  maxLength?: number;
  optionLabels?: Readonly<Record<string, string>>;
}

export interface NativeOperationForm {
  recipeId: string;
  operation: string;
  title: string;
  consequence: string;
  success: string;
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
  })[];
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
  if (!match || !/^[A-Z]{3}$/.test(currency)) return;
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const [, whole, fraction = ''] = match;
  if (fraction.length > digits) return;
  const amount = Number(whole + fraction.padEnd(digits, '0'));
  return Number.isSafeInteger(amount) ? amount : undefined;
}

export type ApprovedOperationForm = ReturnType<typeof approvedOperationForms>[number];

export function operationSetupLink({ recipeId, operation, title }: NativeOperationForm) {
  return { title, href: `/operations/setup/${encodeURIComponent(recipeId)}/${encodeURIComponent(operation)}` };
}

export async function operationFormView(
  admitted: ApprovedOperationForm,
  references: (model: string, field: string) => Promise<readonly NativeOperationChoice[]>,
): Promise<NativeOperationFormView> {
  const { form, properties, required } = admitted;
  const fields: NativeOperationFormView['fields'] = await Promise.all(
    Object.entries(form.fields).map(async ([name, field]) => {
      const schema = properties[name];
      const base = { ...field, maxLength: field.maxLength ?? schema.maxLength, name, required: required.includes(name) };
      if (field.widget === 'reference' && field.model) {
        return { ...base, kind: 'select', options: await references(field.model, name) };
      }
      if (schema.enum) {
        return { ...base, kind: 'select', options: schema.enum.map((value) => ({ id: value, label: field.optionLabels?.[value] ?? value })) };
      }
      if (isPrice(name, form)) return { ...base, label: 'Price for one', kind: 'money' };
      if (name === 'currency') return { ...base, label: 'Currency', maxLength: 3, kind: 'text' };
      return { ...base, label: name === 'effectiveAt' ? 'Date' : field.label, kind: field.widget === 'date' ? 'date' : schema.type === 'number' ? 'number' : 'text' };
    }),
  );
  return { ...form, fields };
}

export function parseOperationForm(
  admitted: ApprovedOperationForm,
  view: NativeOperationFormView,
  formData: FormData,
) {
  const values: Record<string, string> = {};
  const input: Record<string, unknown> = {};
  const lists = new Map<string, Record<string, string | number>>();
  let invalidField: string | undefined;
  for (const field of view.fields) {
    const value = formData.get(field.name);
    if (typeof value === 'string') values[field.name] = value;
    const text = typeof value === 'string' ? value.trim() : '';
    let parsed: number | string | undefined;
    if (formData.getAll(field.name).length > 1 || (!text && field.required)) {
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
        const row = lists.get(outer) ?? {};
        row[inner] = parsed;
        lists.set(outer, row);
      } else input[outer] = parsed;
    }
  }
  for (const [key, row] of lists) input[key] = [row];
  if (admitted.hiddenOperationId) {
    const key = formData.get('operationId');
    if (typeof key !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(key) || formData.getAll('operationId').length !== 1) {
      invalidField ??= 'Operation';
    } else input.operationId = key;
  }
  return { values, input, invalidField };
}
