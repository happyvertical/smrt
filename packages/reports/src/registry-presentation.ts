/** Presentation metadata chosen with the owning registry default, never from label equality. */
import {
  fieldDescriptionMessageKey,
  fieldLabelMessageKey,
} from '@happyvertical/smrt-core/ui-metadata';

interface RegistryCaptionField {
  label?: unknown;
  labelKey?: unknown;
  description?: unknown;
  descriptionKey?: unknown;
  _meta?: Record<string, unknown>;
}
export function registryReportCaption(
  objectRef: string | undefined,
  name: string,
  field: RegistryCaptionField | undefined,
  fallback: string,
): { label: string; labelKey?: string | null } {
  const read = (key: keyof RegistryCaptionField) =>
    field?.[key] !== undefined ? field[key] : field?._meta?.[key];
  const literal = read('label');
  if (typeof literal === 'string') {
    const explicit = read('labelKey');
    return explicit === null || typeof explicit === 'string'
      ? { label: literal, labelKey: explicit }
      : { label: literal };
  }
  const description = read('description');
  const hasDescription =
    typeof description === 'string' && description.length > 0;
  const label = hasDescription ? description : fallback;
  const explicit = read(hasDescription ? 'descriptionKey' : 'labelKey');
  if (explicit === null || typeof explicit === 'string')
    return { label, labelKey: explicit };
  const key = objectRef
    ? hasDescription
      ? fieldDescriptionMessageKey(objectRef, name)
      : fieldLabelMessageKey(objectRef, name)
    : undefined;
  return { label, ...(key ? { labelKey: key } : {}) };
}
