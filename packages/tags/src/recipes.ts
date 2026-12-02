/**
 * Declared recipes for smrt-tags (#3719): small, user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 *
 * `tags.taxonomy` is the first app-wide feature recipe. It is browser-safe
 * and has no prerequisites, so it doubles as the pipeline proof for the
 * feature catalogue. It describes model-backed taxonomy without a standalone
 * surface, provider, or demo seed.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Tag } from './tag.js';
import { TagAlias } from './tag-alias.js';

/** A shared tag vocabulary: nested tags with alternative names. */
export class TaxonomyRecipe extends SmrtRecipe {
  static id = 'tags.taxonomy';
  static help = './taxonomy.recipe.md';
  static label = 'Taxonomy';
  static labelKey = 'tags.recipes.tags.taxonomy.label';
  static summary =
    'Organise anything with a shared set of nested tags and alternative names.';
  static summaryKey = 'tags.recipes.tags.taxonomy.summary';
  static synonyms = ['tags', 'tagging', 'categories', 'labels', 'topics'];
  static section = {
    id: 'taxonomy',
    label: 'Taxonomy',
    labelKey: 'tags.recipes.tags.taxonomy.section.label',
    icon: 'tag',
    description: 'The tags people use to sort and find things.',
    descriptionKey: 'tags.recipes.tags.taxonomy.section.description',
  };
  static models = [Tag, TagAlias];
  static nav = [
    {
      label: 'Tags',
      labelKey: 'tags.recipes.tags.taxonomy.nav.tag.label',
      model: Tag,
      icon: 'tag',
      description: 'The shared set of tags, including tags inside other tags.',
      descriptionKey: 'tags.recipes.tags.taxonomy.nav.tag.description',
    },
    {
      label: 'Alternative names',
      labelKey: 'tags.recipes.tags.taxonomy.nav.tagalias.label',
      model: TagAlias,
      icon: 'book',
      description:
        'Other names and translations that lead people to the same tag.',
      descriptionKey: 'tags.recipes.tags.taxonomy.nav.tagalias.description',
    },
  ];
  // Literal values (`as const` keeps `visibility` a literal type): the scanner
  // reads these statically. `level` is recalculated when a tag moves, so it is
  // shown to no one and never edited by hand.
  static options = {
    Tag: {
      fields: {
        name: { order: 1 },
        // `parentId` comes from the hierarchy base class in core, which does not
        // describe it; the recipe supplies the user-facing hint instead.
        parentId: {
          label: 'Parent tag',
          labelKey:
            'tags.recipes.tags.taxonomy.options.tag.fields.parentid.label',
          help: 'The broader tag this one sits under. Leave it empty for a top-level tag.',
          helpKey:
            'tags.recipes.tags.taxonomy.options.tag.fields.parentid.help',
          order: 2,
        },
        description: { order: 3 },
        level: { visibility: 'hidden', locked: true },
        metadata: { visibility: 'advanced' },
      },
    },
    TagAlias: {
      fields: {
        alias: {
          label: 'Alternative name',
          labelKey:
            'tags.recipes.tags.taxonomy.options.tagalias.fields.alias.label',
          order: 1,
        },
        tagSlug: {
          label: 'Tag',
          labelKey:
            'tags.recipes.tags.taxonomy.options.tagalias.fields.tagslug.label',
          order: 2,
        },
        language: { order: 3 },
      },
    },
  } as const;
}
