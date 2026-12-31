/** Complete static inventory, resolved from shipped dependencies before any route loads. */
import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { english, spanish } from './messages.catalog.js';
import { packageCatalogs } from './packages.generated.js';
export const applicationCatalogs = [
  ...packageCatalogs,
  {
    packageName: 'app',
    messages: [
      ...Object.entries(english).map(([key, template]) => ({
        key,
        locale: 'en',
        template,
      })),
      ...Object.entries(spanish).map(([key, template]) => ({
        key,
        locale: 'es',
        template,
      })),
    ],
  },
];
export const applicationCatalog =
  assembleApplicationCatalog(applicationCatalogs);
