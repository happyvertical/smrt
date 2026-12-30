/**
 * Unified web-safe device features interface (#6569, slice U5).
 *
 * Web apps import this single interface; Capacitor Android shells supply the
 * native `SmrtDevice` implementation, and browsers get a fallback backed by
 * Web APIs + IndexedDB blob storage.
 *
 * Invariants:
 * - Photos and videos are stored as durable files (never `data:` URLs in JS
 *   memory and never raw video bytes across the Capacitor bridge).
 * - Location explicitly surfaces `granted`, `approximate` (coarse-only), and
 *   `denied` permission states.
 * - Folder / attached card-reader / USB imports copy selected files into app
 *   storage by streaming and return file references + metadata only.
 */

export type DeviceFileSource =
  | 'camera-photo'
  | 'camera-video'
  | 'file-picker'
  | 'folder-import';

/** Durable file reference returned by capture, picker, and folder-import APIs. */
export interface DeviceFileRef {
  /** Stable identifier / relative filename inside the app's durable media store. */
  readonly id: string;
  /** Platform URI (`file://`, `content://`, or browser `smrt-device://` key). */
  readonly uri: string;
  /** Sanitized display basename (no path separators). */
  readonly name: string;
  /** MIME type, e.g. `image/jpeg` or `video/mp4`. */
  readonly mimeType: string;
  /** Size in bytes. */
  readonly size: number;
  /** Optional lower-case hex SHA-256 digest computed from the file stream. */
  readonly sha256?: string;
  /** ISO-8601 timestamp when captured or imported. */
  readonly createdAt: string;
  /** Origin of this durable file. */
  readonly source: DeviceFileSource;
  /** Optional sanitized relative path when imported from a folder or volume. */
  readonly relativePath?: string;
}

export interface CapturePhotoOptions {
  /** Compute SHA-256 natively while finalizing the file (default: `true`). */
  computeSha256?: boolean;
  /** Optional preferred facing direction on browser fallback. */
  facingMode?: 'user' | 'environment';
}

export interface CaptureVideoOptions {
  /** Optional recording duration cap in seconds. */
  maxDurationSeconds?: number;
  /** Compute SHA-256 natively by streaming the recorded file (default: `true`). */
  computeSha256?: boolean;
}

export interface LocationOptions {
  /** Request precise location when available (default: `true`). */
  highAccuracy?: boolean;
  /** Timeout in milliseconds (default: `15000`). */
  timeoutMs?: number;
}

export type LocationPermissionState = 'granted' | 'approximate' | 'denied';

export type DeviceLocationResult =
  | {
      readonly status: 'denied';
      readonly permission: 'denied';
    }
  | {
      readonly status: 'ok';
      readonly permission: 'granted' | 'approximate';
      readonly latitude: number;
      readonly longitude: number;
      readonly accuracyMeters: number | null;
      readonly timestamp: string;
    };

export interface PickFilesOptions {
  /** Accepted MIME types/prefixes (e.g. `['image/*', 'video/*']`). */
  accept?: readonly string[];
  /** Allow selecting multiple files (default: `true`). */
  multiple?: boolean;
  /** Compute SHA-256 on imported files (default: `true`). */
  computeSha256?: boolean;
}

export interface PickFolderOptions {
  /** Optional MIME type prefixes to import (e.g. `['image/*', 'video/*']`). */
  accept?: readonly string[];
  /** Recurse into subfolders inside the chosen tree (default: `true`). */
  recursive?: boolean;
  /** Compute SHA-256 by streaming each imported file (default: `true`). */
  computeSha256?: boolean;
}

export interface DeviceFolderImportResult {
  readonly folderName: string;
  readonly files: DeviceFileRef[];
  readonly skippedCount: number;
}

export interface ShareOptions {
  title?: string;
  text?: string;
  url?: string;
  file?: DeviceFileRef;
}

