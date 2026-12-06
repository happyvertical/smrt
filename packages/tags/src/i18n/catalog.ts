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
import { screenFieldSpanishMessages } from './screen-field-catalog.es.js';
import { screenFieldEnglishMessages } from './screen-field-messages.js';

/** Pure authored recipe presentation inventory; no component/runtime imports. */
const baseMessageCatalog = {
  packageName: '@happyvertical/smrt-tags',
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
      key: 'tags.recipes.tags.taxonomy.label',
      locale: 'en',
      template: 'Taxonomy',
    },
    {
      key: 'tags.recipes.tags.taxonomy.summary',
      locale: 'en',
      template:
        'Organise anything with a shared set of nested tags and alternative names.',
    },
    {
      key: 'tags.recipes.tags.taxonomy.section.label',
      locale: 'en',
      template: 'Taxonomy',
    },
    {
      key: 'tags.recipes.tags.taxonomy.section.description',
      locale: 'en',
      template: 'The tags people use to sort and find things.',
    },
    {
      key: 'tags.recipes.tags.taxonomy.nav.tag.label',
      locale: 'en',
      template: 'Tags',
    },
    {
      key: 'tags.recipes.tags.taxonomy.nav.tag.description',
      locale: 'en',
      template: 'The shared set of tags, including tags inside other tags.',
    },
    {
      key: 'tags.recipes.tags.taxonomy.nav.tagalias.label',
      locale: 'en',
      template: 'Alternative names',
    },
    {
      key: 'tags.recipes.tags.taxonomy.nav.tagalias.description',
      locale: 'en',
      template:
        'Other names and translations that lead people to the same tag.',
    },
    {
      key: 'tags.recipes.tags.taxonomy.options.tag.fields.parentid.label',
      locale: 'en',
      template: 'Parent tag',
    },
    {
      key: 'tags.recipes.tags.taxonomy.options.tag.fields.parentid.help',
      locale: 'en',
      template:
        'The broader tag this one sits under. Leave it empty for a top-level tag.',
    },
    {
      key: 'tags.recipes.tags.taxonomy.options.tagalias.fields.alias.label',
      locale: 'en',
      template: 'Alternative name',
    },
    {
      key: 'tags.recipes.tags.taxonomy.options.tagalias.fields.tagslug.label',
      locale: 'en',
      template: 'Tag',
    },
    {
      key: 'tags.recipes.tags.taxonomy.label',
      locale: 'es',
      template: 'Taxonomía',
    },
    {
      key: 'tags.recipes.tags.taxonomy.summary',
      locale: 'es',
      template:
        'Organiza cualquier cosa con un conjunto compartido de etiquetas anidadas y nombres alternativos.',
    },
    {
      key: 'tags.recipes.tags.taxonomy.section.label',
      locale: 'es',
      template: 'Taxonomía',
    },
    {
      key: 'tags.recipes.tags.taxonomy.section.description',
      locale: 'es',
      template:
        'Las etiquetas que las personas usan para clasificar y encontrar elementos.',
    },
    {
      key: 'tags.recipes.tags.taxonomy.nav.tag.label',
      locale: 'es',
      template: 'Etiquetas',
    },
    {
      key: 'tags.recipes.tags.taxonomy.nav.tag.description',
      locale: 'es',
      template:
        'El conjunto compartido de etiquetas, incluidas las etiquetas dentro de otras.',
    },
    {
      key: 'tags.recipes.tags.taxonomy.nav.tagalias.label',
      locale: 'es',
      template: 'Nombres alternativos',
    },
    {
      key: 'tags.recipes.tags.taxonomy.nav.tagalias.description',
      locale: 'es',
      template: 'Otros nombres y traducciones que llevan a la misma etiqueta.',
    },
    {
      key: 'tags.recipes.tags.taxonomy.options.tag.fields.parentid.label',
      locale: 'es',
      template: 'Etiqueta superior',
    },
    {
      key: 'tags.recipes.tags.taxonomy.options.tag.fields.parentid.help',
      locale: 'es',
      template:
        'La etiqueta más amplia a la que pertenece esta. Déjalo vacío para una etiqueta de nivel superior.',
    },
    {
      key: 'tags.recipes.tags.taxonomy.options.tagalias.fields.alias.label',
      locale: 'es',
      template: 'Nombre alternativo',
    },
    {
      key: 'tags.recipes.tags.taxonomy.options.tagalias.fields.tagslug.label',
      locale: 'es',
      template: 'Etiqueta',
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
