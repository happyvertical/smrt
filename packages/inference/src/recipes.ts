import { SmrtRecipe } from '@happyvertical/smrt-core';
import { InferenceOverride } from './models/InferenceOverride.js';

/** Choose the text AI provider: your own, and the organisation's. */
export class InferenceSettingsRecipe extends SmrtRecipe {
  static id = 'inference.settings';
  static help = './inference-settings.recipe.md';
  static label = 'AI provider';
  static labelKey = 'inference.recipe.provider';
  static summary = 'Choose the text AI provider, model and API key.';
  static summaryKey = 'inference.recipe.summary';
  static synonyms = ['ai settings', 'api key', 'model', 'bring your own key'];
  static runtime = 'server' as const;
  static models = [InferenceOverride];
  static surfaces = [
    {
      kind: 'settings-panel',
      export:
        '@happyvertical/smrt-svelte/recipe-settings#InferenceProviderSettings',
      label: 'AI provider',
      labelKey: 'inference.recipe.provider',
    },
  ] as const;
}