/** Structural contract implemented by the native Capacitor `SmrtDevice` plugin. */
export interface SmrtDevicePlugin {
  capturePhoto(options?: CapturePhotoOptions): Promise<DeviceFileRef>;
  captureVideo(options?: CaptureVideoOptions): Promise<DeviceFileRef>;
  getLocation(options?: LocationOptions): Promise<DeviceLocationResult>;
  pickFiles(options?: PickFilesOptions): Promise<{ files: DeviceFileRef[] }>;
  pickFolder(options?: PickFolderOptions): Promise<DeviceFolderImportResult>;
  deleteFile(options: { id: string }): Promise<void>;
  share(options: {
    title?: string;
    text?: string;
    url?: string;
    fileId?: string;
  }): Promise<{ shared: boolean }>;
}

/** Unified device bridge imported by web apps and offline upload queues. */
export interface DeviceBridge {
  readonly backend: 'native' | 'browser';
  capturePhoto(options?: CapturePhotoOptions): Promise<DeviceFileRef>;
  captureVideo(options?: CaptureVideoOptions): Promise<DeviceFileRef>;
  getLocation(options?: LocationOptions): Promise<DeviceLocationResult>;
  pickFiles(options?: PickFilesOptions): Promise<DeviceFileRef[]>;
  pickFolder(options?: PickFolderOptions): Promise<DeviceFolderImportResult>;
  /** Read a previously captured/imported durable file back for upload replay. */
  readFile(ref: DeviceFileRef): Promise<Blob>;
  /** Remove a durable file from app storage after upload or discard. */
  deleteFile(ref: DeviceFileRef): Promise<void>;
  share(options: ShareOptions): Promise<{ shared: boolean }>;
}

/** Pluggable durable blob backing used by the browser fallback. */
export interface DeviceFileStore {
  put(id: string, blob: Blob): Promise<void>;
  get(id: string): Promise<Blob | null>;
  delete(id: string): Promise<void>;
}

const VALID_SOURCES: readonly DeviceFileSource[] = [
  'camera-photo',
  'camera-video',
  'file-picker',
  'folder-import',
];
const SHA256_HEX = /^[0-9a-f]{64}$/iu;
const COARSE_ACCURACY_THRESHOLD_METERS = 150;

/** Reject `data:` URLs so media bytes are never kept in JS memory or bridged inline. */
export function assertNotDataUri(uri: string): void {
  if (uri.trim().toLowerCase().startsWith('data:')) {
    throw new TypeError(
      'Device file references must point to a durable file URI, not a data URL.',
    );
  }
}

/** Strip path separators and control characters from a display file name. */
export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[/\\]/u).pop() ?? '';
  const cleaned = [...base]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f;
    })
    .join('')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new TypeError(`Invalid file name: ${JSON.stringify(raw)}`);
  }
  return cleaned.slice(0, 200);
}

function trimSlashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) === 47) start += 1;
  while (end > start && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(start, end);
}

/** Validate a relative path from a folder/card-reader import (no traversal). */
export function sanitizeRelativePath(raw: string): string {
  if (typeof raw !== 'string' || raw.includes('\0') || raw.includes('\\')) {
    throw new TypeError(`Invalid relative path: ${JSON.stringify(raw)}`);
  }
  const trimmed = trimSlashes(raw.trim());
  if (!trimmed) {
    throw new TypeError(`Invalid relative path: ${JSON.stringify(raw)}`);
  }
  const parts = trimmed.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      throw new TypeError(
        `Invalid relative path segment in ${JSON.stringify(raw)}`,
      );
    }
  }
  return parts.join('/');
}

