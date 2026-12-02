/** Pure inventory: safe for lazy discovery and request-local SSR snapshots. */
import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { spanishMessages } from './catalog.es.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';

export { fieldEnglishMessages, fieldSpanishMessages };

import { messageCatalog as englishCatalog } from './catalog.generated.js';
export const messageCatalog = assembleApplicationCatalog(
  [
    englishCatalog,
    { packageName: englishCatalog.packageName, messages: fieldEnglishMessages },
    { packageName: englishCatalog.packageName, messages: fieldSpanishMessages },
    { packageName: englishCatalog.packageName, messages: spanishMessages },
  ],
  englishCatalog.packageName,
);
