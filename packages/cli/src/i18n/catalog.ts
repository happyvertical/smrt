/** Pure Kitchen MCP interface templates without CLI or bridge dependencies. */
import {
  interfaceEnglishMessages,
  interfaceSpanishMessages,
} from './interface-messages.js';
export const messageCatalog = {
  packageName: '@happyvertical/smrt-cli',
  messages: [
    ...Object.entries(interfaceEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(interfaceSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
  ],
};