/** Validate a {@link DeviceFileRef} returned across the native bridge. */
export function assertValidDeviceFileRef(value: unknown): DeviceFileRef {
  if (!value || typeof value !== 'object') {
    throw new TypeError('Invalid device file reference.');
  }
  const raw = value as Record<string, unknown>;
  if (
    typeof raw.id !== 'string' ||
    !raw.id.trim() ||
    raw.id.includes('/') ||
    raw.id.includes('\\') ||
    raw.id.includes('..')
  ) {
    throw new TypeError('Device file reference has an invalid id.');
  }
  if (typeof raw.uri !== 'string' || !raw.uri.trim()) {
    throw new TypeError('Device file reference is missing a uri.');
  }
  assertNotDataUri(raw.uri);
  if (typeof raw.name !== 'string') {
    throw new TypeError('Device file reference is missing a name.');
  }
  const name = sanitizeFileName(raw.name);
  if (typeof raw.mimeType !== 'string' || !raw.mimeType.trim()) {
    throw new TypeError('Device file reference is missing a mimeType.');
  }
  if (
    typeof raw.size !== 'number' ||
    !Number.isFinite(raw.size) ||
    raw.size < 0
  ) {
    throw new TypeError('Device file reference has an invalid size.');
  }
  if (
    typeof raw.createdAt !== 'string' ||
    Number.isNaN(Date.parse(raw.createdAt))
  ) {
    throw new TypeError(
      'Device file reference has an invalid createdAt timestamp.',
    );
  }
  if (!VALID_SOURCES.includes(raw.source as DeviceFileSource)) {
    throw new TypeError('Device file reference has an unknown source.');
  }
  const sha256 =
    typeof raw.sha256 === 'string' && raw.sha256.trim().length > 0
      ? raw.sha256.trim().toLowerCase()
      : undefined;
  if (sha256 !== undefined && !SHA256_HEX.test(sha256)) {
    throw new TypeError('Device file reference has an invalid sha256 digest.');
  }
  const relativePath =
    typeof raw.relativePath === 'string' && raw.relativePath.trim().length > 0
      ? sanitizeRelativePath(raw.relativePath)
      : undefined;
  return {
    id: raw.id,
    uri: raw.uri,
    name,
    mimeType: raw.mimeType,
    size: raw.size,
    createdAt: raw.createdAt,
    source: raw.source as DeviceFileSource,
    ...(sha256 ? { sha256 } : {}),
    ...(relativePath ? { relativePath } : {}),
  };
}

/** Infer `granted` vs `approximate` from a browser accuracy reading when permission APIs cannot tell. */
export function classifyLocationAccuracy(
  accuracyMeters: number | null | undefined,
): 'granted' | 'approximate' {
  if (
    typeof accuracyMeters === 'number' &&
    accuracyMeters > COARSE_ACCURACY_THRESHOLD_METERS
  ) {
    return 'approximate';
  }
  return 'granted';
}

function matchesAccept(
  mimeType: string,
  accept: readonly string[] | undefined,
): boolean {
  if (!accept || accept.length === 0) return true;
  const lower = mimeType.toLowerCase();
  return accept.some((pattern) => {
    const p = pattern.trim().toLowerCase();
    if (!p || p === '*/*') return true;
    if (p.endsWith('/*')) return lower.startsWith(p.slice(0, -1));
    return lower === p;
  });
}

async function hashBlobSha256(blob: Blob): Promise<string | undefined> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return undefined;
  const digest = await subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function newFileId(): string {
  return globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `file-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** In-memory durable-file store for tests and environments without IndexedDB. */
export function createMemoryFileStore(): DeviceFileStore {
  const map = new Map<string, Blob>();
  return {
    async put(id, blob) {
      map.set(id, blob);
    },
    async get(id) {
      return map.get(id) ?? null;
    },
    async delete(id) {
      map.delete(id);
    },
  };
}

/** IndexedDB-backed file store for the browser fallback (survives reloads). */
export function createBrowserFileStore(
  dbName = 'smrt_device_files',
): DeviceFileStore {
  const fallback = createMemoryFileStore();
  const STORE = 'files';

  const openDb = (): Promise<IDBDatabase | null> => {
    const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    if (!idb) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const req = idb.open(dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) {
            db.createObjectStore(STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  };

  return {
    async put(id, blob) {
      const db = await openDb();
      if (!db) {
        await fallback.put(id, blob);
        return;
      }
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(blob, id);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('Failed to persist device file.'));
        };
      });
    },
    async get(id) {
      const db = await openDb();
      if (!db) return fallback.get(id);
      return new Promise<Blob | null>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get(id);
        req.onsuccess = () => {
          db.close();
          resolve(req.result instanceof Blob ? req.result : null);
        };
        req.onerror = () => {
          db.close();
          reject(req.error ?? new Error('Failed to read device file.'));
        };
      });
    },
    async delete(id) {
      await fallback.delete(id);
      const db = await openDb();
      if (!db) return;
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(id);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      });
    },
  };
}

/** Options for {@link createCapacitorDeviceBridge}. */
export interface CapacitorDeviceBridgeOptions {
  /** Convert a native `file://` URI to a WebView-fetchable URL (defaults to `Capacitor.convertFileSrc`). */
  convertFileSrc?: (uri: string) => string;
  /** Fetch implementation for reading durable files back (defaults to `globalThis.fetch`). */
  fetchFn?: typeof fetch;
}

