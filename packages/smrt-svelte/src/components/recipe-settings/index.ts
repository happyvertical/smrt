/**
 * `@happyvertical/smrt-svelte/recipe-settings`: the settings panels of the
 * `languages.settings` and `inference.settings` recipes (#6018). They import
 * only the registration-free operation lists, never a model.
 */
export {
  createOperationRestClient,
  OperationError,
} from '@happyvertical/smrt-core/operation-surface';
export {
  INFERENCE_SETTINGS_OPERATIONS,
  type InferenceSettingsOperationName,
  type InferenceSettingsView,
} from '@happyvertical/smrt-inference/provider-settings/operations';
export {
  LANGUAGE_SWITCH_OPERATIONS,
  type LanguageSwitchOperationName,
  type LanguageSwitchView,
} from '@happyvertical/smrt-languages/switching/operations';
export { default as InferenceProviderSettings } from './InferenceProviderSettings.svelte';
export { default as LanguageSwitchSettings } from './LanguageSwitchSettings.svelte';
export type {
  InferenceProviderHost,
  LanguageSwitchHost,
  RecipeSettingsHost,
} from './types.js';
