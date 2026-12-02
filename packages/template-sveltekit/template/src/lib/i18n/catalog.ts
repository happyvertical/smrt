/** Explicit server-safe inventory, including packages used only by lazy routes. */
import { assembleApplicationCatalog, messageCatalog as ui } from '@happyvertical/smrt-ui/i18n/catalog';
import { messageCatalog as shell } from '@happyvertical/smrt-svelte/i18n/catalog';
import { messageCatalog as inference } from '@happyvertical/smrt-inference/i18n/catalog';
import { messageCatalog as prompts } from '@happyvertical/smrt-prompts/i18n/catalog';
import { messageCatalog as languages } from '@happyvertical/smrt-languages/i18n/catalog';
import { messageCatalog as users } from '@happyvertical/smrt-users/i18n/catalog';
import { english, spanish } from './messages.catalog';
import { shellSpanish } from './shell-spanish.js';

export const applicationCatalogs = [
  ui,
  languages,
  users,
  inference,
  prompts,
  shell,
  { packageName: shell.packageName, messages: Object.entries(shellSpanish).map(([key, template]) => ({ key, locale: 'es', template })) },
  {
    packageName: 'app',
    messages: [
      ...Object.entries(english).map(([key, template]) => ({ key, locale: 'en', template })),
      ...Object.entries(spanish).map(([key, template]) => ({ key, locale: 'es', template })),
    ],
  },
];
export const applicationCatalog = assembleApplicationCatalog(applicationCatalogs);
