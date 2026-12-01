/** Transport-neutral language management contract. Identity is never an input. */
import type { LanguageFillCoordinator } from './language-fill.js';
import type { LanguageSettingsService } from './language-settings.js';
import type { LanguagePreferencesValue } from './settings-types.js';

export type LanguageOperationScope = 'tenant' | 'app';
type Selection = {
  locale: string;
  keys?: string[];
  search?: string;
  packageName?: string;
};
export type LanguageOperation = { scope: LanguageOperationScope } & (
  | {
      operation: 'inventory';
      locale: string;
      search?: string;
      packageName?: string;
    }
  | {
      operation: 'preview' | 'save';
      key: string;
      locale: string;
      template: string;
    }
  | { operation: 'reset' | 'review'; key: string; locale: string }
  | { operation: 'preferences'; value: LanguagePreferencesValue }
  | ({ operation: 'fillPreview' | 'fillEnqueue' | 'fillRetry' } & Selection)
  | { operation: 'fillProgress'; ids: string[] }
);
export type LanguageOperationName = LanguageOperation['operation'];
const string = (maxLength: number) => ({
  type: 'string',
  minLength: 1,
  maxLength,
});
const locale = string(100);
const key = string(500);
const selection = {
  locale,
  keys: { type: 'array', items: key, maxItems: 1000 },
  search: { type: 'string', maxLength: 500 },
  packageName: string(200),
};
const wording = {
  key,
  locale,
  template: { type: 'string', maxLength: 100000 },
};
const object = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object' as const,
  properties,
  required,
  additionalProperties: false as const,
});

/** Explicit shared schemas and effect metadata for API and authored MCP adapters. */
export const languageOperationDefinitions = [
  {
    operation: 'inventory',
    name: 'languages_inventory',
    effect: 'read',
    properties: {
      locale,
      search: selection.search,
      packageName: selection.packageName,
    },
    required: ['locale'],
  },
  {
    operation: 'preview',
    name: 'languages_preview',
    effect: 'read',
    properties: wording,
    required: ['key', 'locale', 'template'],
  },
  {
    operation: 'save',
    name: 'languages_save',
    effect: 'write',
    properties: wording,
    required: ['key', 'locale', 'template'],
  },
  {
    operation: 'reset',
    name: 'languages_reset',
    effect: 'destructive',
    properties: { key, locale },
    required: ['key', 'locale'],
  },
  {
    operation: 'review',
    name: 'languages_review',
    effect: 'write',
    properties: { key, locale },
    required: ['key', 'locale'],
  },
  {
    operation: 'preferences',
    name: 'languages_preferences',
    effect: 'write',
    properties: {
      value: object(
        {
          defaultLocale: locale,
          enabledLocales: {
            type: 'array',
            items: locale,
            minItems: 1,
            maxItems: 100,
          },
        },
        ['defaultLocale', 'enabledLocales'],
      ),
    },
    required: ['value'],
  },
  {
    operation: 'fillPreview',
    name: 'languages_fill_preview',
    effect: 'read',
    properties: selection,
    required: ['locale'],
  },
  {
    operation: 'fillEnqueue',
    name: 'languages_fill_enqueue',
    effect: 'write',
    properties: selection,
    required: ['locale'],
  },
  {
    operation: 'fillRetry',
    name: 'languages_fill_retry',
    effect: 'write',
    properties: selection,
    required: ['locale'],
  },
  {
    operation: 'fillProgress',
    name: 'languages_fill_progress',
    effect: 'read',
    properties: { ids: { type: 'array', items: string(500), maxItems: 1000 } },
    required: ['ids'],
  },
] as const;

export function languageOperationSchema(operation: LanguageOperationName) {
  const definition = languageOperationDefinitions.find(
    (entry) => entry.operation === operation,
  );
  if (!definition) throw new TypeError('Unknown language operation');
  return object(
    {
      scope: { type: 'string', enum: ['tenant', 'app'] },
      ...definition.properties,
    },
    ['scope', ...definition.required],
  );
}

/** Small closed-schema validator; reject authority fields, nested unknowns and invalid BCP47 before storage. */
function validate(value: unknown, schema: Record<string, unknown>): void {
  function invalid(): never {
    throw new TypeError('Invalid language operation input');
  }
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
    const input = value as Record<string, unknown>;
    const properties = schema.properties as Record<
      string,
      Record<string, unknown>
    >;
    if (Object.keys(input).some((field) => !Object.hasOwn(properties, field)))
      invalid();
    if (
      (schema.required as string[]).some(
        (field) => !Object.hasOwn(input, field),
      )
    )
      invalid();
    for (const [field, item] of Object.entries(input))
      validate(item, properties[field]);
  } else if (schema.type === 'array') {
    if (
      !Array.isArray(value) ||
      value.length > Number(schema.maxItems) ||
      value.length < Number(schema.minItems ?? 0)
    )
      invalid();
    for (const item of value)
      validate(item, schema.items as Record<string, unknown>);
  } else {
    if (
      typeof value !== 'string' ||
      value.length > Number(schema.maxLength ?? Infinity) ||
      value.length < Number(schema.minLength ?? 0)
    )
      invalid();
    if (schema.enum && !(schema.enum as string[]).includes(value)) invalid();
    if (schema === locale) {
      try {
        if (Intl.getCanonicalLocales(value).length !== 1) invalid();
      } catch {
        invalid();
      }
    }
  }
}
export function parseLanguageOperation(input: unknown): LanguageOperation {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new TypeError('Invalid language operation');
  const { operation, ...args } = input as Record<string, unknown>;
  const schema = languageOperationSchema(operation as LanguageOperationName);
  validate(args, schema);
  return input as LanguageOperation;
}

export interface LanguageOperationHost {
  /** Verified request actor; never derived from tool arguments or bearer principal IDs. */
  reviewerId: string;
  authorize(
    operation: LanguageOperationName,
    scope: LanguageOperationScope,
  ): void | Promise<void>;
  settings(scope: LanguageOperationScope): Promise<LanguageSettingsService>;
  fill(settings: LanguageSettingsService): LanguageFillCoordinator;
}
export function createLanguageOperationExecutor(host: LanguageOperationHost) {
  return async (input: unknown) => {
    const args = parseLanguageOperation(input);
    await host.authorize(args.operation, args.scope);
    const service = await host.settings(args.scope);
    switch (args.operation) {
      case 'inventory':
        return service.list({
          locale: args.locale,
          search: args.search,
          packageName: args.packageName,
        });
      case 'preview':
        return service.preview(args.key, args.locale, args.template);
      case 'save':
        await service.saveOverride(args.key, args.locale, args.template);
        break;
      case 'reset':
        await service.resetOverride(args.key, args.locale);
        break;
      case 'review':
        await service.reviewOverride(args.key, args.locale, host.reviewerId);
        break;
      case 'preferences':
        await service.setPreferences(args.value);
        break;
      case 'fillProgress':
        return host.fill(service).progress(args.ids);
      case 'fillPreview':
      case 'fillEnqueue':
      case 'fillRetry': {
        const { scope: _scope, operation, ...selection } = args;
        const fill = host.fill(service);
        if (operation === 'fillPreview') return fill.preview(selection);
        if (operation === 'fillRetry') return fill.retry(selection);
        return fill.enqueue(selection);
      }
    }
    return { ok: true };
  };
}
