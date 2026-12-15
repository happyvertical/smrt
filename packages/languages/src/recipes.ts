import { SmrtRecipe } from '@happyvertical/smrt-core';
import { LanguageOverride } from './models/LanguageOverride.js';
import { LanguagePreferences } from './models/LanguagePreferences.js';

/** Choose a language: your own, and the organisation's default. */
export class LanguagesSettingsRecipe extends SmrtRecipe {
  static id = 'languages.settings';
  static relationships = {
    offers: [
      {
        id: 'settings',
        interface: '@happyvertical/smrt-languages:settings',
        version: 1,
        operations: {
          get: 'get',
          setMine: 'setMine',
          setTenant: 'setTenant',
          resetTenant: 'resetTenant',
        },
      },
    ],
  };
  static help = './languages-settings.recipe.md';
  static label = 'Language';
  static labelKey = 'languages.recipe.language';
  static summary =
    'Let people choose their language, with an organisation default.';
  static summaryKey = 'languages.recipe.summary';
  static synonyms = ['locale', 'translation', 'idioma'];
  static runtime = 'server' as const;
  static models = [LanguagePreferences, LanguageOverride];
  static surfaces = [
    {
      kind: 'settings-panel',
      export:
        '@happyvertical/smrt-svelte/recipe-settings#LanguageSwitchSettings',
      label: 'Language',
      labelKey: 'languages.recipe.language',
    },
  ] as const;
}
