/**
 * Images Module UI Slot Declarations
 *
 * This file defines the UI extension points for the images module.
 * UI components are implemented in the ./svelte subpath.
 */

import type { ModuleUISlot, SmrtModuleMeta } from '@happyvertical/smrt-types';

/**
 * Images module UI slots
 */
export const IMAGES_UI_SLOTS: Record<string, ModuleUISlot> = {
  'assets-gallery': {
    id: 'assets-gallery',
    label: 'Assets Gallery',
    labelKey: 'images.metadata.assets_gallery',
    description: 'Grid gallery of image assets with filtering and selection',
    descriptionKey:
      'images.metadata.grid_gallery_of_image_assets_with_filtering_and_selection',
    icon: 'images',
    category: 'list',
    order: 1,
    propsInterface: 'AssetsGalleryProps',
  },
  'image-editor': {
    id: 'image-editor',
    label: 'Image Editor',
    labelKey: 'images.metadata.image_editor',
    description:
      'Resize, crop, convert, and AI-edit an image with derivative tracking',
    descriptionKey:
      'images.metadata.resize_crop_convert_and_ai_edit_an_image_with_derivative_tracking',
    icon: 'image',
    category: 'form',
    order: 2,
    propsInterface: 'ImageEditorProps',
  },
  'image-uploader': {
    id: 'image-uploader',
    label: 'Image Uploader',
    labelKey: 'images.metadata.image_uploader',
    description: 'Upload images with metadata extraction and AI categorization',
    descriptionKey:
      'images.metadata.upload_images_with_metadata_extraction_and_ai_categorization',
    icon: 'upload',
    category: 'form',
    order: 3,
    propsInterface: 'ImageUploaderProps',
  },
};

/**
 * Images module metadata
 */
export const IMAGES_MODULE_META: SmrtModuleMeta = {
  name: '@happyvertical/smrt-images',
  displayName: 'Images',
  displayNameKey: 'images.metadata.images',
  description:
    'Image asset management with AI-powered categorization, search, editing, and metadata extraction',
  descriptionKey:
    'images.metadata.image_asset_management_with_ai_powered_categorization_search_editing_and_metadata_extraction',
  uiSlots: IMAGES_UI_SLOTS,
  models: ['Image'],
  collections: ['ImageCollection'],
};
