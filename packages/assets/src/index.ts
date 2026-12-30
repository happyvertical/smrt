/**
 * @have/assets
 *
 * Asset management system with versioning, metadata, folders, associations,
 * and provider-agnostic storage.
 *
 * @packageDocumentation
 */

// Self-register this package's manifest before any @smrt() decorator fires
// downstream. Must come first so the side effect runs ahead of the class
// module loads below. See __smrt-register__.ts for issue #1132 context.
import './__smrt-register__.js';

// Models
export { Asset } from './asset';
export { AssetAssociation } from './asset-association';
// Collections
export { AssetAssociationCollection } from './asset-associations';
export {
  type AssetCapabilityName,
  type AssetCapabilityProvider,
  type AssetCapabilityRuntime,
  AssetCapabilitySkippedError,
  type AssetCapabilitySource,
  AssetCapabilityUnavailableError,
  type AssetEnsureVariantInput,
  type AssetExternalSourceRef,
  type AssetExternalSyncInput,
  type AssetExternalSyncResult,
  type AssetNearbySearchInput,
  type AssetProcessInput,
  type AssetProcessResult,
  type AssetSearchItem,
  type AssetSearchResult,
  type AssetVariantFit,
  type AssetVariantRequest,
  type AssetVariantResult,
  type AssetWorkflowInput,
  type AssetWorkflowInputSelection,
  type AssetWorkflowResult,
} from './asset-capabilities';
export {
  ASSET_EXTRACTION_STATUS,
  ASSET_METADATA_KEYS,
  ASSET_ROLES,
  type AssetExtractionStatus,
  type AssetMetadataKey,
  type AssetRole,
} from './asset-conventions';
export { AssetMetafield } from './asset-metafield';
export { AssetMetafieldCollection } from './asset-metafields';
// Runtime surface
export {
  AssetRuntime,
  type AssetRuntimeDb,
  type AssetRuntimeLike,
  type AssetRuntimeOptions,
  createAssetRuntime,
  type LinkDerivationOptions,
  type StoreDerivedAssetOptions,
} from './asset-runtime';
// Serving contract
export {
  AssetServeError,
  type ResolvedAssetBytes,
  resolveAssetForServing,
  type ServeAssetOptions,
  serveAsset,
} from './asset-serving';
export { AssetStatus } from './asset-status';
export { AssetStatusCollection } from './asset-statuses';
// Utilities
export {
  type AssetStorageOperation,
  type AssetStorageResolution,
  type AssetStorageResolveRequest,
  type AssetStorageResolver,
  AssetStore,
  type AssetStoreOptions,
  type PortableLocalAssetStorageOptions,
  type PrivateAssetByteDriver,
  type PrivateAssetByteStorageOptions,
  type ProviderOptions,
  type StoreOptions,
} from './asset-store';
export { AssetTag, type AssetTagOptions } from './asset-tag';
export { AssetTagCollection } from './asset-tags';
export { AssetType } from './asset-type';
export { AssetTypeCollection } from './asset-types';
export {
  ASSET_TAG_CONTEXT,
  AssetCollection,
  type AssetTagInput,
  assetTagSlug,
} from './assets';
export {
  getFilesystemLazy,
  isFileNotFoundError,
  registerFilesModule,
} from './files-runtime';
export { Folder } from './folder';
export { FolderCollection } from './folders';
export {
  isLocalAssetLocator,
  localAssetKey,
  makeLocalAssetLocator,
} from './local-asset-locator';
export {
  type MediaBundleFileDescriptor,
  type MediaBundleGpsTrackPoint,
  type MediaBundleInspection,
  type MediaBundleInspectionLike,
  type MediaBundleNormalizedMetadata,
  type MediaBundleSupportFileInspection,
  type MediaSupportFileVisibility,
  type PersistMediaBundleAssetInput,
  type PersistMediaBundleAssociationInput,
  type PersistMediaBundleInspectionOptions,
  type PersistMediaBundleInspectionResult,
  type PersistMediaBundleMetadataArtifactInput,
  persistMediaBundleInspection,
  type SmrtMediaBundlePersistenceAdapter,
} from './media-bundle-persistence';
export {
  type AssetOwnerCollection,
  type AssetOwnerRecord,
  addOwnedAssetFromCollection,
  assertAssetLinkable,
  assertValidOwnedAssetRelationship,
  assertValidOwnedAssetSortOrder,
  getOwnedAssetsFromCollection,
  OWNED_ASSET_RELATIONSHIP_PATTERN,
  removeOwnedAssetFromCollection,
  resolveOwnedAssetsById,
} from './owned-asset-helpers';
export {
  type PrivateAssetAccess,
  type PrivateAssetMetadata,
  type PrivateAssetMetadataRequest,
  withPrivateAssetAccess,
  withPrivateAssetAccessOnDatabase,
} from './private-asset-access';
export { parsePrivateAssetLocator } from './private-asset-locator';
// Export types
export type {
  AssetAssociationOptions,
  AssetMetafieldOptions,
  AssetOptions,
  AssetStatusOptions,
  AssetTypeOptions,
  FolderOptions,
} from './types';
