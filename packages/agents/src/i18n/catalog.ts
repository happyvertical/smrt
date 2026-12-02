import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';

export { fieldEnglishMessages, fieldSpanishMessages };

/** Server-safe package interface inventory, including lazy components. */
import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { spanishMessages } from './catalog.es.js';
import { messageCatalog as englishCatalog } from './catalog.generated.js';
export const messageCatalog = assembleApplicationCatalog(
  [
    englishCatalog,
    {
      packageName: englishCatalog.packageName,
      messages: [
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
      ],
    },
    { packageName: englishCatalog.packageName, messages: spanishMessages },
  ],
  englishCatalog.packageName,
);
