/** Complete static dependency inventory, including packages used only by lazy routes. */
import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { messageCatalog } from './catalog.js';
import { packageCatalogs } from './packages.generated.js';
export const applicationCatalog = assembleApplicationCatalog([
  ...packageCatalogs,
  messageCatalog,
]);
