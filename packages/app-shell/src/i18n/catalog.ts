/** Server-safe catalog; never imports component modules. */
import type { ApplicationMessageCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { messageCatalog as englishCatalog } from './catalog.generated.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';
import { spanishMessages } from './spanish.js';
export const messageCatalog: ApplicationMessageCatalog = {
  packageName: englishCatalog.packageName,
  messages: [
    ...englishCatalog.messages,
    ...Object.entries(fieldEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(fieldSpanishMessages).map(([key, template]) => ({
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
};
