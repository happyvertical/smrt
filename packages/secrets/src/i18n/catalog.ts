import { enumSpanishMessages } from './enum-catalog.es.js';
import { enumEnglishMessages } from './enum-messages.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
/** Pure stock field inventory; no runtime registration or UI dependencies. */
import { fieldEnglishMessages } from './field-messages.js';
import { modelSpanishMessages } from './model-catalog.es.js';
import { modelEnglishMessages } from './model-messages.js';

const baseMessageCatalog = {
  packageName: '@happyvertical/smrt-secrets',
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
  ],
};

/** Pure qualified presentation defaults join the owning inventory once. */
export const messageCatalog = {
  packageName: baseMessageCatalog.packageName,
  messages: [
    ...baseMessageCatalog.messages,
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
  ],
};
