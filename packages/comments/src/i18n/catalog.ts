/** Server-safe inventory independent of lazy components, registry, database and browser state. */
import { assembleApplicationCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { spanishCatalog } from './catalog.es.js';
import { messageCatalog as englishCatalog } from './catalog.generated.js';
import { enumSpanishMessages } from './enum-catalog.es.js';
import { enumEnglishMessages } from './enum-messages.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';
import { inheritedFieldSpanishMessages } from './inherited-field-catalog.es.js';
import { inheritedFieldEnglishMessages } from './inherited-field-messages.js';
import { modelSpanishMessages } from './model-catalog.es.js';
import { modelEnglishMessages } from './model-messages.js';
import { modelPluralSpanishMessages } from './model-plural-catalog.es.js';
import { modelPluralEnglishMessages } from './model-plural-messages.js';
import { packageSpanishMessages } from './package-catalog.es.js';
import { packageEnglishMessages } from './package-messages.js';

const fieldCatalog = {
  packageName: '@happyvertical/smrt-comments',
  messages: [
    ...Object.entries(fieldEnglishMessages).map(([key, template]) => ({
      key,
      template,
      locale: 'en',
    })),
    ...Object.entries(fieldSpanishMessages).map(([key, template]) => ({
      key,
      template,
      locale: 'es',
    })),
  ],
};
const enumBaseMessageCatalog = assembleApplicationCatalog(
  [englishCatalog, spanishCatalog, fieldCatalog],
  '@happyvertical/smrt-comments',
);

/** Pure qualified presentation defaults join the owning inventory once. */
const completeMessageCatalog = {
  packageName: enumBaseMessageCatalog.packageName,
  messages: [
    ...enumBaseMessageCatalog.messages,
    ...Object.entries(enumEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(enumSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    ...Object.entries(inheritedFieldEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(inheritedFieldSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    ...Object.entries(modelPluralEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(modelPluralSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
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
};

export const messageCatalog = assembleApplicationCatalog(
  [completeMessageCatalog],
  '@happyvertical/smrt-comments',
);
