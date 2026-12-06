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
  packageName: '@happyvertical/smrt-places',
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
      key: 'places.recipes.places.locations.label',
      locale: 'en',
      template: 'Places',
    },
    {
      key: 'places.recipes.places.locations.summary',
      locale: 'en',
      template:
        'Keep a list of the places your work happens, such as sites, buildings, rooms and storage zones, one inside another.',
    },
    {
      key: 'places.recipes.places.locations.section.label',
      locale: 'en',
      template: 'Locations',
    },
    {
      key: 'places.recipes.places.locations.section.description',
      locale: 'en',
      template: 'The places your work happens.',
    },
    {
      key: 'places.recipes.places.locations.nav.place.label',
      locale: 'en',
      template: 'Places',
    },
    {
      key: 'places.recipes.places.locations.nav.place.description',
      locale: 'en',
      template:
        'Every site, building, room and zone, with its address and what it is inside.',
    },
    {
      key: 'places.recipes.places.locations.nav.place.noun',
      locale: 'en',
      template: 'place',
    },
    {
      key: 'places.recipes.places.locations.nav.placetype.label',
      locale: 'en',
      template: 'Place types',
    },
    {
      key: 'places.recipes.places.locations.nav.placetype.description',
      locale: 'en',
      template: 'The kinds of place you keep, such as building or room.',
    },
    {
      key: 'places.recipes.places.locations.nav.placetype.noun',
      locale: 'en',
      template: 'place type',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.typeid.label',
      locale: 'en',
      template: 'Type',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.parentid.label',
      locale: 'en',
      template: 'Inside',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.parentid.help',
      locale: 'en',
      template:
        'The larger place this one is part of, such as the building a room is in.',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.streetnumber.label',
      locale: 'en',
      template: 'Street number',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.streetname.label',
      locale: 'en',
      template: 'Street name',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.postalcode.label',
      locale: 'en',
      template: 'Postal code',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.countrycode.label',
      locale: 'en',
      template: 'Country code',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.timezone.label',
      locale: 'en',
      template: 'Time zone',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.externalid.label',
      locale: 'en',
      template: 'Map reference',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.source.label',
      locale: 'en',
      template: 'Map provider',
    },
    {
      key: 'places.recipes.places.locations.label',
      locale: 'es',
      template: 'Lugares',
    },
    {
      key: 'places.recipes.places.locations.summary',
      locale: 'es',
      template:
        'Lleva una lista de los lugares donde trabajas, como instalaciones, edificios, habitaciones y zonas de almacenamiento, unos dentro de otros.',
    },
    {
      key: 'places.recipes.places.locations.section.label',
      locale: 'es',
      template: 'Ubicaciones',
    },
    {
      key: 'places.recipes.places.locations.section.description',
      locale: 'es',
      template: 'Los lugares donde trabajas.',
    },
    {
      key: 'places.recipes.places.locations.nav.place.label',
      locale: 'es',
      template: 'Lugares',
    },
    {
      key: 'places.recipes.places.locations.nav.place.description',
      locale: 'es',
      template:
        'Cada instalación, edificio, habitación y zona, con su dirección y el lugar al que pertenece.',
    },
    {
      key: 'places.recipes.places.locations.nav.place.noun',
      locale: 'es',
      template: 'lugar',
    },
    {
      key: 'places.recipes.places.locations.nav.placetype.label',
      locale: 'es',
      template: 'Tipos de lugares',
    },
    {
      key: 'places.recipes.places.locations.nav.placetype.description',
      locale: 'es',
      template:
        'Los tipos de lugares que registras, como edificios o habitaciones.',
    },
    {
      key: 'places.recipes.places.locations.nav.placetype.noun',
      locale: 'es',
      template: 'tipo de lugar',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.typeid.label',
      locale: 'es',
      template: 'Tipo',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.parentid.label',
      locale: 'es',
      template: 'Dentro de',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.parentid.help',
      locale: 'es',
      template:
        'El lugar de mayor tamaño al que pertenece este, como el edificio que contiene una habitación.',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.streetnumber.label',
      locale: 'es',
      template: 'Número de la calle',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.streetname.label',
      locale: 'es',
      template: 'Nombre de la calle',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.postalcode.label',
      locale: 'es',
      template: 'Código postal',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.countrycode.label',
      locale: 'es',
      template: 'Código de país',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.timezone.label',
      locale: 'es',
      template: 'Zona horaria',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.externalid.label',
      locale: 'es',
      template: 'Referencia del mapa',
    },
    {
      key: 'places.recipes.places.locations.options.place.fields.source.label',
      locale: 'es',
      template: 'Proveedor del mapa',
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
