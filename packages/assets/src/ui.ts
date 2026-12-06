/**
 * Assets Module UI Slot Declarations
 *
 * This file defines the UI extension points for the assets module.
 * UI components are implemented in the ./svelte subpath.
 */

import type { ModuleUISlot, SmrtModuleMeta } from '@happyvertical/smrt-types';

/**
 * Assets module UI slots
 */
export const ASSETS_UI_SLOTS: Record<string, ModuleUISlot> = {
  'attachment-list': {
    id: 'attachment-list',
    label: 'Attachment List',
    labelKey: 'assets.metadata.attachment_list',
    description: 'Authorized private links and supplied version history',
    descriptionKey:
      'assets.metadata.authorized_private_links_and_supplied_version_history',
    icon: 'file-text',
    category: 'list',
    order: 8,
    propsInterface: 'AttachmentListProps',
  },
  'attachment-upload': {
    id: 'attachment-upload',
    label: 'Attachment Upload',
    labelKey: 'assets.metadata.attachment_upload',
    description:
      'Native multipart upload with retained request fields and recovery guidance',
    descriptionKey:
      'assets.metadata.native_multipart_upload_with_retained_request_fields_and_recovery_guidance',
    icon: 'upload',
    category: 'form',
    order: 9,
    propsInterface: 'AttachmentUploadProps',
  },
  'attachment-panel': {
    id: 'attachment-panel',
    label: 'Attachments',
    labelKey: 'assets.metadata.attachments',
    description: 'Attachment list and optional native upload composition',
    descriptionKey:
      'assets.metadata.attachment_list_and_optional_native_upload_composition',
    icon: 'file-text',
    category: 'display',
    order: 10,
    propsInterface: 'AttachmentPanelProps',
  },
  'asset-manager': {
    id: 'asset-manager',
    label: 'Asset Manager',
    labelKey: 'assets.metadata.asset_manager',
    description:
      'Combined asset management surface with toolbar, grid/list view, detail, and selection',
    descriptionKey:
      'assets.metadata.combined_asset_management_surface_with_toolbar_grid_list_view_detail_and_selection',
    icon: 'folder-image',
    category: 'admin',
    order: 1,
    propsInterface: 'AssetManagerProps',
  },
  'asset-grid': {
    id: 'asset-grid',
    label: 'Asset Grid',
    labelKey: 'assets.metadata.asset_grid',
    description: 'Grid view of asset thumbnails with selection',
    descriptionKey:
      'assets.metadata.grid_view_of_asset_thumbnails_with_selection',
    icon: 'grid',
    category: 'list',
    order: 2,
    propsInterface: 'AssetGridProps',
  },
  'asset-list': {
    id: 'asset-list',
    label: 'Asset List',
    labelKey: 'assets.metadata.asset_list',
    description: 'Sortable list view of assets with metadata columns',
    descriptionKey:
      'assets.metadata.sortable_list_view_of_assets_with_metadata_columns',
    icon: 'list',
    category: 'list',
    order: 3,
    propsInterface: 'AssetListProps',
  },
  'asset-detail': {
    id: 'asset-detail',
    label: 'Asset Detail',
    labelKey: 'assets.metadata.asset_detail',
    description: 'Detailed view of a single asset with metadata and preview',
    descriptionKey:
      'assets.metadata.detailed_view_of_a_single_asset_with_metadata_and_preview',
    icon: 'file-text',
    category: 'detail',
    order: 4,
    propsInterface: 'AssetDetailProps',
  },
  'asset-toolbar': {
    id: 'asset-toolbar',
    label: 'Asset Toolbar',
    labelKey: 'assets.metadata.asset_toolbar',
    description: 'Toolbar with view toggle, filters, sort, and upload action',
    descriptionKey:
      'assets.metadata.toolbar_with_view_toggle_filters_sort_and_upload_action',
    icon: 'sliders',
    category: 'action',
    order: 5,
    propsInterface: 'AssetToolbarProps',
  },
  'asset-action-bar': {
    id: 'asset-action-bar',
    label: 'Asset Action Bar',
    labelKey: 'assets.metadata.asset_action_bar',
    description: 'Bulk action bar shown when assets are selected',
    descriptionKey:
      'assets.metadata.bulk_action_bar_shown_when_assets_are_selected',
    icon: 'more-horizontal',
    category: 'action',
    order: 6,
    propsInterface: 'ActionBarProps',
  },
  'asset-create-modal': {
    id: 'asset-create-modal',
    label: 'Create Asset Modal',
    labelKey: 'assets.metadata.create_asset_modal',
    description: 'Modal dialog for uploading and creating a new asset',
    descriptionKey:
      'assets.metadata.modal_dialog_for_uploading_and_creating_a_new_asset',
    icon: 'upload',
    category: 'form',
    order: 7,
    propsInterface: 'CreateAssetModalProps',
  },
};

/**
 * Assets module metadata
 */
export const ASSETS_MODULE_META: SmrtModuleMeta = {
  name: '@happyvertical/smrt-assets',
  displayName: 'Assets',
  displayNameKey: 'assets.metadata.assets',
  description:
    'Provider-agnostic asset management with versioning, metadata, folders, and associations',
  descriptionKey:
    'assets.metadata.provider_agnostic_asset_management_with_versioning_metadata_folders_and_associations',
  uiSlots: ASSETS_UI_SLOTS,
  models: ['Asset', 'AssetType', 'AssetStatus', 'AssetMetafield', 'Folder'],
  collections: [
    'AssetCollection',
    'AssetTypeCollection',
    'AssetStatusCollection',
    'AssetMetafieldCollection',
    'AssetAssociationCollection',
    'FolderCollection',
  ],
};
