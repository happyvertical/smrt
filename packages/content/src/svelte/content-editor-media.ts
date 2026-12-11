import type {
  ImageLike,
  ImagesGalleryClient,
  ImagesGalleryResult,
} from '@happyvertical/smrt-images/svelte';
import { joinApiUrl, normalizeApiBaseUrl } from './api.js';
import type { ContentEditorAsset } from './content-editor-form.js';

/** One picture the drawer offers (from the host's picture library). */
export interface ContentPicture {
  /** Stable id; passed back to the host on insert/drag/main. */
  id: string;
  /** Plain name shown under the picture and used by search. */
  title: string;
  /**
   * Same-origin preview URL for the `<img>`. Never a signed/tokened
   * provider URL: the host serves previews through its own route.
   */
  previewUrl: string | null;
  width?: number | null;
  height?: number | null;
  /** Extra words search matches (alt text, tags). */
  keywords?: string;
}

/** The MIME type a dragged picture (or a JSON array of them) travels as. */
export const CONTENT_PICTURE_DRAG_TYPE = 'application/x-smrt-image';

/** The drag payload ContentBodyEditor turns into inserted pictures. */
export function pictureDragPayload(pictures: ContentPicture[]): string {
  return JSON.stringify(
    pictures.map((picture) => ({
      id: picture.id,
      name: picture.title,
      sourceUri: picture.previewUrl,
      deliveryUrl: picture.previewUrl,
      width: picture.width ?? null,
      height: picture.height ?? null,
    })),
  );
}

