import { inputToMinor, minorToInput } from './money.ts';
import type { FieldDef, ModelInfo, RecordRow } from './types.ts';
export type InputKind =
  | 'text'
  | 'number'
  | 'integer'
  | 'checkbox'
  | 'date'
  | 'money'
  | 'select'
  | 'reference'
  | 'json';
export interface FieldSpec {
  name: string;
  label: string;
  kind: InputKind;
  required: boolean;
  choices: string[];
  ref: string | null;
  money?: FieldDef['money'];
}
export type FormValue = string | boolean | number | null;
export type FormValues = Record<string, FormValue>;
export type FormErrors = Record<string, string>;
export interface Serialized {
  data: Record<string, unknown>;
  errors: FormErrors;
}

import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
/** Request-local presentation helpers. Canonical persisted command grammar stays unchanged. */
export function createLocalizedFields(
  shellTranslate: InterfaceTranslator = englishTranslate,
  locale = 'en',
) {
  function humanize(name: string): string {
    const spaced = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    return spaced.charAt(0).toUpperCase() + spaced.slice(1);
  }
  function fieldLabel(name: string, def: FieldDef): string {
    return def.label?.trim() || humanize(name);
  }
  function inputKind(def: FieldDef): InputKind {
    switch (def.type) {
      case 'boolean':
        return 'checkbox';
      case 'choice':
        return 'select';
      case 'text':
      case 'number':
      case 'integer':
      case 'date':
      case 'money':
      case 'reference':
      case 'json':
        return def.type;
      default:
        return 'text';
    }
  }
  function fieldSpec(name: string, def: FieldDef): FieldSpec {
    return {
      name,
      label: fieldLabel(name, def),
      kind: inputKind(def),
      required: !!def.required,
      choices: def.choices ?? [],
      ref: def.ref ?? null,
      ...(def.money ? { money: def.money } : {}),
    };
  }
  function formFields(model: Pick<ModelInfo, 'fields'>): FieldSpec[] {
    return Object.entries(model.fields)
      .filter(([, d]) => !d.hidden)
      .map(([n, d]) => fieldSpec(n, d));
  }
  function isTrue(v: unknown): boolean {
    return v === true || v === 1 || v === '1' || v === 'true';
  }
  function dateToInput(v: unknown): string {
    if (v === null || v === undefined || v === '') return '';
    const s = String(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
  }
  function toFormValue(def: FieldDef, v: unknown): FormValue {
    switch (def.type) {
      case 'boolean':
        return isTrue(v);
      case 'money':
        return minorToInput(v, def.money?.scale);
      case 'date':
        return dateToInput(v);
      case 'json':
        if (v === null || v === undefined || v === '') return '';
        if (typeof v === 'string') {
          try {
            return JSON.stringify(JSON.parse(v), null, 2);
          } catch {
            return v;
          }
        }
        return JSON.stringify(v, null, 2);
      default:
        return v === null || v === undefined ? '' : String(v);
    }
  }
  function initialValues(
    fields: Record<string, FieldDef>,
    record?: RecordRow | null,
  ): FormValues {
    const out: FormValues = {};
    for (const [name, def] of Object.entries(fields)) {
      if (def.hidden || def.calculated) continue;
      out[name] = toFormValue(def, record ? record[name] : undefined);
    }
    return out;
  }
  function formText(raw: FormValue | undefined): string {
    if (typeof raw === 'string') return raw;
    if (typeof raw === 'number') return Number.isFinite(raw) ? String(raw) : '';
    return '';
  }
  function coerceInput(
    def: FieldDef,
    raw: FormValue | undefined,
  ): { ok: true; value: unknown } | { ok: false; error: string } {
    if (def.type === 'boolean') return { ok: true, value: raw === true };
    const text = formText(raw);
    const empty = text.trim() === '';
    if (empty) {
      return def.required
        ? {
            ok: false,
            error: shellTranslate(
              'app_shell.fields.this_field_is_required_6876f1',
            ),
          }
        : { ok: true, value: null };
    }
    switch (def.type) {
      case 'text':
        return { ok: true, value: text };
      case 'reference':
      case 'date':
        return { ok: true, value: text.trim() };
      case 'choice':
        return def.choices?.includes(text)
          ? { ok: true, value: text }
          : {
              ok: false,
              error: shellTranslate(
                'app_shell.fields.choose_one_of_the_listed_options_6c26c9',
              ),
            };
      case 'number': {
        const n = Number(text);
        return Number.isFinite(n)
          ? { ok: true, value: n }
          : {
              ok: false,
              error: shellTranslate('app_shell.fields.enter_a_number_8bc122'),
            };
      }
      case 'integer': {
        const n = Number(text);
        return Number.isInteger(n)
          ? { ok: true, value: n }
          : {
              ok: false,
              error: shellTranslate(
                'app_shell.fields.enter_a_whole_number_fe2bee',
              ),
            };
      }
      case 'money': {
        const minor = inputToMinor(text, def.money?.scale);
        return minor === null
          ? {
              ok: false,
              error: shellTranslate(
                'app_shell.fields.enter_an_amount_like_29f5d4',
                {
                  value1: minorToInput(
                    12 * 10 ** (def.money?.scale ?? 2),
                    def.money?.scale,
                  ),
                },
              ),
            }
          : { ok: true, value: minor };
      }
      case 'json':
        try {
          return { ok: true, value: JSON.parse(text) };
        } catch {
          return {
            ok: false,
            error: shellTranslate('app_shell.fields.enter_valid_json_1b5c15'),
          };
        }
      default:
        return { ok: true, value: text };
    }
  }
  function serializeForm(
    fields: Record<string, FieldDef>,
    values: FormValues,
    only?: Iterable<string>,
  ): Serialized {
    const keep = only ? new Set(only) : null;
    const data: Record<string, unknown> = {};
    const errors: FormErrors = {};
    for (const [name, def] of Object.entries(fields)) {
      if (def.hidden || def.calculated || (keep && !keep.has(name))) continue;
      const r = coerceInput(def, values[name]);
      if (r.ok) data[name] = r.value;
      else errors[name] = r.error;
    }
    return { data, errors };
  }
  function changedFields(
    fields: Record<string, FieldDef>,
    values: FormValues,
    record: RecordRow,
  ): string[] {
    const base = initialValues(fields, record);
    return Object.keys(base).filter((k) => {
      const now = values[k];
      return base[k] !== (typeof now === 'number' ? formText(now) : now);
    });
  }
  function fieldOfError(
    message: string,
    model: string,
    fieldNames: string[],
  ): string | null {
    const m = new RegExp(`^${model}\\.([A-Za-z0-9]+)\\b`).exec(message);
    if (m && fieldNames.includes(m[1])) return m[1];
    const quoted = /field '([A-Za-z0-9]+)'/.exec(message);
    if (quoted && fieldNames.includes(quoted[1])) return quoted[1];
    return null;
  }
  function stripFieldPrefix(message: string, model: string): string {
    return message.replace(new RegExp(`^${model}\\.[A-Za-z0-9]+:?\\s*`), '');
  }
  function nameLike(name: string, def: FieldDef): boolean {
    return /(^|\s)(name|title)$/i.test(fieldLabel(name, def));
  }
  function recordLabel(
    model: Pick<ModelInfo, 'fields'> | undefined,
    record: RecordRow,
  ): string {
    if (model) {
      const texts = Object.entries(model.fields).filter(
        ([, def]) => def.type === 'text' && !def.hidden,
      );
      const value = (name: string) => {
        const v = record[name];
        return typeof v === 'string' && v.trim() ? v.trim() : null;
      };
      for (const pick of [
        ([name, def]: [string, FieldDef]) => nameLike(name, def),
        () => true,
      ])
        for (const entry of texts.filter(pick)) {
          const v = value(entry[0]);
          if (v) return v;
        }
    }
    return record.id.length > 8 ? `${record.id.slice(0, 8)}…` : record.id;
  }
  const NATURAL = new Intl.Collator(locale, {
    numeric: true,
    sensitivity: 'base',
  });
  function sortByLabel(
    model: Pick<ModelInfo, 'fields'> | undefined,
    records: RecordRow[],
  ): RecordRow[] {
    return records
      .map((record) => ({ record, label: recordLabel(model, record) }))
      .sort((a, b) => NATURAL.compare(a.label, b.label))
      .map((e) => e.record);
  }
  function singularLabel(label: string): string {
    const m = /^(.*?)([A-Za-z]+)$/s.exec(label.trim());
    if (!m) return label;
    const [, head, word] = m;
    let one = word;
    if (/[^aeiou]ies$/i.test(word)) one = `${word.slice(0, -3)}y`;
    else if (/(ss|x|z|ch|sh)es$/i.test(word)) one = word.slice(0, -2);
    else if (/[^sui]s$/i.test(word) && !/ss$/i.test(word) && word.length > 3)
      one = word.slice(0, -1);
    return `${head}${one}`;
  }
  function methodToolName(className: string, method: string): string {
    return `${className.toLowerCase()}_${method}`;
  }
  return {
    humanize,
    fieldLabel,
    inputKind,
    fieldSpec,
    formFields,
    dateToInput,
    toFormValue,
    initialValues,
    coerceInput,
    serializeForm,
    changedFields,
    fieldOfError,
    stripFieldPrefix,
    recordLabel,
    sortByLabel,
    singularLabel,
    methodToolName,
  };
}
export const {
  humanize,
  fieldLabel,
  inputKind,
  fieldSpec,
  formFields,
  dateToInput,
  toFormValue,
  initialValues,
  coerceInput,
  serializeForm,
  changedFields,
  fieldOfError,
  stripFieldPrefix,
  recordLabel,
  sortByLabel,
  singularLabel,
  methodToolName,
} = createLocalizedFields();
