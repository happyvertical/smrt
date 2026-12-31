/**
 * Cookbook v1: parse, validate and migrate (browser-safe; no Node imports).
 * Types live in `@happyvertical/smrt-types`; see `agents/cookbook.md`.
 */

export type {
  CookbookLink,
  CookbookModelField,
  CookbookModels,
} from '@happyvertical/smrt-types';
export { cookbookApiModelRefs } from './api-model-refs.js';
export { parseRecipeExportRef } from './export-ref.js';
export {
  CUSTOM_FIELD_NAME,
  CUSTOM_FIELD_TYPES,
  CUSTOM_MODEL_NAME,
  CUSTOM_MODEL_REF,
  CUSTOM_PACKAGE_NAME,
  isCustomIdentifier,
  validateCookbookModels,
} from './models.js';
export * from './validate.js';