/** Pictures whose title or keywords contain every word of `query`. */
export function filterPictures(
  pictures: ContentPicture[],
  query: string,
): ContentPicture[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return pictures;
  return pictures.filter((picture) => {
    const haystack = `${picture.title} ${picture.keywords ?? ''}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

function browserImageUrl(value: unknown, allowRelative = false): string {
  if (typeof value !== 'string') return '';
  const url = value.trim();
  if (/^(?:https?:\/\/|blob:|data:image\/)/i.test(url)) return url;

  // A source URI can contain a bare local path. Only fields explicitly
  // carrying browser URLs may supply relative URLs from the host.
  if (allowRelative && !url.startsWith('//') && !/^[^/?#]*:|\\/.test(url)) {
    return url;
  }
  return '';
}

export function getContentEditorAssetImageSource(
  asset: ContentEditorAsset | Record<string, unknown> | null | undefined,
): string {
  if (!asset) return '';
  return (
    browserImageUrl(asset.sourceUri) ||
    browserImageUrl(asset.source_uri) ||
    browserImageUrl(asset.deliveryUrl, true) ||
    browserImageUrl(asset.publicUrl, true) ||
    browserImageUrl(asset.thumbnailUri) ||
    browserImageUrl(asset.thumbnailUrl, true) ||
    browserImageUrl(asset.url, true) ||
    browserImageUrl(asset.src, true)
  );
}

export function createContentEditorGalleryClient(
  apiBaseUrl: string,
): ImagesGalleryClient {
  return {
    async list(query) {
      const params = new URLSearchParams(
        Object.entries(query)
          .filter(([, value]) => value !== undefined)
          .map(([key, value]) => [key, String(value)]),
      );
      const response = await fetch(joinApiUrl(apiBaseUrl, `/images?${params}`));
      if (!response.ok) throw new Error(`Request failed (${response.status})`);
      const { items } = (await response.json()) as ImagesGalleryResult;
      return {
        // The gallery renders and serializes these objects when dragging. Give
        // it the public image fields and the URL that can be used in a browser.
        items: items.map((image) => {
          const { id, name, mimeType, description, width, height, alt } = image;
          const sourceUri = getContentEditorAssetImageSource(image);
          return {
            id,
            name,
            mimeType,
            description,
            width,
            height,
            alt,
            sourceUri,
            url: sourceUri,
            deliveryUrl: sourceUri,
          };
        }),
      };
    },
  };
}

export function readContentEditorFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => resolve(event.target?.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function getContentEditorMimeTypeFromPath(pathname: string): string {
  const extension = pathname.split('.').pop()?.toLowerCase() ?? '';
  switch (extension) {
    case 'avif':
      return 'image/avif';
    case 'gif':
      return 'image/gif';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'svg':
      return 'image/svg+xml';
    case 'webp':
      return 'image/webp';
    default:
      return 'application/octet-stream';
  }
}

function getMimeTypeFromUrl(parsedUrl: URL): string {
  if (parsedUrl.protocol === 'data:') {
    const [, mimeType] = parsedUrl.href.match(/^data:([^;,]+)/) ?? [];
    return mimeType || 'application/octet-stream';
  }

  return getContentEditorMimeTypeFromPath(parsedUrl.pathname);
}

export async function createContentEditorImageRecord(
  apiBaseUrl: string,
  input: {
    name: string;
    sourceUri: string;
    mimeType: string;
  },
): Promise<ContentEditorAsset | null> {
  const response = await fetch(
    joinApiUrl(normalizeApiBaseUrl(apiBaseUrl), '/images'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );

  if (!response.ok) {
    throw new Error(await response.text());
  }

  const payload = await response.json();
  return (payload?.data ?? payload) as ContentEditorAsset | null;
}

export async function resolveContentEditorImageSelection(
  apiBaseUrl: string,
  selected: ImageLike | File | string,
): Promise<ContentEditorAsset | null> {
  if (selected && typeof selected === 'object' && 'id' in selected) {
    return selected as ContentEditorAsset;
  }

  if (selected instanceof File) {
    return createContentEditorImageRecord(apiBaseUrl, {
      name: selected.name || 'Uploaded Image',
      sourceUri: await readContentEditorFileAsDataUrl(selected),
      mimeType: selected.type || 'image/png',
    });
  }

  if (typeof selected === 'string') {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(selected);
    } catch {
      return null;
    }

    return createContentEditorImageRecord(apiBaseUrl, {
      name: parsedUrl.pathname.split('/').pop() || 'External Image',
      sourceUri: selected,
      mimeType: getMimeTypeFromUrl(parsedUrl),
    });
  }

  return null;
}

/** Natural pixel size of an image, as used to choose a thumbnail placement. */
export interface ContentEditorImageDimensions {
  width: number;
  height: number;
}

function positiveDimension(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/**
 * The size of an attached image: from the asset's own `width`/`height` (or
 * `metadata.width`/`metadata.height`) when recorded, otherwise by loading
 * `src` in the browser. Resolves `null` when neither is available (no DOM,
 * load error, or `timeoutMs` elapsed).
 */
export async function resolveContentEditorImageDimensions(
  asset: Record<string, unknown> | null | undefined,
  src: string,
  options: { timeoutMs?: number } = {},
): Promise<ContentEditorImageDimensions | null> {
  const metadata =
    asset?.metadata && typeof asset.metadata === 'object'
      ? (asset.metadata as Record<string, unknown>)
      : {};
  const width = positiveDimension(asset?.width ?? metadata.width);
  const height = positiveDimension(asset?.height ?? metadata.height);
  if (width && height) {
    return { width, height };
  }

  const ImageConstructor = (globalThis as { Image?: typeof Image }).Image;
  if (!src || typeof ImageConstructor !== 'function') {
    return null;
  }

  return new Promise((resolve) => {
    const image = new ImageConstructor();
    const timer = setTimeout(() => resolve(null), options.timeoutMs ?? 8000);
    image.onload = () => {
      clearTimeout(timer);
      const naturalWidth = positiveDimension(image.naturalWidth);
      const naturalHeight = positiveDimension(image.naturalHeight);
      resolve(
        naturalWidth && naturalHeight
          ? { width: naturalWidth, height: naturalHeight }
          : null,
      );
    };
    image.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    image.src = src;
  });
}