/** Wrap the native Capacitor `SmrtDevice` plugin behind {@link DeviceBridge}. */
export function createCapacitorDeviceBridge(
  plugin: SmrtDevicePlugin,
  options: CapacitorDeviceBridgeOptions = {},
): DeviceBridge {
  const convertFileSrc =
    options.convertFileSrc ??
    ((uri: string) => {
      const cap = (
        globalThis as {
          Capacitor?: { convertFileSrc?: (path: string) => string };
        }
      ).Capacitor;
      return typeof cap?.convertFileSrc === 'function'
        ? cap.convertFileSrc(uri)
        : uri;
    });
  const fetchFn =
    options.fetchFn ??
    ((input: RequestInfo | URL, init?: RequestInit) =>
      globalThis.fetch(input, init));

  return {
    backend: 'native',
    async capturePhoto(opts) {
      return assertValidDeviceFileRef(await plugin.capturePhoto(opts));
    },
    async captureVideo(opts) {
      return assertValidDeviceFileRef(await plugin.captureVideo(opts));
    },
    async getLocation(opts) {
      const result = await plugin.getLocation(opts);
      if (result.status === 'denied') {
        return { status: 'denied', permission: 'denied' };
      }
      return {
        status: 'ok',
        permission:
          result.permission === 'approximate' ? 'approximate' : 'granted',
        latitude: result.latitude,
        longitude: result.longitude,
        accuracyMeters: result.accuracyMeters ?? null,
        timestamp: result.timestamp,
      };
    },
    async pickFiles(opts) {
      const result = await plugin.pickFiles(opts);
      return (result.files ?? []).map((entry) =>
        assertValidDeviceFileRef(entry),
      );
    },
    async pickFolder(opts) {
      const result = await plugin.pickFolder(opts);
      return {
        folderName: sanitizeFileName(result.folderName || 'folder'),
        files: (result.files ?? []).map((entry) =>
          assertValidDeviceFileRef(entry),
        ),
        skippedCount: Math.max(0, Math.floor(result.skippedCount ?? 0)),
      };
    },
    async readFile(ref) {
      const valid = assertValidDeviceFileRef(ref);
      const response = await fetchFn(convertFileSrc(valid.uri));
      if (!response.ok) {
        throw new Error(
          `Unable to read device file ${valid.name} (HTTP ${response.status}).`,
        );
      }
      return response.blob();
    },
    async deleteFile(ref) {
      const valid = assertValidDeviceFileRef(ref);
      await plugin.deleteFile({ id: valid.id });
    },
    async share(opts) {
      const fileId = opts.file
        ? assertValidDeviceFileRef(opts.file).id
        : undefined;
      return plugin.share({
        title: opts.title,
        text: opts.text,
        url: opts.url,
        ...(fileId ? { fileId } : {}),
      });
    },
  };
}

/** Options for {@link createBrowserDeviceBridge}. */
export interface BrowserDeviceBridgeOptions {
  /** Backing blob store (defaults to IndexedDB {@link createBrowserFileStore}). */
  fileStore?: DeviceFileStore;
  /** Optional custom picker invoked by capture/pick helpers (useful for tests or custom UI). */
  pickInput?: (request: {
    accept: string;
    capture?: string;
    multiple: boolean;
    directory?: boolean;
  }) => Promise<File[]>;
  /** Optional geolocation implementation (defaults to `navigator.geolocation`). */
  geolocation?: Pick<Geolocation, 'getCurrentPosition'>;
  /** Optional share implementation (defaults to `navigator.share`). */
  shareFn?: (data: ShareData) => Promise<void>;
}

