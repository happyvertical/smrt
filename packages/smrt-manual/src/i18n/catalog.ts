import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog-tools';
import { spanishCatalog } from './catalog.es.js';
import { messageCatalog as englishCatalog } from './catalog.generated.js';

export const messageCatalog = assembleApplicationCatalog(
  [englishCatalog, spanishCatalog],
  englishCatalog.packageName,
);
