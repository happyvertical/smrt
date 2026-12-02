/** Server-safe inventory: no Svelte imports or registration side effects. */
import type {
  ApplicationMessage,
  ApplicationMessageCatalog,
} from '@happyvertical/smrt-ui/i18n/catalog';
import { messageCatalog as englishCatalog } from './catalog.generated.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';
import { spanishMessages } from './spanish.js';

const messages: ApplicationMessage[] = [
  ...englishCatalog.messages,
  ...Object.entries(fieldEnglishMessages).map(([key, template]) => ({
    key,
    locale: 'en',
    template,
  })),
  ...Object.entries(spanishMessages).map(([key, template]) => ({
    key,
    locale: 'es',
    template,
  })),
  ...Object.entries(fieldSpanishMessages).map(([key, template]) => ({
    key,
    locale: 'es',
    template,
  })),
];
const inventory = new Map<string, ApplicationMessage>();
for (const message of messages) {
  const id = message.locale + ':' + message.key;
  const existing = inventory.get(id);
  if (existing && existing.template !== message.template)
    throw new Error('Conflicting catalog message: ' + id);
  inventory.set(id, message);
}
export const messageCatalog: ApplicationMessageCatalog = {
  packageName: englishCatalog.packageName,
  messages: [...inventory.values()],
};
