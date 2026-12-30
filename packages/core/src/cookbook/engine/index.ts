/**
 * Cookbook command engine (#3753): versioned typed commands, idempotent
 * retries, atomic batches, revision conflicts, receipts and JSON-Schema tool
 * definitions over one cookbook document. Browser- and Node-safe; see
 * `agents/cookbook-engine.md` and
 * `docs/adr/0006-extract-cookbook-engine-and-app-models-from-smrt-core.md`.
 *
 * Extraction boundary (#6628): This pure subsystem is decoupled from the
 * `@happyvertical/smrt-core` ORM kernel (zero `ObjectRegistry`, `SmrtObject`,
 * SQL, or Node built-in imports) and scheduled to publish as
 * `@happyvertical/smrt-cookbook-engine`, with
 * `@happyvertical/smrt-core/cookbook/engine` retained as a semver-compatible
 * transition re-export throughout the current major line.
 */

/**
 * Architectural boundary descriptor for the ADR 0006 extraction of the
 * pure cookbook command engine out of `@happyvertical/smrt-core` (#6628).
 */
export const SMRT_COOKBOOK_ENGINE_BOUNDARY = Object.freeze({
  subsystem: 'cookbook-engine',
  legacySubpath: '@happyvertical/smrt-core/cookbook/engine',
  targetPackage: '@happyvertical/smrt-cookbook-engine',
  runtime: 'universal',
  status: 'transition-reexport',
  adr: 'docs/adr/0006-extract-cookbook-engine-and-app-models-from-smrt-core.md',
} as const);

export * from './commands.js';
export * from './defaults.js';
export {
  canonical,
  coveredModels,
  diagnose,
  isEmptyCookbook,
} from './document.js';
export * from './engine.js';
export {
  formatCommandReceipt,
  type LocalizableRecipe,
  localizeRecipeDefinition,
} from './localize.js';
export { buildNav, navItemId } from './nav.js';
export * from './relationships.js';
export * from './schemas.js';
export * from './types.js';
