/** Shipped default inventory; helper-only consumers use ./catalog-tools.js. */
export * from './catalog-tools.js';

import { spanishMessages } from './catalog.es.js';
import { messageCatalog as englishCatalog } from './catalog.generated.js';
import { playgroundSpanishMessages } from './catalog.playground.es.js';
import { assembleApplicationCatalog } from './catalog-tools.js';

/** Complete shipped English and Spanish defaults for primitives and lazy previews. */
export const messageCatalog = /*#__PURE__*/ assembleApplicationCatalog(
  [
    englishCatalog,
    {
      packageName: englishCatalog.packageName,
      messages: [...spanishMessages, ...playgroundSpanishMessages],
    },
  ],
  englishCatalog.packageName,
);
