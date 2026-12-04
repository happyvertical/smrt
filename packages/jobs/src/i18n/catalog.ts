/** Server-safe package interface inventory, including lazy components. */
import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { spanishMessages } from './catalog.es.js';
import { messageCatalog as englishCatalog } from './catalog.generated.js';
import { modelSpanishMessages } from './model-catalog.es.js';
import { modelEnglishMessages } from './model-messages.js';

/** Every generated and authored default passes through ownership validation. */
export const messageCatalog = assembleApplicationCatalog(
  [
    englishCatalog,
    { packageName: englishCatalog.packageName, messages: spanishMessages },
    {
      packageName: englishCatalog.packageName,
      messages: [
        ...Object.entries(modelEnglishMessages).map(([key, template]) => ({
          key,
          locale: 'en',
          template,
        })),
        ...Object.entries(modelSpanishMessages).map(([key, template]) => ({
          key,
          locale: 'es',
          template,
        })),
      ],
    },
  ],
  englishCatalog.packageName,
);
