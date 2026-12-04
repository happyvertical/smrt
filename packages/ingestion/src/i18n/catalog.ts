/** Pure shipped inventory. Safe in Node before any component or lazy route loads. */
import type { ApplicationMessageCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { spanishMessages } from './catalog.es.js';
import { messageCatalog as english } from './catalog.generated.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';
import { packageSpanishMessages } from './package-catalog.es.js';
import { packageEnglishMessages } from './package-messages.js';

const packageBaseMessageCatalog: ApplicationMessageCatalog = {
  packageName: english.packageName,
  messages: [
    ...Object.entries(fieldEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(fieldSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    ...english.messages,
    ...Object.entries(spanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
  ],
};

/** Pure qualified presentation defaults join the owning inventory once. */
export const messageCatalog = {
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
