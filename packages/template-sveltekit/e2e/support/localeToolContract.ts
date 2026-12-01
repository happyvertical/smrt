/** The separately root-owned locale preference tool's public browser contract. */
export const LOCALE_PREFERENCE_TOOL_NAME = 'languages_locale_set';

export const LOCALE_PREFERENCE_SCHEMA = {
  type: 'object',
  properties: { locale: { type: 'string', minLength: 1, maxLength: 100 } },
  required: ['locale'],
  additionalProperties: false,
} as const;

// Bespoke writes keep their write exposure bucket, while the SDK deliberately
// emits fail-closed destructiveHint:true. These are the registered hints.
export const LOCALE_PREFERENCE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
  untrustedContentHint: true,
} as const;
