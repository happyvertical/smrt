/**
 * AssetStore - File I/O + Asset record management
 *
 * Writes buffers to disk via @happyvertical/files and creates
 * corresponding Asset records in the database via AssetCollection.
 *
 * Supports provider-agnostic storage (local, S3, etc.) via @happyvertical/files.
 */

import type {
  FilesystemInterface,
  GetFilesystemOptions,
} from '@happyvertical/files';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { Asset } from './asset';
import type { AssetCollection } from './assets';
// The files SDK is loaded through the lazy boundary in files-runtime.ts so it
// never enters provider-neutral consumer bundles (#1977/#1979).
import {
  getFilesystemLazy,
  isBuiltinLocalFilesystem,
  isFileNotFoundError,
} from './files-runtime.js';
import {
  checkLocalAssetPath,
  isLocalAssetLocator,
  keyFromLegacyFileLocator,
  localAssetKey,
  makeLocalAssetLocator,
  requireLocalAssetRoot,
} from './local-asset-locator.js';
import { assertPrivateAssetByteAccess } from './private-asset-access.js';
import {
  isPrivateAssetLocator,
  makePrivateAssetLocator,
} from './private-asset-locator.js';

/**
 * MIME type to file extension mapping
 */
const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/wav': 'wav',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'application/pdf': 'pdf',
  'application/json': 'json',
  'text/plain': 'txt',
};

/**
 * Options for storing an asset
 */
export interface StoreOptions {
  /** MIME type of the data */
  mimeType: string;

  /** Asset type slug (e.g., 'video', 'audio', 'image', 'reference-image') */
  typeSlug?: string;

  /**
   * Source asset ID (for derivatives like thumbnails, variants, AI edits).
   *
   * Renamed from `parentId` in R3-D — see Asset.sourceAssetId.
   */
  sourceAssetId?: string;

  /** Asset status slug */
  statusSlug?: string;

  /** Tenant scope applied before the Asset record is persisted. */
  tenantId?: string | null;

  /** Profile that owns the Asset from its initial persisted record. */
  ownerProfileId?: string | null;

  /** Description */
  description?: string;

  /** Original source system for imported/derived assets */
  sourceType?: string;

  /** External id in the source system */
  externalId?: string;

  /** JSON metadata stored on the asset record */
  metadata?: string | Record<string, unknown> | null;
}

function serializeStoreMetadata(
  metadata: StoreOptions['metadata'],
): string | undefined {
  if (metadata === undefined) return undefined;
  if (metadata === null) return '';
  if (typeof metadata === 'string') return metadata;
  return JSON.stringify(metadata);
}

/**
 * Provider options for configuring the filesystem backend.
 * Accepts any @happyvertical/files options or a simple basePath string for local storage.
 */
export type ProviderOptions =
  | GetFilesystemOptions
  | PortableLocalAssetStorageOptions
  | PrivateAssetByteStorageOptions
  | string;

/** Use the supplied executor for every operation. A missing key returns null. */
export interface PrivateAssetByteDriver {
  /** Inclusive per-file limit for preflight. The driver still enforces it on write. */
  readonly maxAssetBytes?: number;
  read(db: DatabaseInterface, key: string): Promise<Uint8Array | null>;
  /** Insert only. A concurrent write must never replace retained bytes. */
  write(db: DatabaseInterface, key: string, data: Uint8Array): Promise<void>;
  /** Remove the exact key. Missing bytes are already removed. */
  remove(db: DatabaseInterface, key: string): Promise<void>;
}

/** Transaction-affine byte storage for trusted standalone private assets. */
export interface PrivateAssetByteStorageOptions {
  type: 'private-bytes';
  driver: PrivateAssetByteDriver;
}

function missingPrivateAssetBytes(): Error {
  const error = new Error('Private asset bytes not found');
  error.name = 'FileNotFoundError';
  return error;
}

/** Opt into portable locators for managed files under a trusted local root. */
export interface PortableLocalAssetStorageOptions
  extends Extract<GetFilesystemOptions, { type?: 'local' }> {
  type: 'local';
  basePath: string;
  locatorMode: 'relative';
}

