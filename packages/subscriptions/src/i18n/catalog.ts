/** Server-safe inventory: no Svelte component imports or registration side effects. */
import type { ApplicationMessageCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { messageCatalog as englishCatalog } from './catalog.generated.js';
import { spanishMessages } from './spanish.js';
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
