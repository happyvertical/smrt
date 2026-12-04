/** Pure data inventory for SSR and lazy routes; never imports components. */
import {
  type ApplicationMessageCatalog,
  assembleApplicationCatalog,
} from '@happyvertical/smrt-ui/i18n/catalog';
import {
  captionEnglishMessages,
  captionSpanishMessages,
} from './caption-messages.js';
import { messageCatalog as englishCatalog } from './catalog.generated.js';
import { spanishMessages } from './spanish.js';
export const messageCatalog: ApplicationMessageCatalog =
  assembleApplicationCatalog(
    [
      {
        packageName: englishCatalog.packageName,
        messages: [
          ...englishCatalog.messages,
          ...Object.entries(captionEnglishMessages).map(([key, template]) => ({
            key,
            locale: 'en',
            template,
          })),
          ...Object.entries(captionSpanishMessages).map(([key, template]) => ({
            key,
            locale: 'es',
            template,
          })),
          ...Object.entries(spanishMessages).map(([key, template]) => ({
            key,
            locale: 'es',
            template,
          })),
        ],
      },
    ],
    englishCatalog.packageName,
  );