type AssetProviderOptions = Exclude<
  ProviderOptions,
  string | PrivateAssetByteStorageOptions
>;

function usesPortableLocators(
  options: AssetProviderOptions,
): options is PortableLocalAssetStorageOptions {
  return 'locatorMode' in options && options.locatorMode === 'relative';
}

/**
 * Asset storage operation currently being resolved.
 */
export type AssetStorageOperation = 'read' | 'write' | 'delete';

/**
 * Context passed to an AssetStore resolver.
 *
 * Downstream apps can use this hook to route a logical Asset to whichever
 * storage backend is appropriate for the current operation.
 */
export interface AssetStorageResolveRequest {
  operation: AssetStorageOperation;
  asset: Asset;
  path: string;
  sourceUri: string;
  mimeType?: string;
  typeSlug?: string;
  defaultProviderOptions: AssetProviderOptions;
  defaultFilesystem: FilesystemInterface;
}

/**
 * Resolved storage target for an AssetStore operation.
 */
export interface AssetStorageResolution {
  filesystem?: FilesystemInterface;
  providerOptions?: ProviderOptions;
  path?: string;
  sourceUri?: string;
}

export type AssetStorageResolver = (
  request: AssetStorageResolveRequest,
) =>
  | AssetStorageResolution
  | null
  | undefined
  | Promise<AssetStorageResolution | null | undefined>;

export interface AssetStoreOptions {
  resolver?: AssetStorageResolver;
}

interface ResolvedAssetStorageTarget {
  filesystem: FilesystemInterface;
  providerOptions: AssetProviderOptions;
  path: string;
  sourceUri: string;
}

function normalizeProviderOptions(
  providerOrBasePath: Exclude<ProviderOptions, PrivateAssetByteStorageOptions>,
): AssetProviderOptions {
  if (typeof providerOrBasePath === 'string') {
    return { type: 'local', basePath: providerOrBasePath };
  }
  if ('locatorMode' in providerOrBasePath) {
    if (
      providerOrBasePath.type !== 'local' ||
      providerOrBasePath.locatorMode !== 'relative'
    ) {
      throw new Error('Unsupported asset storage locator mode');
    }
    return {
      ...providerOrBasePath,
      basePath: requireLocalAssetRoot(providerOrBasePath.basePath),
    };
  }
  return providerOrBasePath;
}

/**
 * AssetStore manages file storage and Asset record creation.
 *
 * Files are stored using @happyvertical/files with the convention:
 * `{typeSlug}/{assetId}.{ext}`
 *
 * @example
 * ```typescript
 * import { AssetStore } from '@happyvertical/smrt-assets';
 *
 * // Local storage (backward-compatible)
 * const store = new AssetStore('dev/data/assets', assetCollection);
 * await store.initialize();
 *
 * // Provider-agnostic storage
 * const s3Store = new AssetStore({ type: 's3', bucket: 'my-bucket' }, assetCollection);
 * await s3Store.initialize();
 *
 * // Store a video buffer
 * const asset = await store.store('my-video', videoBuffer, {
 *   mimeType: 'video/mp4',
 *   typeSlug: 'video',
 * });
 *
 * // Read it back
 * const data = await store.read(asset);
 *
 * // Delete it
 * await store.remove(asset);
 * ```
 */
export class AssetStore {
  private fs: FilesystemInterface | null = null;
  private localRoot?: string;
  private readonly fsOptions: AssetProviderOptions;
  private readonly byteDriver?: PrivateAssetByteDriver;
  private ready = false;
  private readonly fsCache = new Map<string, FilesystemInterface>();
  private readonly resolver?: AssetStorageResolver;

