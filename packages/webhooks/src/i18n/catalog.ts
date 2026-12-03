/** Pure inventory: safe for lazy discovery and request-local SSR snapshots. */
import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { spanishMessages } from './catalog.es.js';
import { messageCatalog as englishCatalog } from './catalog.generated.js';
import { packageSpanishMessages } from './package-catalog.es.js';
import { packageEnglishMessages } from './package-messages.js';

const packageBaseMessageCatalog = assembleApplicationCatalog(
  [
    englishCatalog,
    { packageName: englishCatalog.packageName, messages: spanishMessages },
  ],
  englishCatalog.packageName,
);

/** Pure qualified presentation defaults join the owning inventory once. */
const completeMessageCatalog = {
  packageName: packageBaseMessageCatalog.packageName,
  messages: [
    ...packageBaseMessageCatalog.messages,
    ...Object.entries(packageEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(packageSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
  ],
};

/** Normalize after every owned inventory has joined the catalog. */
export const messageCatalog = assembleApplicationCatalog(
  [completeMessageCatalog],
  completeMessageCatalog.packageName,
);
