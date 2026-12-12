/**
 * The one list of language-switching operations. REST routes, MCP tools, CLI
 * commands, WebMCP tools and permission slugs derive from it. Browser-safe.
 * Translation wording management is `../operations.ts`, not this list.
 */
import type {
  HostOperationDefinition,
  OperationSchema,
} from '@happyvertical/smrt-core/operation-surface';
import type { LanguageChoice } from '../settings-types.js';

export const LANGUAGE_READ_PERMISSION = 'languages.read';
export const LANGUAGE_PERSONALIZE_PERMISSION = 'languages.personalize';
/** Already used by the wording operations. */
export const LANGUAGE_CUSTOMIZE_PERMISSION = 'languages.customize';

export type LanguageSwitchOperationName =
  | 'get'
  | 'setMine'
  | 'setTenant'
  | 'resetTenant';

/** What every language-switching operation returns. */
export interface LanguageSwitchView extends LanguageChoice {
  /** Locales the application has messages for. */
  availableLocales: string[];
}

const locale: OperationSchema = {
  type: 'string',
  minLength: 1,
  maxLength: 100,
};
const object = (
  properties: Record<string, OperationSchema>,
  required: string[] = [],
): OperationSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

export const LANGUAGE_SWITCH_OPERATIONS: readonly HostOperationDefinition<LanguageSwitchOperationName>[] =
  [
    {
      name: 'get',
      tool: 'language_settings_get',
      description:
        'Read the language you see, your own choice and the organisation default.',
      permission: LANGUAGE_READ_PERMISSION,
      effect: 'read',
      idempotent: true,
      openWorld: false,
      http: { method: 'GET', path: '/language-settings' },
      cli: { command: ['language-settings', 'get'] },
      inputSchema: object({}),
    },
    {
      name: 'setMine',
      tool: 'language_settings_set_mine',
      description:
        'Choose your own language, or null to follow the organisation default.',
      permission: LANGUAGE_PERSONALIZE_PERMISSION,
      effect: 'write',
      idempotent: true,
      openWorld: false,
      http: { method: 'POST', path: '/language-settings/mine' },
      cli: { command: ['language-settings', 'set-mine'] },
      inputSchema: object({ locale: { ...locale, type: ['string', 'null'] } }, [
        'locale',
      ]),
    },
    {
      name: 'setTenant',
      tool: 'language_settings_set_tenant',
      description:
        'Set the languages the organisation offers and its default language.',
      permission: LANGUAGE_CUSTOMIZE_PERMISSION,
      effect: 'write',
      idempotent: true,
      openWorld: false,
      http: { method: 'POST', path: '/language-settings/tenant' },
      cli: { command: ['language-settings', 'set-tenant'] },
      inputSchema: object(
        {
          defaultLocale: locale,
          enabledLocales: { type: 'array', items: locale, maxItems: 100 },
        },
        ['defaultLocale', 'enabledLocales'],
      ),
    },
    {
      name: 'resetTenant',
      tool: 'language_settings_reset_tenant',
      description:
        'Remove the organisation language policy so the application default applies.',
      permission: LANGUAGE_CUSTOMIZE_PERMISSION,
      effect: 'destructive',
      idempotent: true,
      openWorld: false,
      http: { method: 'POST', path: '/language-settings/tenant/reset' },
      cli: { command: ['language-settings', 'reset-tenant'] },
      inputSchema: object({}),
    },
  ];