  constructor(
    providerOrBasePath: ProviderOptions,
    private readonly collection: AssetCollection,
    options: AssetStoreOptions = {},
  ) {
    if (
      typeof providerOrBasePath !== 'string' &&
      providerOrBasePath.type === 'private-bytes'
    ) {
      if (options.resolver)
        throw new Error('Private byte storage uses one configured driver');
      this.byteDriver = providerOrBasePath.driver;
      this.fsOptions = {};
    } else {
      this.fsOptions = normalizeProviderOptions(providerOrBasePath);
      this.resolver = options.resolver;
    }
  }

  /** The base path for local storage, or empty string for non-local providers */
  get basePath(): string {
    return this.fsOptions.basePath ?? '';
  }

  /**
   * Initialize the filesystem adapter.
   * Must be called before any file operations.
   */
  async initialize(): Promise<this> {
    if (this.byteDriver) {
      this.ready = true;
      return this;
    }
    this.fs = await getFilesystemLazy(this.fsOptions);
    this.fsCache.set(this.providerCacheKey(this.fsOptions), this.fs);
    this.localRoot = undefined;
    if (isBuiltinLocalFilesystem(this.fs)) {
      const { resolve } = process.getBuiltinModule('node:path');
      this.localRoot = resolve(this.fsOptions.basePath || '.');
    }
    return this;
  }

  /**
   * Get the initialized filesystem (throws if not initialized)
   */
  private getFs(): FilesystemInterface {
    if (!this.fs) {
      throw new Error('AssetStore not initialized. Call initialize() first.');
    }
    return this.fs;
  }

  private providerCacheKey(providerOptions: GetFilesystemOptions): string {
    return JSON.stringify(providerOptions);
  }

  private async getFilesystemForOptions(
    providerOptions: GetFilesystemOptions,
  ): Promise<FilesystemInterface> {
    const key = this.providerCacheKey(providerOptions);
    const cached = this.fsCache.get(key);
    if (cached) return cached;

    const filesystem = await getFilesystemLazy(providerOptions);
    this.fsCache.set(key, filesystem);
    return filesystem;
  }

  /**
   * Build a sourceUri for the given file path based on the provider type.
   */
  private buildSourceUri(filePath: string): string {
    return AssetStore.buildSourceUriForProvider(filePath, this.fsOptions);
  }

  private static buildSourceUriForProvider(
    filePath: string,
    providerOptions: AssetProviderOptions,
  ): string {
    if (usesPortableLocators(providerOptions))
      return makeLocalAssetLocator(filePath);
    const type = providerOptions.type;
    if (type === 's3') {
      const bucket = providerOptions.bucket ?? '';
      return `s3://${bucket}/${filePath}`;
    }
    // Default to file:// for local and other types
    const base = providerOptions.basePath ?? '';
    return base ? `file://${base}/${filePath}` : `file://${filePath}`;
  }

  private static providerRelativePath(
    filePath: string,
    providerOptions: GetFilesystemOptions,
  ): string {
    const base = providerOptions.basePath ?? '';
    return base && filePath.startsWith(base)
      ? filePath.slice(base.length + 1)
      : filePath;
  }

  private static requireAssetId(asset: Asset): string {
    if (!asset.id) {
      throw new Error('Asset must be saved before storing file data.');
    }
    return asset.id;
  }

