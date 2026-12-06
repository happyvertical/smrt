import { enumSpanishMessages } from './enum-catalog.es.js';
import { enumEnglishMessages } from './enum-messages.js';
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
import { screenFieldSpanishMessages } from './screen-field-catalog.es.js';
import { screenFieldEnglishMessages } from './screen-field-messages.js';

/** Server-safe authored recipe catalog; no registration or UI imports. */
const baseMessageCatalog = {
  packageName: '@happyvertical/smrt-profiles',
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
      key: 'profiles.recipes.identity.label',
      locale: 'en',
      template: 'People and organizations',
    },
    {
      key: 'profiles.recipes.identity.summary',
      locale: 'en',
      template: 'Name and classify the people and organizations you work with.',
    },
    {
      key: 'profiles.recipes.identity.section.label',
      locale: 'en',
      template: 'People',
    },
    {
      key: 'profiles.recipes.identity.section.description',
      locale: 'en',
      template: 'The people and organizations your business works with.',
    },
    {
      key: 'profiles.recipes.audit_log.label',
      locale: 'en',
      template: 'Activity log',
    },
    {
      key: 'profiles.recipes.audit_log.summary',
      locale: 'en',
      template: 'Review who changed a record and when.',
    },
    {
      key: 'profiles.recipes.audit_log.group.label',
      locale: 'en',
      template: 'Activity',
    },
    {
      key: 'profiles.recipes.audit_log.group.summary',
      locale: 'en',
      template: 'Review authorized record history independently of messaging.',
    },
    {
      key: 'profiles.recipes.audit_log.section.label',
      locale: 'en',
      template: 'Activity',
    },
    {
      key: 'profiles.recipes.audit_log.section.description',
      locale: 'en',
      template: 'See who changed records and why.',
    },
    {
      key: 'profiles.recipes.audit_log.surfaces.0.label',
      locale: 'en',
      template: 'Activity log',
    },
    {
      key: 'profiles.recipes.identity.label',
      locale: 'es',
      template: 'Personas y organizaciones',
    },
    {
      key: 'profiles.recipes.identity.summary',
      locale: 'es',
      template:
        'Nombra y clasifica a las personas y organizaciones con las que trabajas.',
    },
    {
      key: 'profiles.recipes.identity.section.label',
      locale: 'es',
      template: 'Personas',
    },
    {
      key: 'profiles.recipes.identity.section.description',
      locale: 'es',
      template: 'Las personas y organizaciones con las que trabaja tu empresa.',
    },
    {
      key: 'profiles.recipes.audit_log.label',
      locale: 'es',
      template: 'Registro de actividad',
    },
    {
      key: 'profiles.recipes.audit_log.summary',
      locale: 'es',
      template: 'Revisa quién modificó un registro y cuándo.',
    },
    {
      key: 'profiles.recipes.audit_log.group.label',
      locale: 'es',
      template: 'Actividad',
    },
    {
      key: 'profiles.recipes.audit_log.group.summary',
      locale: 'es',
      template:
        'Revisa el historial autorizado de los registros independientemente de los mensajes.',
    },
    {
      key: 'profiles.recipes.audit_log.section.label',
      locale: 'es',
      template: 'Actividad',
    },
    {
      key: 'profiles.recipes.audit_log.section.description',
      locale: 'es',
      template: 'Consulta quién modificó los registros y por qué.',
    },
    {
      key: 'profiles.recipes.audit_log.surfaces.0.label',
      locale: 'es',
      template: 'Registro de actividad',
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
    ...Object.entries(screenFieldEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(screenFieldSpanishMessages).map(([key, template]) => ({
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
