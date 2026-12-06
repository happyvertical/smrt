/** Server-safe inventory; importing it never loads a Svelte component. */
import type { ApplicationMessageCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { spanishMessages } from './catalog.es.js';
import { messageCatalog as englishCatalog } from './catalog.generated.js';

export const messageCatalog: ApplicationMessageCatalog = {
  packageName: englishCatalog.packageName,
  messages: [
    ...englishCatalog.messages,
    ...Object.entries(spanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
  ],
};