async function defaultBrowserFilePicker(request: {
  accept: string;
  capture?: string;
  multiple: boolean;
  directory?: boolean;
}): Promise<File[]> {
  if (typeof document === 'undefined') {
    throw new Error('Browser file picker is unavailable in this environment.');
  }
  return new Promise<File[]>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = request.accept;
    input.multiple = request.multiple;
    if (request.capture) input.setAttribute('capture', request.capture);
    if (request.directory) input.setAttribute('webkitdirectory', '');
    input.addEventListener('change', () => {
      resolve(Array.from(input.files ?? []));
    });
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

/**
 * Browser fallback implementing {@link DeviceBridge} with `<input type="file">`,
 * `navigator.geolocation`, `navigator.share`, and durable IndexedDB blobs.
 */
export function createBrowserDeviceBridge(
  options: BrowserDeviceBridgeOptions = {},
): DeviceBridge {
  const fileStore = options.fileStore ?? createBrowserFileStore();
  const pickInput = options.pickInput ?? defaultBrowserFilePicker;

  async function persistFile(
    file: File,
    source: DeviceFileSource,
    computeSha256: boolean,
    relativePath?: string,
  ): Promise<DeviceFileRef> {
    const id = newFileId();
    const name = sanitizeFileName(file.name || `${source}.bin`);
    const mimeType = file.type || 'application/octet-stream';
    await fileStore.put(id, file);
    const sha256 = computeSha256 ? await hashBlobSha256(file) : undefined;
    return {
      id,
      uri: `smrt-device://browser/${id}`,
      name,
      mimeType,
      size: file.size,
      createdAt: new Date().toISOString(),
      source,
      ...(sha256 ? { sha256 } : {}),
      ...(relativePath
        ? { relativePath: sanitizeRelativePath(relativePath) }
        : {}),
    };
  }

  return {
    backend: 'browser',
    async capturePhoto(opts = {}) {
      const files = await pickInput({
        accept: 'image/*',
        capture: opts.facingMode ?? 'environment',
        multiple: false,
      });
      if (files.length === 0) throw new Error('Photo capture cancelled.');
      return persistFile(files[0], 'camera-photo', opts.computeSha256 ?? true);
    },
    async captureVideo(opts = {}) {
      const files = await pickInput({
        accept: 'video/*',
        capture: 'environment',
        multiple: false,
      });
      if (files.length === 0) throw new Error('Video capture cancelled.');
      return persistFile(files[0], 'camera-video', opts.computeSha256 ?? true);
    },
    async getLocation(opts = {}) {
      const geo =
        options.geolocation ??
        (typeof navigator !== 'undefined' ? navigator.geolocation : undefined);
      if (!geo) return { status: 'denied', permission: 'denied' };
      return new Promise<DeviceLocationResult>((resolve) => {
        geo.getCurrentPosition(
          (pos) => {
            const accuracy = Number.isFinite(pos.coords.accuracy)
              ? pos.coords.accuracy
              : null;
            resolve({
              status: 'ok',
              permission: classifyLocationAccuracy(accuracy),
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracyMeters: accuracy,
              timestamp: new Date(pos.timestamp || Date.now()).toISOString(),
            });
          },
          () => {
            resolve({ status: 'denied', permission: 'denied' });
          },
          {
            enableHighAccuracy: opts.highAccuracy ?? true,
            timeout: opts.timeoutMs ?? 15_000,
          },
        );
      });
    },
    async pickFiles(opts = {}) {
      const accept = opts.accept?.length ? opts.accept.join(',') : '*/*';
      const files = await pickInput({
        accept,
        multiple: opts.multiple ?? true,
      });
      const refs: DeviceFileRef[] = [];
      for (const file of files) {
        if (
          !matchesAccept(file.type || 'application/octet-stream', opts.accept)
        ) {
          continue;
        }
        refs.push(
          await persistFile(file, 'file-picker', opts.computeSha256 ?? true),
        );
      }
      return refs;
    },
    async pickFolder(opts = {}) {
      const files = await pickInput({
        accept: '*/*',
        multiple: true,
        directory: true,
      });
      const refs: DeviceFileRef[] = [];
      let skippedCount = 0;
      let folderName = 'folder';
      for (const file of files) {
        const rel = (file as File & { webkitRelativePath?: string })
          .webkitRelativePath;
        if (rel) {
          const firstSeg = rel.split('/')[0];
          if (firstSeg) folderName = sanitizeFileName(firstSeg);
          if (opts.recursive === false && rel.split('/').length > 2) {
            skippedCount += 1;
            continue;
          }
        }
        if (
          !matchesAccept(file.type || 'application/octet-stream', opts.accept)
        ) {
          skippedCount += 1;
          continue;
        }
        let safeRel: string | undefined;
        if (rel) {
          try {
            safeRel = sanitizeRelativePath(rel);
          } catch {
            skippedCount += 1;
            continue;
          }
        }
        refs.push(
          await persistFile(
            file,
            'folder-import',
            opts.computeSha256 ?? true,
            safeRel,
          ),
        );
      }
      return { folderName, files: refs, skippedCount };
    },
    async readFile(ref) {
      const valid = assertValidDeviceFileRef(ref);
      const blob = await fileStore.get(valid.id);
      if (!blob) throw new Error(`Stored file not found: ${valid.name}`);
      return blob;
    },
    async deleteFile(ref) {
      const valid = assertValidDeviceFileRef(ref);
      await fileStore.delete(valid.id);
    },
    async share(opts) {
      const shareFn =
        options.shareFn ??
        (typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function'
          ? (data: ShareData) => navigator.share(data)
          : undefined);
      if (!shareFn) return { shared: false };
      const data: ShareData = {
        ...(opts.title ? { title: opts.title } : {}),
        ...(opts.text ? { text: opts.text } : {}),
        ...(opts.url ? { url: opts.url } : {}),
      };
      if (opts.file) {
        const blob = await fileStore.get(
          assertValidDeviceFileRef(opts.file).id,
        );
        if (blob && typeof File === 'function') {
          data.files = [
            new File([blob], opts.file.name, { type: opts.file.mimeType }),
          ];
        }
      }
      await shareFn(data);
      return { shared: true };
    },
  };
}

function detectNativeDevicePlugin(): SmrtDevicePlugin | undefined {
  const cap = (
    globalThis as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: Record<string, unknown>;
      };
    }
  ).Capacitor;
  if (!cap) return undefined;
  if (typeof cap.isNativePlatform === 'function' && !cap.isNativePlatform()) {
    return undefined;
  }
  const candidate = cap.Plugins?.SmrtDevice as
    | Partial<SmrtDevicePlugin>
    | undefined;
  if (
    candidate &&
    typeof candidate.capturePhoto === 'function' &&
    typeof candidate.captureVideo === 'function' &&
    typeof candidate.getLocation === 'function' &&
    typeof candidate.pickFiles === 'function' &&
    typeof candidate.pickFolder === 'function' &&
    typeof candidate.deleteFile === 'function' &&
    typeof candidate.share === 'function'
  ) {
    return candidate as SmrtDevicePlugin;
  }
  return undefined;
}

/** Auto-select native Capacitor `SmrtDevice` plugin when available, else browser fallback. */
export function createDeviceBridge(
  options: BrowserDeviceBridgeOptions &
    CapacitorDeviceBridgeOptions & { plugin?: SmrtDevicePlugin } = {},
): DeviceBridge {
  const plugin = options.plugin ?? detectNativeDevicePlugin();
  if (plugin) return createCapacitorDeviceBridge(plugin, options);
  return createBrowserDeviceBridge(options);
}
