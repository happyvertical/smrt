import type {
  ScreenCollectionDefinition,
  ScreenRecord,
  ScreenRecordPresentation,
  ScreenRecordView,
} from './types.js';

export type { ScreenRecordPresentation, ScreenRecordView } from './types.js';

const presentations = new WeakMap<ScreenRecord, ScreenRecordPresentation>();

/** Read transport provenance separately from domain values; never serialize it into a record. */
export function getScreenRecordPresentation(
  record: ScreenRecord,
): ScreenRecordPresentation | undefined {
  return presentations.get(record);
}

/** Only the opted-in REST adapter records this sidecar; caller fields never establish provenance. */
export function retainScreenRecordPresentation(
  record: ScreenRecord,
  payload: unknown,
): void {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    !Object.hasOwn(payload, 'data') ||
    (payload as Record<string, unknown>).data !== record ||
    Object.keys(payload).some(
      (key) => key !== 'data' && key !== 'presentation',
    ) ||
    !Object.hasOwn(payload, 'presentation')
  )
    return;
  const presentation = (payload as Record<string, unknown>).presentation;
  if (
    !presentation ||
    typeof presentation !== 'object' ||
    Array.isArray(presentation) ||
    !Object.hasOwn(presentation, 'displayLabel')
  )
    return;
  const displayLabel = (presentation as Record<string, unknown>).displayLabel;
  if (
    !displayLabel ||
    typeof displayLabel !== 'object' ||
    Array.isArray(displayLabel) ||
    !Object.hasOwn(displayLabel, 'isFallback')
  )
    return;
  const isFallback = (displayLabel as Record<string, unknown>).isFallback;
  if (typeof isFallback === 'boolean')
    presentations.set(
      record,
      Object.freeze({ displayLabel: Object.freeze({ isFallback }) }),
    );
}

/** Translate only a proven framework fallback. Equal user-authored text stays literal. */
export function screenPresentationValue(
  record: ScreenRecord,
  definition: ScreenCollectionDefinition,
  field: string,
  translate: (key: string) => string,
  explicitPresentation?: ScreenRecordPresentation,
): unknown {
  const raw = record[field];
  const key = definition.displayLabelProjection?.fallbackKey;
  if (
    field !== definition.displayLabelField ||
    !key ||
    !provesFallback(
      explicitPresentation === undefined
        ? getScreenRecordPresentation(record)
        : explicitPresentation,
    )
  )
    return raw;
  const translated = translate(key);
  return translated === key ? raw : translated;
}

function provesFallback(value: unknown): boolean {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !Object.hasOwn(value, 'displayLabel')
  )
    return false;
  const label = (value as Record<string, unknown>).displayLabel;
  return (
    !!label &&
    typeof label === 'object' &&
    !Array.isArray(label) &&
    Object.hasOwn(label, 'isFallback') &&
    (label as Record<string, unknown>).isFallback === true
  );
}

/** Copy the view envelope for a server load; JSON transport preserves its explicit sidecar. */
export function getScreenRecordView(record: ScreenRecord): ScreenRecordView {
  const presentation = getScreenRecordPresentation(record);
  return { data: record, ...(presentation ? { presentation } : {}) };
}
