import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFieldRefs } from '@happyvertical/smrt-core';
import { describe, expect, it } from 'vitest';
import { Asset } from '../asset.js';
import { AssetAssociation } from '../asset-association.js';
import { AssetMetafield } from '../asset-metafield.js';
import { AssetStatus } from '../asset-status.js';
import { AssetType } from '../asset-type.js';
import { Folder } from '../folder.js';
import playground, {
  assetAttachmentMockAttachments,
  assetGridMockAssets,
} from '../playground.js';
import { AssetAttachmentsRecipe, AssetLibraryRecipe } from '../recipes.js';
import { AssetManager, AttachmentPanel } from '../svelte/index.js';

describe('assets feature recipes (#3725)', () => {
  const recipes = [AssetLibraryRecipe, AssetAttachmentsRecipe];

  it('declares the library and attachments workflows with unique ids', () => {
    expect(recipes.map((recipe) => recipe.id)).toEqual([
      'assets.library',
      'assets.attachments',
    ]);
  });

  it('binds navigation and models to the owning assets package', () => {
    expect(AssetLibraryRecipe.models).toEqual([
      Asset,
      Folder,
      AssetType,
      AssetStatus,
      AssetMetafield,
    ]);
    expect(AssetLibraryRecipe.nav).toEqual([
      {
        // Not "Assets": that is the section the recipe suggests.
        label: 'Files & media',
        labelKey: 'assets.recipe.files_media',
        model: Asset,
        icon: 'archive',
        description: 'Files and media you can organize, reuse and share.',
        descriptionKey:
          'assets.recipe.files_and_media_you_can_organize_reuse_and_share',
        noun: 'asset',
        nounKey: 'assets.recipe.asset',
      },
      {
        label: 'Folders',
        labelKey: 'assets.recipe.folders',
        model: Folder,
        icon: 'folder',
        description: 'Organize assets into clear, reusable groups.',
        descriptionKey:
          'assets.recipe.organize_assets_into_clear_reusable_groups',
        noun: 'folder',
        nounKey: 'assets.recipe.folder',
      },
    ]);
    expect(AssetAttachmentsRecipe.models).toEqual([Asset, AssetAssociation]);
    expect(AssetAttachmentsRecipe.nav).toEqual([
      {
        label: 'Attachments',
        labelKey: 'assets.recipe.attachments',
        key: 'attachments',
        model: Asset,
        icon: 'fileText',
        description:
          'Supporting files connected to the record you are viewing.',
        descriptionKey:
          'assets.recipe.supporting_files_connected_to_the_record_you_are_viewing',
        noun: 'attachment',
        nounKey: 'assets.recipe.attachment',
      },
    ]);
    expect(AssetAttachmentsRecipe.requires).toEqual(['assets.library']);
  });

  it('shares the Files and media card and Assets navigation section', () => {
    expect(AssetLibraryRecipe.group).toEqual({
      id: 'assets',
      label: 'Files and media',
      labelKey: 'assets.recipe.files_and_media',
      summary:
        'Organize files and media, then attach them to the records that need them.',
      summaryKey:
        'assets.recipe.organize_files_and_media_then_attach_them_to_the_records_that_need_them',
    });
    expect(AssetAttachmentsRecipe.group).toEqual(AssetLibraryRecipe.group);
    expect(AssetLibraryRecipe.section).toEqual({
      id: 'assets',
      label: 'Assets',
      labelKey: 'assets.recipe.assets',
      icon: 'folder',
      description: 'Files, media and attachments for your work.',
      descriptionKey: 'assets.recipe.files_media_and_attachments_for_your_work',
    });
    expect(AssetAttachmentsRecipe.section).toEqual(AssetLibraryRecipe.section);
  });

  it('declares host-contextual UI exports and browser-safe mock fixture seeds', () => {
    expect(AssetManager).toBeDefined();
    expect(AttachmentPanel).toBeDefined();
    expect(playground.entries).toHaveLength(2);
    expect(AssetLibraryRecipe.runtime).toBe('both');
    expect(AssetLibraryRecipe.surfaces).toBeUndefined();
    expect(AssetLibraryRecipe.demoSeed).toEqual({
      export: '@happyvertical/smrt-assets/playground#assetGridMockAssets',
    });
    expect(AssetAttachmentsRecipe.runtime).toBe('both');
    expect(AssetAttachmentsRecipe.surfaces).toBeUndefined();
    expect(AssetAttachmentsRecipe.demoSeed).toEqual({
      export:
        '@happyvertical/smrt-assets/playground#assetAttachmentMockAttachments',
    });
  });

  it('only requires a recipe declared in this package', () => {
    const ids = new Set(recipes.map((recipe) => recipe.id));
    for (const recipe of recipes) {
      for (const required of recipe.requires)
        expect(ids.has(required)).toBe(true);
    }
  });

  it('marks browser fixtures as mock data without a network upload', () => {
    expect(
      playground.entries.map((entry) => [entry.id, entry.modes?.mock?.label]),
    ).toEqual([
      ['private-attachments', 'Mock'],
      ['asset-grid', 'Mock'],
    ]);
    expect(assetGridMockAssets).toHaveLength(3);
    expect(assetGridMockAssets[0].sourceUri).toMatch(/^data:image\/svg\+xml/);
    expect(assetAttachmentMockAttachments).toEqual([
      expect.objectContaining({
        id: 'document-v2',
        name: 'Supplier quote.pdf',
        versions: [expect.objectContaining({ id: 'document-v1' })],
      }),
    ]);
  });

  describe('user-facing help', () => {
    const models = [
      [
        AssetLibraryRecipe,
        {
          Asset: new Asset(),
          Folder: new Folder(),
          AssetType: new AssetType(),
          AssetStatus: new AssetStatus(),
          AssetMetafield: new AssetMetafield(),
        },
      ],
      [
        AssetAttachmentsRecipe,
        { Asset: new Asset(), AssetAssociation: new AssetAssociation() },
      ],
    ] as const;

    it.each(models)('%s points at a complete help file', (recipe) => {
      expect(recipe.help).toMatch(/^\.\/assets-[a-z]+\.recipe\.md$/);
      const markdown = readFileSync(
        fileURLToPath(new URL(`../${recipe.help}`, import.meta.url)),
        'utf-8',
      );
      expect(markdown).toContain('## Overview');
      expect(markdown).toContain('## Tasks');
    });

    it.each(
      models,
    )('%s names only fields its models declare', (recipe, byName) => {
      const markdown = readFileSync(
        fileURLToPath(new URL(`../${recipe.help}`, import.meta.url)),
        'utf-8',
      );
      for (const reference of extractFieldRefs(markdown)) {
        const [modelName, fieldName = modelName] = reference.split('.');
        const model = byName[modelName as keyof typeof byName];
        expect(model, reference).toBeDefined();
        expect(fieldName in (model as object), reference).toBe(true);
      }
    });
  });
});
