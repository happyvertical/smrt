/**
 * Declared recipes for smrt-places (#4409): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Place } from './models/Place';
import { PlaceType } from './models/PlaceType';

/**
 * Places: the buildings, rooms, zones and sites where work happens, one
 * inside another. `PlaceAsset` (the picture join) is closed to every surface
 * and stays out of the recipe.
 */
export class PlacesLocationsRecipe extends SmrtRecipe {
  static id = 'places.locations';
  static help = './locations.recipe.md';
  static label = 'Places';
  static labelKey = 'places.recipes.places.locations.label';
  static summary =
    'Keep a list of the places your work happens, such as sites, buildings, rooms and storage zones, one inside another.';
  static summaryKey = 'places.recipes.places.locations.summary';
  static synonyms = [
    'places',
    'locations',
    'sites',
    'buildings',
    'rooms',
    'addresses',
    'warehouses',
  ];
  static section = {
    id: 'places',
    label: 'Locations',
    labelKey: 'places.recipes.places.locations.section.label',
    icon: 'home',
    description: 'The places your work happens.',
    descriptionKey: 'places.recipes.places.locations.section.description',
  };
  static models = [Place, PlaceType];
  static nav = [
    {
      label: 'Places',
      labelKey: 'places.recipes.places.locations.nav.place.label',
      model: Place,
      icon: 'home',
      description:
        'Every site, building, room and zone, with its address and what it is inside.',
      descriptionKey: 'places.recipes.places.locations.nav.place.description',
      noun: 'place',
      nounKey: 'places.recipes.places.locations.nav.place.noun',
    },
    {
      label: 'Place types',
      labelKey: 'places.recipes.places.locations.nav.placetype.label',
      model: PlaceType,
      icon: 'tag',
      description: 'The kinds of place you keep, such as building or room.',
      descriptionKey:
        'places.recipes.places.locations.nav.placetype.description',
      noun: 'place type',
      nounKey: 'places.recipes.places.locations.nav.placetype.noun',
    },
  ];
  static options = {
    Place: {
      fields: {
        name: { order: 1 },
        typeId: {
          label: 'Type',
          labelKey:
            'places.recipes.places.locations.options.place.fields.typeid.label',
          order: 2,
        },
        parentId: {
          label: 'Inside',
          labelKey:
            'places.recipes.places.locations.options.place.fields.parentid.label',
          help: 'The larger place this one is part of, such as the building a room is in.',
          helpKey:
            'places.recipes.places.locations.options.place.fields.parentid.help',
          order: 3,
        },
        description: { order: 4 },
        streetNumber: {
          label: 'Street number',
          labelKey:
            'places.recipes.places.locations.options.place.fields.streetnumber.label',
          order: 5,
        },
        streetName: {
          label: 'Street name',
          labelKey:
            'places.recipes.places.locations.options.place.fields.streetname.label',
          order: 6,
        },
        city: { order: 7 },
        region: { order: 8 },
        country: { order: 9 },
        postalCode: {
          label: 'Postal code',
          labelKey:
            'places.recipes.places.locations.options.place.fields.postalcode.label',
          order: 10,
        },
        latitude: { visibility: 'advanced' },
        longitude: { visibility: 'advanced' },
        countryCode: {
          label: 'Country code',
          labelKey:
            'places.recipes.places.locations.options.place.fields.countrycode.label',
          visibility: 'advanced',
        },
        timezone: {
          label: 'Time zone',
          labelKey:
            'places.recipes.places.locations.options.place.fields.timezone.label',
          visibility: 'advanced',
        },
        externalId: {
          label: 'Map reference',
          labelKey:
            'places.recipes.places.locations.options.place.fields.externalid.label',
          visibility: 'advanced',
        },
        source: {
          label: 'Map provider',
          labelKey:
            'places.recipes.places.locations.options.place.fields.source.label',
          visibility: 'advanced',
        },
        metadata: { visibility: 'hidden' },
        tenantId: { visibility: 'hidden' },
        createdAt: { visibility: 'hidden' },
        updatedAt: { visibility: 'hidden' },
      },
    },
    PlaceType: {
      fields: {
        name: { order: 1 },
        description: { order: 2 },
        createdAt: { visibility: 'hidden' },
        updatedAt: { visibility: 'hidden' },
      },
    },
  } as const;
}
