/** Actual immutable owner-authored dictionaries, composed only for consumer tests. */
const english = import.meta.glob(
  [
    '../../*/src/i18n/model-messages.ts',
    '../../*/src/i18n/model-plural-messages.ts',
    '../../*/src/i18n/model-context-messages.ts',
    '../../*/src/i18n/package-messages.ts',
  ],
  { eager: true },
);
const spanish = import.meta.glob(
  [
    '../../*/src/i18n/model-catalog.es.ts',
    '../../*/src/i18n/model-plural-catalog.es.ts',
    '../../*/src/i18n/model-context-catalog.es.ts',
    '../../*/src/i18n/package-catalog.es.ts',
  ],
  { eager: true },
);
const compose = (modules: Record<string, unknown>): Record<string, string> =>
  Object.assign(
    {},
    ...Object.values(modules).flatMap((module) =>
      Object.values(module as Record<string, Record<string, string>>),
    ),
  );
export const captionEnglishMessages = compose(english);
export const captionSpanishMessages = compose(spanish);
