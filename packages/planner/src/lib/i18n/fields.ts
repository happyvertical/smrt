import {
  fieldDescriptionMessageKey,
  fieldLabelMessageKey,
} from '@happyvertical/smrt-core/ui-metadata';
import type { CatalogField } from '../catalog/types.ts';
import { fieldLabel } from '../data/format.ts';
import type { ViewField } from '../recipes/policy.ts';
import type { PlannerTranslate } from './translate.js';

export interface PlannerFieldTranslator {
  t: PlannerTranslate;
  hasMessage(key: string): boolean;
}

function resolve(
  key: string | null | undefined,
  fallback: string,
  i18n: PlannerFieldTranslator,
): string {
  return key && i18n.hasMessage(key) ? i18n.t(key) : fallback;
}

/** An actual schema field, without a caller-supplied label override. */
export function presentFieldLabel(
  field: CatalogField,
  objectRef: string | undefined,
  i18n: PlannerFieldTranslator,
): string {
  const key =
    field.labelKey !== undefined
      ? field.labelKey
      : objectRef
        ? fieldLabelMessageKey(objectRef, field.name)
        : undefined;
  return resolve(key, fieldLabel(field), i18n);
}

/** Never create description prose for an undescribed field or infer from a custom help string. */
export function presentFieldDescription(
  field: CatalogField,
  objectRef: string,
  i18n: PlannerFieldTranslator,
): string | undefined {
  if (!field.description) return field.description;
  const key =
    field.descriptionKey !== undefined
      ? field.descriptionKey
      : field.descriptionSource === 'code'
        ? fieldDescriptionMessageKey(objectRef, field.name)
        : undefined;
  return resolve(key, field.description, i18n);
}

/** Policies and host labels have explicit provenance; equal-looking text never implies a code default. */
export function presentViewField(
  field: ViewField,
  objectRef: string,
  i18n: PlannerFieldTranslator,
): ViewField {
  const key =
    field.labelSource === 'policy'
      ? undefined
      : field.labelKey !== undefined
        ? field.labelKey
        : field.labelSource === 'schema'
          ? fieldLabelMessageKey(objectRef, field.name)
          : undefined;
  const helpKey = field.helpSource === 'policy' ? undefined : field.helpKey;
  return {
    ...field,
    label: resolve(key, field.label, i18n),
    ...(field.help ? { help: resolve(helpKey, field.help, i18n) } : {}),
    ...(field.description
      ? { description: presentFieldDescription(field, objectRef, i18n) }
      : {}),
  };
}
