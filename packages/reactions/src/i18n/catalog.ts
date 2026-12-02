/** Server-safe inventory independent of lazy components, registry, database and browser state. */
import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { spanishCatalog } from './catalog.es.js';
import { messageCatalog as englishCatalog } from './catalog.generated.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';

const fieldCatalog = {
  packageName: '@happyvertical/smrt-reactions',
  messages: [
    ...Object.entries(fieldEnglishMessages).map(([key, template]) => ({
      key,
      template,
      locale: 'en',
    })),
    ...Object.entries(fieldSpanishMessages).map(([key, template]) => ({
      key,
      template,
      locale: 'es',
    })),
  ],
};
export const messageCatalog = assembleApplicationCatalog(
  [englishCatalog, spanishCatalog, fieldCatalog],
  '@happyvertical/smrt-reactions',
);
