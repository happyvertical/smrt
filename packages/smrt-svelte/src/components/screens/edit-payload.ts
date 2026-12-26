/**
 * What an edit form sends (#6497), kept out of the component so a test can
 * check it for any model without a DOM.
 */

import type {
  ScreenCollectionDefinition,
  ScreenDraft,
  ScreenField,
  ScreenFieldErrorCode,
  ScreenPolicy,
  ScreenRecord,
} from './types.js';
import { draftForCreate, parseDraft } from './values.js';

export interface EditPayloadInput {
  definition: ScreenCollectionDefinition;
  policy?: ScreenPolicy | null;
  /** The form's fields, from `deriveScreenFields` in `edit` mode. */
  fields: readonly ScreenField[];
  draft: ScreenDraft;
  /** The record being edited; omit for a new one. */
  record?: ScreenRecord;
  currency?: string;
  /** Names the host shows as calculated. */
  derivedFields?: readonly string[];
}

export interface EditPayload {
  values: Record<string, unknown>;
  errors: Record<string, ScreenFieldErrorCode>;
}

/** A blank control means "none" only where the field can hold `null`. */
function leavesModelDefault(field: ScreenField, sent: unknown): boolean {
  return (
    (sent === null || sent === '') &&
    field.definition.nullable !== true &&
    !field.definition.writeThrough
  );
}

/**
 * The payload of a draft, without a field the person may not write.
 *
 * On create, a blank the person never filled is left out, so the model's own
 * starting value applies: sending `status: ''` would replace "draft" with a
 * status that does not exist. A hidden or read-only field sends only a
 * default the app itself set.
 */
export function editPayload(input: EditPayloadInput): EditPayload {
  const { definition, policy, fields, draft, record, currency } = input;
  const derived = new Set(input.derivedFields ?? []);
  const editable = fields.filter(
    (field) =>
      field.readOnly !== true &&
      field.definition.readonly !== true &&
      !derived.has(field.name),
  );
  const parsed = parseDraft(editable, draft, { currency, record });
  if (record) {
    for (const field of editable) {
      // A set choice cannot be emptied unless "none" is one of the choices.
      if (
        field.kind === 'select' &&
        Object.hasOwn(parsed.values, field.name) &&
        leavesModelDefault(field, parsed.values[field.name]) &&
        !isBlank(record[field.name]) &&
        !field.options?.includes('')
      ) {
        delete parsed.values[field.name];
        parsed.errors[field.name] = 'required';
      }
    }
    return parsed;
  }

  const seed = draftForCreate(editable, policy, { currency });
  for (const field of editable) {
    const untouched = isBlank(seed[field.name]);
    if (
      (untouched || field.kind === 'select') &&
      Object.hasOwn(parsed.values, field.name) &&
      leavesModelDefault(field, parsed.values[field.name])
    )
      delete parsed.values[field.name];
  }

  const defaults: Record<string, unknown> = {};
  for (const [name, field] of Object.entries(policy?.fields ?? {})) {
    const declared = Object.hasOwn(definition.fields, name)
      ? definition.fields[name]
      : undefined;
    if (
      declared &&
      declared.readonly !== true &&
      field.hasDefault &&
      (field.visibility === 'hidden' || field.readOnly) &&
      !derived.has(name) &&
      // The model already starts with its own default.
      JSON.stringify(field.defaultValue) !== JSON.stringify(declared.default)
    )
      defaults[name] = field.defaultValue;
  }
  return { values: { ...defaults, ...parsed.values }, errors: parsed.errors };
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}