  private async resolveStorage(
    request: Omit<
      AssetStorageResolveRequest,
      'defaultProviderOptions' | 'defaultFilesystem'
    >,
  ): Promise<ResolvedAssetStorageTarget> {
    const defaultFilesystem = this.getFs();
    const resolution = this.resolver
      ? await this.resolver({
          ...request,
          defaultProviderOptions: this.fsOptions,
          defaultFilesystem,
        })
      : undefined;
    if (
      request.operation === 'write' &&
      resolution?.filesystem &&
      !resolution.providerOptions &&
      !resolution.sourceUri
    ) {
      throw new Error(
        'Asset storage resolver must return providerOptions or sourceUri when overriding filesystem for write operations.',
      );
    }
    if (
      typeof resolution?.providerOptions === 'object' &&
      resolution.providerOptions.type === 'private-bytes'
    )
      throw new Error(
        'Asset storage resolvers cannot select private byte storage',
      );
    const providerOptions = resolution?.providerOptions
      ? normalizeProviderOptions(resolution.providerOptions)
      : this.fsOptions;
    const portableWrite =
      request.operation === 'write' && usesPortableLocators(providerOptions);
    const portableReadOrDelete =
      request.operation !== 'write' &&
      (isLocalAssetLocator(request.sourceUri) ||
        usesPortableLocators(providerOptions));
    if (portableWrite || portableReadOrDelete) {
      // These locators identify a key in this store's root, never in a
      // resolver-selected root or an opaque custom filesystem.
      if (
        providerOptions !== this.fsOptions ||
        !this.localRoot ||
        resolution?.filesystem
      ) {
        throw new Error(
          'Portable local asset locators require the configured filesystem',
        );
      }
      let path: string;
      let sourceUri: string;
      if (portableWrite) {
        path = resolution?.path ?? request.path;
        sourceUri = makeLocalAssetLocator(path);
      } else {
        sourceUri = request.sourceUri;
        path = isLocalAssetLocator(sourceUri)
          ? localAssetKey(sourceUri)
          : keyFromLegacyFileLocator(this.localRoot, sourceUri);
      }
      if (
        (resolution?.path !== undefined && path !== resolution.path) ||
        (resolution?.sourceUri !== undefined &&
          sourceUri !== resolution.sourceUri)
      ) {
        throw new Error(
          'Portable local asset locator does not match the storage path',
        );
      }
      await checkLocalAssetPath(this.localRoot, path);
      return {
        filesystem: defaultFilesystem,
        providerOptions,
        path,
        sourceUri,
      };
    }

    const path = AssetStore.providerRelativePath(
      resolution?.path ?? request.path,
      providerOptions,
    );
    const sourceUri =
      resolution?.sourceUri ??
      (resolution?.path || resolution?.providerOptions
        ? AssetStore.buildSourceUriForProvider(path, providerOptions)
        : request.sourceUri);
    if (isPrivateAssetLocator(sourceUri))
      throw new Error('Private asset storage requires its configured driver');
    if (isLocalAssetLocator(sourceUri)) {
      throw new Error(
        'Portable local asset locators require the configured filesystem',
      );
    }
    const filesystem =
      resolution?.filesystem ??
      (providerOptions === this.fsOptions
        ? defaultFilesystem
        : await this.getFilesystemForOptions(providerOptions));

    return {
      filesystem,
      providerOptions,
      path,
      sourceUri,
    };
  }

  private privateByteKey(
    asset: Asset,
    opts?: { mimeType: string; typeSlug?: string },
  ): string {
    if (!this.ready)
      throw new Error('AssetStore not initialized. Call initialize() first.');
    const { tenantId, ownerProfileId } = assertPrivateAssetByteAccess(asset);
    const typeSlug = asset.typeSlug || 'file';
    if (
      opts &&
      (opts.mimeType !== asset.mimeType ||
        (opts.typeSlug !== undefined && opts.typeSlug !== typeSlug))
    )
      throw new Error('Private asset storage options must match its record');
    const key = makePrivateAssetLocator(
      tenantId,
      ownerProfileId,
      typeSlug,
      AssetStore.requireAssetId(asset),
      MIME_TO_EXT[asset.mimeType] ?? 'bin',
    );
    if ((!opts || asset.sourceUri) && asset.sourceUri !== key)
      throw new Error(
        'Private asset storage locator does not match its record',
      );
    return key;
  }

  private async verifyPrivateByteRecord(
    asset: Asset,
    key: string,
  ): Promise<void> {
    const row = await asset.db.get(asset.tableName, {
      id: asset.id,
      tenant_id: asset.tenantId,
      owner_profile_id: asset.ownerProfileId,
      access_mode: 'private',
      source_uri: key,
    });
    if (!row)
      throw new Error('Private asset storage requires a persisted plan');
  }

