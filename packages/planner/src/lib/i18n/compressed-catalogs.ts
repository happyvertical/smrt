/** Complete bilingual iframe inventory; no raw catalog arrays enter its bundle. */
import type { ApplicationMessageCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { compressedCatalogData } from './catalog.compressed.generated.js';
import { loadCompressedPlannerData } from './catalog-codec.js';
export function loadPlannerCatalogs(
  options: { signal?: AbortSignal } = {},
): Promise<readonly ApplicationMessageCatalog[]> {
  return loadCompressedPlannerData(compressedCatalogData, options);
}
