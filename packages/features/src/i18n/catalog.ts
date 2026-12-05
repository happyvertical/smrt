/** Pure inventory: safe for lazy discovery and request-local SSR snapshots. */
import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { spanishMessages } from './catalog.es.js';
import { messageCatalog as englishCatalog } from './catalog.generated.js';
export const messageCatalog = assembleApplicationCatalog(
  [
    englishCatalog,
    { packageName: englishCatalog.packageName, messages: spanishMessages },
  ],
  englishCatalog.packageName,
);
