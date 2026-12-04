/** Server-safe package interface inventory, including lazy components. */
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
export const messageCatalog = assembleApplicationCatalog(
  [
    {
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
    },
  ],
  packageBaseMessageCatalog.packageName,
);