  /**
   * Resolve an existing asset's future storage URI before writing bytes.
   * Persist this URI with the caller's storage intent. Resolvers used for
   * recoverable writes must return the same target for the same asset.
   */
  async planFile(
    asset: Asset,
    opts: { mimeType: string; typeSlug?: string },
  ): Promise<string> {
    if (this.byteDriver) return this.privateByteKey(asset, opts);
    const ext = MIME_TO_EXT[opts.mimeType] ?? 'bin';
    const typeSlug = opts.typeSlug ?? 'file';
    const path = `${typeSlug}/${AssetStore.requireAssetId(asset)}.${ext}`;
    const target = await this.resolveStorage({
      operation: 'write',
      asset,
      path,
      sourceUri: this.buildSourceUri(path),
      mimeType: opts.mimeType,
      typeSlug,
    });
    return target.sourceUri;
  }

  /**
   * Preserve bytes at a previously committed plan. Existing bytes must match;
   * missing files are written, while all other read failures fail closed.
   * The caller owns serialization/fencing and must persist sourceUri first.
   */
  async preserveFile(
    asset: Asset,
    data: Uint8Array,
    opts: { mimeType: string; typeSlug?: string },
  ): Promise<string> {
    const planned = await this.planFile(asset, opts);
    if (!asset.sourceUri || asset.sourceUri !== planned) {
      throw new Error('Asset storage plan changed');
    }
    let existing: Uint8Array | null = null;
    if (this.byteDriver) {
      existing = await this.readPrivateBytes(asset, this.byteDriver);
    } else {
      try {
        existing = await this.readBytes(asset);
      } catch (error) {
        if (!isFileNotFoundError(error)) throw error;
      }
    }
    if (existing) {
      if (existing.length !== data.length)
        throw new Error('Asset storage integrity conflict');
      for (let index = 0; index < data.length; index++) {
        if (existing[index] !== data[index])
          throw new Error('Asset storage integrity conflict');
      }
      return planned;
    }
    if (this.byteDriver) {
      if (
        this.privateByteKey(asset, opts) !== planned ||
        asset.sourceUri !== planned
      )
        throw new Error('Asset storage plan changed');
      await this.byteDriver.write(asset.db, planned, data);
      return planned;
    }
    const written = await this.writeAssetData(asset, data, opts, planned);
    if (written !== planned) throw new Error('Asset storage plan changed');
    return written;
  }

  private async writeAssetData(
    asset: Asset,
    data: Uint8Array,
    opts: { mimeType: string; typeSlug?: string },
    expectedSourceUri?: string,
  ): Promise<string> {
    const ext = MIME_TO_EXT[opts.mimeType] ?? 'bin';
    const typeSlug = opts.typeSlug ?? 'file';
    const assetId = AssetStore.requireAssetId(asset);
    const filePath = `${typeSlug}/${assetId}.${ext}`;
    const sourceUri = this.buildSourceUri(filePath);
    const target = await this.resolveStorage({
      operation: 'write',
      asset,
      path: filePath,
      sourceUri,
      mimeType: opts.mimeType,
      typeSlug,
    });

    if (expectedSourceUri && target.sourceUri !== expectedSourceUri) {
      throw new Error('Asset storage plan changed');
    }
    const buffer = Buffer.isBuffer(data)
      ? data
      : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    await target.filesystem.write(target.path, buffer, { createParents: true });
    return target.sourceUri;
  }

  /**
   * Write file data for an existing Asset record (no DB record created).
   *
   * Use this when you've already created the record (e.g., via a
   * collection.create()) and only need to persist the file data.
   *
   * @param asset - The existing asset to write data for
   * @param data - File bytes
   * @param opts - Storage options (mimeType required)
   * @returns The sourceUri for the written file
   */
  async storeFile(
    asset: Asset,
    data: Uint8Array,
    opts: { mimeType: string; typeSlug?: string },
  ): Promise<string> {
    if (this.byteDriver)
      throw new Error(
        'Use preserveFile to write bytes against a private asset plan',
      );
    return this.writeAssetData(asset, data, opts);
  }

