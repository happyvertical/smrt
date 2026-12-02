import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { packageCatalogs } from './catalogs.js';
import { resolveCatalogSnapshot } from './snapshot-data.js';

const catalog = assembleApplicationCatalog(packageCatalogs);
/** Normal standalone/host bootstrap; embedded components retain their inherited context. */
export function resolvePlannerSnapshot(
  locale = 'en',
  overrides: Readonly<Record<string, string>> = {},
) {
  return resolveCatalogSnapshot(catalog, locale, overrides);
}
