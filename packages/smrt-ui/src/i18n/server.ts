/** Pure registry API for Node. Do not re-export components or rune contexts here. */

export type { I18nSnapshot } from './context.svelte.js';
export {
  clearRegisteredMessages,
  defineMessages,
  getRegisteredDefault,
  getRegisteredDefaults,
  type MessageCatalog,
} from './registry.js';
