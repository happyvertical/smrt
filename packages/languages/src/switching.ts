/**
 * `@happyvertical/smrt-languages/switching`: per-user language choice and the
 * tenant default, with REST, MCP, CLI and WebMCP projections from one list.
 *
 * @packageDocumentation
 */
import './__smrt-register__.js';

export {
  createOperationRestClient,
  OperationError,
  operationCliUsage,
  parseOperationCommand,
} from '@happyvertical/smrt-core/operation-surface';
export type { LanguageChoice } from './settings-types.js';
export * from './switching/operations.js';
export {
  createLanguageSwitchSurface,
  type LanguageSwitchSurface,
  type LanguageSwitchSurfaceOptions,
  languageSettingsRecipeSurface,
} from './switching/surface.js';
