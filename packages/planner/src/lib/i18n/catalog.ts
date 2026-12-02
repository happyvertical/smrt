/** Pure data inventory for SSR and lazy routes; never imports components. */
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