  /**
   * Write bytes to storage and create an Asset record.
   *
   * @param name - Human-readable name for the asset
   * @param data - File bytes
   * @param opts - Storage options (mimeType required)
   * @returns Created Asset instance
   */
  async store(
    name: string,
    data: Uint8Array,
    opts: StoreOptions,
  ): Promise<Asset> {
    if (this.byteDriver)
      throw new Error(
        'Create and plan a scoped private asset before preserving bytes',
      );
    const typeSlug = opts.typeSlug ?? 'file';

    // Create the Asset record first to get an ID
    const asset = (await this.collection.create({
      name,
      mimeType: opts.mimeType,
      typeSlug,
      statusSlug: opts.statusSlug ?? 'active',
      tenantId: opts.tenantId ?? null,
      ownerProfileId: opts.ownerProfileId ?? null,
      sourceAssetId: opts.sourceAssetId ?? null,
      description: opts.description ?? '',
      sourceType: opts.sourceType ?? '',
      externalId: opts.externalId ?? '',
      metadata: serializeStoreMetadata(opts.metadata) ?? '',
      sourceUri: '', // Will be updated after file write
    })) as Asset;

    try {
      // Write file to storage
      asset.sourceUri = await this.writeAssetData(asset, data, {
        mimeType: opts.mimeType,
        typeSlug,
      });
    } catch (err) {
      // Clean up orphaned Asset record on file write failure
      await asset.delete();
      throw err;
    }

    // Update the Asset with the file URI
    await asset.save();

    return asset;
  }

  /**
   * Store a new version of an existing asset.
   *
   * @param asset - The existing asset to version
   * @param data - File data for the new version
   * @param opts - Optional overrides for store options
   * @returns The newly created version Asset
   */
  async storeVersion(
    asset: Asset,
    data: Uint8Array,
    opts: Partial<StoreOptions> = {},
  ): Promise<Asset> {
    if (this.byteDriver)
      throw new Error(
        'Create and plan a scoped private version before preserving bytes',
      );
    const primaryVersionId =
      asset.primaryVersionId ?? AssetStore.requireAssetId(asset);
    const { metadata, ...versionOptions } = opts;
    const versionUpdates: Partial<Asset> = { ...versionOptions };
    const serializedMetadata = serializeStoreMetadata(metadata);
    if (serializedMetadata !== undefined) {
      versionUpdates.metadata = serializedMetadata;
    } else {
      delete versionUpdates.metadata;
    }
    const newVersion = await this.collection.createNewVersion(
      primaryVersionId,
      '', // sourceUri will be set by store
      versionUpdates,
    );

    const mimeType = opts.mimeType ?? asset.mimeType;
    const typeSlug = opts.typeSlug ?? asset.typeSlug ?? 'file';

    try {
      newVersion.sourceUri = await this.writeAssetData(newVersion, data, {
        mimeType,
        typeSlug,
      });
    } catch (err) {
      await newVersion.delete();
      throw err;
    }

    if (opts.mimeType) newVersion.mimeType = opts.mimeType;
    await newVersion.save();

    return newVersion;
  }

  /**
   * Read file data for a specific version of an asset.
   *
   * @param asset - The asset (any version in the chain)
   * @param version - The version number to read
   * @returns File data as a Buffer
   */
  async readVersion(asset: Asset, version: number): Promise<Buffer> {
    const primaryVersionId =
      asset.primaryVersionId ?? AssetStore.requireAssetId(asset);
    const versions = await this.collection.listVersions(primaryVersionId);
    const targetVersion = versions.find((v) => v.version === version);

    if (!targetVersion) {
      throw new Error(
        `Version ${version} not found for asset ${primaryVersionId}`,
      );
    }

    return this.read(targetVersion);
  }

  /**
   * Read file data from an Asset's sourceUri.
   *
   * @param asset - Asset to read data for
   * @returns File data as a Buffer
   */
  async read(asset: Asset): Promise<Buffer> {
    const data = await this.readBytes(asset);
    if (typeof Buffer === 'undefined')
      throw new Error('Use readBytes to read assets outside Node');
    return Buffer.isBuffer(data) ? data : Buffer.from(data);
  }

