/**
 * Node host entry: durable cookbook app models, live activation and undo.
 *
 * Extraction boundary (#6628, ADR 0006): This mutable runtime schema-editing
 * subsystem sits above the `@happyvertical/smrt-core` ORM kernel and is
 * scheduled to publish as `@happyvertical/smrt-app-models`, with
 * `@happyvertical/smrt-core/app-models` retained as a semver-compatible
 * transition re-export throughout the current major line. Never import this
 * module from `@happyvertical/smrt-core` root (`.`), `./browser`, or
 * `./app-engine`.
 */

/**
 * Architectural boundary descriptor for the ADR 0006 extraction of mutable
 * runtime app-model editing out of `@happyvertical/smrt-core` (#6628).
 */
export const SMRT_APP_MODELS_BOUNDARY = Object.freeze({
  subsystem: 'app-models',
  legacySubpath: '@happyvertical/smrt-core/app-models',
  targetPackage: '@happyvertical/smrt-app-models',
  runtime: 'node',
  status: 'transition-reexport',
  adr: 'docs/adr/0006-extract-cookbook-engine-and-app-models-from-smrt-core.md',
} as const);

export type {
  CookbookCustomList,
  CookbookModelField,
  CookbookModels,
} from '@happyvertical/smrt-types';
export * from './cookbook/model-editor.js';
export * from './cookbook/model-history.js';

export { cookbookModelCatalog } from './cookbook/models.js';
