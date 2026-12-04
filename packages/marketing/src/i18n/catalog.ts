/** Server-safe inventory: no Svelte imports or registration side effects. */
import {
  type ApplicationMessage,
  assembleApplicationCatalog,
} from '@happyvertical/smrt-ui/i18n/catalog-tools';
import { messageCatalog as englishCatalog } from './catalog.generated.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';
import { modelSpanishMessages } from './model-catalog.es.js';
import { modelContextSpanishMessages } from './model-context-catalog.es.js';
import { modelContextEnglishMessages } from './model-context-messages.js';
import { modelEnglishMessages } from './model-messages.js';
import { modelPluralSpanishMessages } from './model-plural-catalog.es.js';
import { modelPluralEnglishMessages } from './model-plural-messages.js';
import { packageSpanishMessages } from './package-catalog.es.js';
import { packageEnglishMessages } from './package-messages.js';
import { spanishMessages } from './spanish.js';

function catalogMessages(
  locale: 'en' | 'es',
  ...registries: Readonly<Record<string, string>>[]
): ApplicationMessage[] {
  return registries.flatMap((registry) =>
    Object.entries(registry).map(([key, template]) => ({
      key,
      locale,
      template,
    })),
  );
}

const { packageName } = englishCatalog;

/** Pure qualified presentation defaults join the owning inventory once. */
export const messageCatalog = assembleApplicationCatalog(
  [
    englishCatalog,
    {
      packageName,
      messages: [
        ...catalogMessages(
          'en',
          fieldEnglishMessages,
          modelEnglishMessages,
          modelPluralEnglishMessages,
          modelContextEnglishMessages,
          packageEnglishMessages,
        ),
        ...catalogMessages(
          'es',
          spanishMessages,
          fieldSpanishMessages,
          modelSpanishMessages,
          modelPluralSpanishMessages,
          modelContextSpanishMessages,
          packageSpanishMessages,
        ),
      ],
    },
  ],
  packageName,
);
