import { enumSpanishMessages } from './enum-catalog.es.js';
import { enumEnglishMessages } from './enum-messages.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';
import { inheritedFieldSpanishMessages } from './inherited-field-catalog.es.js';
import { inheritedFieldEnglishMessages } from './inherited-field-messages.js';
import { modelSpanishMessages } from './model-catalog.es.js';
import { modelContextSpanishMessages } from './model-context-catalog.es.js';
import { modelContextEnglishMessages } from './model-context-messages.js';
import { modelEnglishMessages } from './model-messages.js';
import { modelPluralSpanishMessages } from './model-plural-catalog.es.js';
import { modelPluralEnglishMessages } from './model-plural-messages.js';
import { packageSpanishMessages } from './package-catalog.es.js';
import { packageEnglishMessages } from './package-messages.js';

/** Pure authored recipe presentation inventory; no component/runtime imports. */
const baseMessageCatalog = {
  packageName: '@happyvertical/smrt-ledgers',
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
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.label',
      locale: 'en',
      template: 'Bookkeeping',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.summary',
      locale: 'en',
      template:
        'Keep your books: a chart of accounts and double-entry journals.',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.section.label',
      locale: 'en',
      template: 'Accounting',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.section.description',
      locale: 'en',
      template: 'Your books: accounts, journals and balances.',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.nav.account.label',
      locale: 'en',
      template: 'Accounts',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.nav.account.description',
      locale: 'en',
      template:
        'The accounts your books are kept in, like sales, rent and bank.',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.nav.journal.label',
      locale: 'en',
      template: 'Journals',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.nav.journal.description',
      locale: 'en',
      template:
        'The entries behind your accounts, so every dollar has a trail.',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.label',
      locale: 'es',
      template: 'Contabilidad',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.summary',
      locale: 'es',
      template:
        'Lleva tus libros: un plan de cuentas y diarios de partida doble.',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.section.label',
      locale: 'es',
      template: 'Contabilidad',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.section.description',
      locale: 'es',
      template: 'Tus libros: cuentas, diarios y saldos.',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.nav.account.label',
      locale: 'es',
      template: 'Cuentas',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.nav.account.description',
      locale: 'es',
      template: 'Las cuentas de tus libros, como ventas, alquiler y banco.',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.nav.journal.label',
      locale: 'es',
      template: 'Diarios',
    },
    {
      key: 'ledgers.recipes.ledgers.bookkeeping.nav.journal.description',
      locale: 'es',
      template:
        'Los asientos de tus cuentas, para poder rastrear cada importe.',
    },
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
    ...Object.entries(modelContextEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(modelContextSpanishMessages).map(([key, template]) => ({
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
  ],
};
