/**
 * Declared feature recipes for smrt-assets (#3725).
 *
 * The recipes describe the package's model-backed asset workflows and their
 * public UI metadata. Storage remains application-owned, so no provider is
 * declared here. The package's UI components require host persistence or
 * record authorization context, so neither recipe declares a standalone
 * placement.
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Asset } from './asset.js';
import { AssetAssociation } from './asset-association.js';
import { AssetMetafield } from './asset-metafield.js';
import { AssetStatus } from './asset-status.js';
import { AssetType } from './asset-type.js';
import { Folder } from './folder.js';

/** Organize, classify, and manage a library of files and media. */
export class AssetLibraryRecipe extends SmrtRecipe {
  static id = 'assets.library';
  static help = './assets-library.recipe.md';
  static label = 'Asset Library';
  static labelKey = 'assets.recipe.asset_library';
  static summary =
    'Organize files and media with folders, types, and statuses.';
  static summaryKey =
    'assets.recipe.organize_files_and_media_with_folders_types_and_statuses';
  static synonyms = ['media library', 'file library', 'digital assets'];
  static group = {
    id: 'assets',
    label: 'Files and media',
    labelKey: 'assets.recipe.files_and_media',
    summary:
      'Organize files and media, then attach them to the records that need them.',
    summaryKey:
      'assets.recipe.organize_files_and_media_then_attach_them_to_the_records_that_need_them',
  };
  static section = {
    id: 'assets',
    label: 'Assets',
    labelKey: 'assets.recipe.assets',
    icon: 'folder',
    description: 'Files, media and attachments for your work.',
    descriptionKey: 'assets.recipe.files_media_and_attachments_for_your_work',
  };
  static models = [Asset, Folder, AssetType, AssetStatus, AssetMetafield];
  static runtime = 'both' as const;
  static demoSeed = {
    export: '@happyvertical/smrt-assets/playground#assetGridMockAssets',
  } as const;
  static nav = [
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
  ];
  static options = {
    Asset: {
      fields: {
        name: { label: 'Name', labelKey: 'assets.recipe.name', order: 1 },
        description: { order: 2 },
        folderId: {
          label: 'Folder',
          labelKey: 'assets.recipe.folder',
          order: 3,
        },
        typeSlug: { label: 'Type', labelKey: 'assets.recipe.type', order: 4 },
        statusSlug: {
          label: 'Status',
          labelKey: 'assets.recipe.status',
          order: 5,
        },
        mimeType: {
          label: 'File type',
          labelKey: 'assets.recipe.file_type',
          order: 6,
        },
      },
    },
    Folder: {
      fields: {
        parentId: {
          help: 'The containing folder; leave empty to place this folder at the top level.',
          helpKey:
            'assets.recipe.the_containing_folder_leave_empty_to_place_this_folder_at_the_top_level',
        },
        name: { label: 'Name', labelKey: 'assets.recipe.name', order: 1 },
        description: { order: 2 },
      },
    },
  } as const;
}

/** Attach authorized files to records while retaining their provenance. */
export class AssetAttachmentsRecipe extends SmrtRecipe {
  static id = 'assets.attachments';
  static help = './assets-attachments.recipe.md';
  static label = 'Attachments';
  static labelKey = 'assets.recipe.attachments';
  static summary =
    'Attach authorized files to records and retain their history.';
  static summaryKey =
    'assets.recipe.attach_authorized_files_to_records_and_retain_their_history';
  static synonyms = [
    'file attachments',
    'record files',
    'supporting documents',
  ];
  static group = {
    id: 'assets',
    label: 'Files and media',
    labelKey: 'assets.recipe.files_and_media',
    summary:
      'Organize files and media, then attach them to the records that need them.',
    summaryKey:
      'assets.recipe.organize_files_and_media_then_attach_them_to_the_records_that_need_them',
  };
  static section = {
    id: 'assets',
    label: 'Assets',
    labelKey: 'assets.recipe.assets',
    icon: 'folder',
    description: 'Files, media and attachments for your work.',
    descriptionKey: 'assets.recipe.files_media_and_attachments_for_your_work',
  };
  static models = [Asset, AssetAssociation];
  static runtime = 'both' as const;
  static demoSeed = {
    export:
      '@happyvertical/smrt-assets/playground#assetAttachmentMockAttachments',
  } as const;
  static nav = [
    {
      label: 'Attachments',
      labelKey: 'assets.recipe.attachments',
      key: 'attachments',
      model: Asset,
      icon: 'fileText',
      description: 'Supporting files connected to the record you are viewing.',
      descriptionKey:
        'assets.recipe.supporting_files_connected_to_the_record_you_are_viewing',
      noun: 'attachment',
      nounKey: 'assets.recipe.attachment',
    },
  ];
  static requires = ['assets.library'];
  static options = {
    Asset: {
      fields: {
        name: {
          label: 'File name',
          labelKey: 'assets.recipe.file_name',
          order: 1,
        },
        description: {
          label: 'Description',
          labelKey: 'assets.recipe.description',
          order: 2,
        },
        mimeType: {
          label: 'File type',
          labelKey: 'assets.recipe.file_type',
          order: 3,
        },
      },
    },
    AssetAssociation: {
      fields: {
        assetId: {
          label: 'Attachment',
          labelKey: 'assets.recipe.attachment',
          order: 1,
        },
        metaType: {
          help: 'The kind of record this file is connected to, such as an article or event.',
          helpKey:
            'assets.recipe.the_kind_of_record_this_file_is_connected_to_such_as_an_article_or_event',
        },
        metaId: {
          help: 'The specific record that this file is connected to.',
          helpKey:
            'assets.recipe.the_specific_record_that_this_file_is_connected_to',
        },
        role: {
          label: 'Role',
          labelKey: 'assets.recipe.role',
          order: 2,
          help: 'How this file is used by the related record, such as a cover image or attachment.',
          helpKey:
            'assets.recipe.how_this_file_is_used_by_the_related_record_such_as_a_cover_image_or_attachment',
        },
        sortOrder: {
          label: 'Display order',
          labelKey: 'assets.recipe.display_order',
          order: 3,
          help: 'The position of this attachment among files with the same role; lower numbers appear first.',
          helpKey:
            'assets.recipe.the_position_of_this_attachment_among_files_with_the_same_role_lower_numbers_appear_first',
        },
      },
    },
  } as const;
}
