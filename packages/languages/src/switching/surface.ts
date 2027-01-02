/**
 * Host-agnostic adapters for language switching over
 * `LanguageSettingsService`. Scope is always the caller's own tenant; the
 * application scope is not reachable from here.
 */
import { createLogger } from '@happyvertical/logger';
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import {
  createOperationSurface,
  type OperationContext,
  OperationError,
  type OperationSurface,
  type OperationSurfaceOptions,
  type RecipeSurfaceDefinition,
} from '@happyvertical/smrt-core/operation-surface';
import { LanguageSettingsService } from '../language-settings.js';
import type {
  LanguageCatalog,
  LanguagePreferencesValue,
  LanguageSettingsOperation,
} from '../settings-types.js';
import {
  LANGUAGE_CUSTOMIZE_PERMISSION,
  LANGUAGE_PERSONALIZE_PERMISSION,
  LANGUAGE_READ_PERMISSION,
  LANGUAGE_SWITCH_OPERATIONS,
  type LanguageSwitchOperationName,
  type LanguageSwitchView,
} from './operations.js';

const logger = createLogger({ level: 'info' });

export interface LanguageSwitchSurfaceOptions
  extends Pick<
    OperationSurfaceOptions<LanguageSwitchOperationName>,
    'permit' | 'around'
  > {
  /** Database options for the preference collections. */
  database: () => SmrtClassOptions | Promise<SmrtClassOptions>;
  /** The application's message catalogs; their locales are what can be chosen. */
  catalogs: readonly LanguageCatalog[];
  /** Overrides the catalog-derived fallback used when no stored policy applies. */
  defaults?: LanguagePreferencesValue;
}

/** The service operations each surface operation may use, and no others. */
const SERVICE_OPERATIONS: Record<
  LanguageSwitchOperationName,
  readonly LanguageSettingsOperation[]
> = {
  get: ['read'],
  setMine: ['read', 'personalize'],
  setTenant: ['read', 'preferences'],
  resetTenant: ['read', 'preferences'],
};

const canonical = (value: string): string => {
  try {
    return Intl.getCanonicalLocales(value)[0];
  } catch {
    throw new OperationError('invalid', 'That is not a language tag.');
  }
};

export type LanguageSwitchSurface =
  OperationSurface<LanguageSwitchOperationName>;

type RecipeSurface = Awaited<ReturnType<RecipeSurfaceDefinition['create']>>;

/**
 * `invoke` / `rest` / `mcpTools` / `toolScopes` for language switching.
 * Results are a {@link LanguageSwitchView}. A host's request locale is
 * `invoke('get', context).locale`.
 */
export function createLanguageSwitchSurface(
  options: LanguageSwitchSurfaceOptions,
): LanguageSwitchSurface {
  const availableLocales = [
    ...new Set(
      options.catalogs.flatMap((catalog) =>
        catalog.messages.map(
          (message) => Intl.getCanonicalLocales(message.locale)[0],
        ),
      ),
    ),
  ].sort();
  const [firstLocale] = availableLocales;
  const defaults =
    options.defaults ??
    (firstLocale === undefined
      ? undefined
      : {
          defaultLocale: availableLocales.includes('en') ? 'en' : firstLocale,
          enabledLocales: availableLocales,
        });
  const offered = (value: string): string => {
    const locale = canonical(value);
    if (!availableLocales.includes(locale))
      throw new OperationError(
        'invalid',
        'The application has no messages for that language.',
      );
    return locale;
  };

  const service = async (
    name: LanguageSwitchOperationName,
    context: OperationContext,
  ) =>
    LanguageSettingsService.create(await options.database(), {
      scope: { type: 'tenant', tenantId: context.tenantId },
      catalogs: options.catalogs,
      defaults,
      configOverrides: {},
      authorize: ({ operation, scope }) =>
        scope.type === 'tenant' &&
        scope.tenantId === context.tenantId &&
        SERVICE_OPERATIONS[name].includes(operation),
    });

  return createOperationSurface<LanguageSwitchOperationName>({
    operations: LANGUAGE_SWITCH_OPERATIONS,
    permit: options.permit,
    around: options.around,
    onUnexpected: (failure) =>
      logger.error('Language settings operation failed', failure),
    async run(name, context, input) {
      // Only a person has a language of their own.
      const userId = context.actor.type === 'user' ? context.actor.id : null;
      const settings = await service(name, context);
      if (name === 'setMine') {
        if (userId === null)
          throw new OperationError(
            'forbidden',
            'Only a person can choose their own language.',
          );
        let chosen: string | null = null;
        if (input.locale !== null) {
          chosen = offered(input.locale as string);
          const { preferences } = await settings.getChoice(userId);
          if (!preferences.enabledLocales.includes(chosen))
            throw new OperationError(
              'invalid',
              'The organisation does not offer that language.',
            );
        }
        await settings.setUserLocale(userId, chosen);
      } else if (name === 'setTenant') {
        const enabledLocales = [
          ...new Set((input.enabledLocales as string[]).map(offered)),
        ];
        const defaultLocale = offered(input.defaultLocale as string);
        if (!enabledLocales.includes(defaultLocale))
          throw new OperationError(
            'invalid',
            'The default language must be one of the offered languages.',
          );
        await settings.setPreferences({ defaultLocale, enabledLocales });
      } else if (name === 'resetTenant') {
        await settings.resetPreferences();
      }
      const view: LanguageSwitchView = {
        ...(await settings.getChoice(userId)),
        availableLocales,
      };
      return { ...view };
    },
  });
}

const PERMISSIONS = [
  [
    LANGUAGE_READ_PERMISSION,
    'Read language settings',
    'See the available languages and the one in use.',
  ],
  [
    LANGUAGE_PERSONALIZE_PERMISSION,
    'Choose own language',
    'Choose the language of your own account.',
  ],
  [
    LANGUAGE_CUSTOMIZE_PERMISSION,
    'Set organization language',
    'Set or reset the default language of the organization.',
  ],
].map(([slug, name, description]) => ({
  slug,
  name,
  description,
  category: 'languages',
}));

/**
 * The `languages.settings` recipe for a host's recipe-surface mount
 * (`createRecipeSurfaceMount`).
 */
export function languageSettingsRecipeSurface(
  options: Pick<LanguageSwitchSurfaceOptions, 'catalogs' | 'defaults'>,
): RecipeSurfaceDefinition {
  return {
    recipeId: 'languages.settings',
    operations: LANGUAGE_SWITCH_OPERATIONS,
    permissions: PERMISSIONS,
    create: async (host, hooks) =>
      createLanguageSwitchSurface({
        ...options,
        ...(hooks as Pick<LanguageSwitchSurfaceOptions, 'permit' | 'around'>),
        database: async () => ({
          db: (await host.database()) as SmrtClassOptions['db'],
        }),
      }) as RecipeSurface,
  };
}