  private async readPrivateBytes(
    asset: Asset,
    driver: PrivateAssetByteDriver,
  ): Promise<Uint8Array | null> {
    const key = this.privateByteKey(asset);
    await this.verifyPrivateByteRecord(asset, key);
    const data = await driver.read(asset.db, key);
    assertPrivateAssetByteAccess(asset);
    if (data !== null && !(data instanceof Uint8Array))
      throw new Error('Invalid private asset storage bytes');
    return data;
  }

  /** Read file data as portable bytes. */
  async readBytes(asset: Asset): Promise<Uint8Array> {
    if (this.byteDriver) {
      const data = await this.readPrivateBytes(asset, this.byteDriver);
      if (data === null) throw missingPrivateAssetBytes();
      return data;
    }
    const path = this.requestPath(asset.sourceUri);
    const target = await this.resolveStorage({
      operation: 'read',
      asset,
      path,
      sourceUri: asset.sourceUri,
    });
    return (await target.filesystem.read(target.path, {
      raw: true,
    })) as Uint8Array;
  }

  /**
   * Read file by asset ID.
   *
   * @param id - Asset ID to look up
   * @returns Object with data Buffer and Asset, or null if not found
   */
  async readById(id: string): Promise<{ data: Buffer; asset: Asset } | null> {
    const asset = (await this.collection.get({ id })) as Asset | null;
    if (!asset) return null;

    try {
      const data = await this.read(asset);
      return { data, asset };
    } catch {
      return null;
    }
  }

  /**
   * Delete retained file bytes without requiring an existing Asset record.
   *
   * @param asset - Asset to remove
   */
  async removeFile(asset: Asset): Promise<void> {
    if (this.byteDriver) {
      if (asset.sourceUri)
        await this.byteDriver.remove(asset.db, this.privateByteKey(asset));
      return;
    }
    // Delete the file if it exists
    if (asset.sourceUri) {
      const path = this.requestPath(asset.sourceUri);
      const target = await this.resolveStorage({
        operation: 'delete',
        asset,
        path,
        sourceUri: asset.sourceUri,
      });
      try {
        await target.filesystem.delete(target.path);
      } catch (err) {
        if (!isFileNotFoundError(err)) {
          throw err;
        }
        // An already-missing file is successful idempotent cleanup.
      }
    }
  }

  /** Delete bytes and the owner record. Storage-only recovery uses removeFile. */
  async remove(asset: Asset): Promise<void> {
    await this.removeFile(asset);
    await asset.delete();
  }

  private requestPath(sourceUri: string): string {
    // A portable key is already relative, even when its first component
    // happens to match a configured path. Never strip a root from it.
    if (isLocalAssetLocator(sourceUri)) return localAssetKey(sourceUri);
    if (isPrivateAssetLocator(sourceUri))
      throw new Error('Private asset storage requires its configured driver');
    return AssetStore.providerRelativePath(
      AssetStore.pathFromUri(sourceUri),
      this.fsOptions,
    );
  }

  /**
   * Extract filesystem path from a sourceUri.
   * Handles portable local locators, file://, s3://, and plain paths.
   *
   * @param sourceUri - Asset sourceUri (e.g., 'file:///path/to/file.mp4', 's3://bucket/key')
   * @returns Filesystem path
   */
  static pathFromUri(sourceUri: string): string {
    if (isLocalAssetLocator(sourceUri)) return localAssetKey(sourceUri);
    if (sourceUri.startsWith('file://')) {
      return sourceUri.slice(7);
    }
    if (sourceUri.startsWith('s3://')) {
      // Return everything after s3://bucket/
      const withoutScheme = sourceUri.slice(5);
      const slashIdx = withoutScheme.indexOf('/');
      return slashIdx >= 0 ? withoutScheme.slice(slashIdx + 1) : withoutScheme;
    }
    return sourceUri;
  }
}
