/** Pure host chrome inventory, safe before component loading. */

import { spanishMessages } from './catalog.es.js';
import { messageCatalog as english } from './catalog.generated.js';
export const messageCatalog = {
  packageName: english.packageName,
  messages: [
    ...english.messages,
    ...Object.entries(spanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
  ],
};
