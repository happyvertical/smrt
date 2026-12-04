// @vitest-environment jsdom
import { flushSync, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImageLike } from '../image-clients.js';
import { mountLocalized } from './__tests__/localized-mount.js';
import AssetsGallery from './AssetsGallery.svelte';
import ImageEditor from './ImageEditor.svelte';
import ImageUploader from './ImageUploader.svelte';

const original: ImageLike = {
  id: 'source-id',
  name: 'User {name}',
  sourceUri: '/original.png',
  mimeType: 'image/png',
  description: 'User description',
  width: 300,
  height: 200,
  alt: 'User alt',
};
const providerPrompt = 'User prompt {format}';
const fetchPath = '/api/v1';

let mounted: ReturnType<typeof mountLocalized>['harness'];
afterEach(async () => {
  if (mounted) await unmount(mounted);
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

function button(label: string) {
  const control = [...document.querySelectorAll('button')].find(
    (element) => element.textContent?.trim() === label,
  );
  if (!control) throw new Error(`Button not found: ${label}`);
  return control;
}

function enter(
  control: HTMLTextAreaElement | HTMLSelectElement,
  value: string,
) {
  control.value = value;
  control.dispatchEvent(
    new Event(control instanceof HTMLSelectElement ? 'change' : 'input', {
      bubbles: true,
    }),
  );
  flushSync();
}

const errorText = () =>
  document.querySelector('[data-smrt-part="error"]')?.textContent;
const statusText = () =>
  document.querySelector('[data-smrt-part="status"]')?.textContent;

describe.each([
  'gallery',
  'editor',
  'uploader',
] as const)('%s diagnostics', (surface) => {
  it.each([
    ['client key-like', 'images.ui.cancel', false, false],
    ['client matching English', 'Failed to load images', false, false],
    ['HTTP key-like', 'images.ui.cancel', true, false],
    ['HTTP marked up', '<html>Unexpected server output</html>', true, true],
  ] as const)('renders %s with its original ownership', async (_case, diagnostic, http, serverFallback) => {
    const clientCall = vi.fn().mockRejectedValue(new Error(diagnostic));
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(diagnostic, { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    const onSelect = vi.fn();
    const onSave = vi.fn();
    const list = vi.fn().mockResolvedValue({ items: [original] });
    let changeLocale: ReturnType<typeof mountLocalized>['switchLocale'];

    if (surface === 'gallery') {
      const view = mountLocalized(AssetsGallery, {
        client: http ? undefined : { list: clientCall },
      });
      mounted = view.harness;
      changeLocale = view.switchLocale;
    } else if (surface === 'editor') {
      const view = mountLocalized(ImageEditor, {
        image: original,
        client: http
          ? undefined
          : {
              resize: vi.fn(),
              crop: vi.fn(),
              convert: clientCall,
              edit: vi.fn(),
            },
        onSave,
      });
      mounted = view.harness;
      changeLocale = view.switchLocale;
      button('Convert').click();
    } else {
      const view = mountLocalized(ImageUploader, {
        galleryClient: { list },
        editorClient: http
          ? undefined
          : {
              resize: vi.fn(),
              crop: vi.fn(),
              convert: vi.fn(),
              edit: clientCall,
            },
        onSelect,
      });
      mounted = view.harness;
      changeLocale = view.switchLocale;
      const galleryItem = await vi.waitFor(() => {
        const item = document.querySelector<HTMLButtonElement>(
          'button[data-smrt-part="item"]',
        );
        if (!item) throw new Error('Gallery item is missing');
        return item;
      });
      galleryItem.click();
      flushSync();
      button('Create Variation').click();
      flushSync();
      const prompt = document.querySelector('textarea');
      if (!prompt) throw new Error('Variation prompt is missing');
      enter(prompt, providerPrompt);
      button('Generate Variation').click();
    }

    const english = serverFallback
      ? 'The image service could not complete the request. Please try again.'
      : diagnostic;
    const spanish = serverFallback
      ? 'El servicio de imágenes no pudo completar la solicitud. Inténtalo de nuevo.'
      : diagnostic;
    await vi.waitFor(() => expect(errorText()).toBe(english));
    changeLocale('es');
    expect(errorText()).toBe(spanish);
    changeLocale('en');
    expect(errorText()).toBe(english);
    const operation = http ? fetchMock : clientCall;
    expect(operation).toHaveBeenCalledTimes(1);
    if (surface === 'gallery') {
      if (http)
        expect(operation).toHaveBeenCalledWith(
          `${fetchPath}/images?limit=24&offset=0`,
        );
      else expect(operation).toHaveBeenCalledWith({ limit: 24, offset: 0 });
    } else {
      const endpoint = surface === 'editor' ? 'convert' : 'edit';
      const payload =
        surface === 'editor' ? { format: 'webp' } : { prompt: providerPrompt };
      if (http) {
        expect(operation).toHaveBeenCalledWith(
          `${fetchPath}/images/${original.id}/${endpoint}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          },
        );
      } else {
        expect(operation).toHaveBeenCalledWith(original.id, payload);
      }
    }
    expect(onSelect).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });
});

it('reports the submitted format with its current label while preserving a pending draft change', async () => {
  const response = Promise.withResolvers<{ image: ImageLike }>();
  const convert = vi.fn().mockReturnValue(response.promise);
  const onSave = vi.fn();
  const { harness, switchLocale } = mountLocalized(ImageEditor, {
    image: original,
    client: { resize: vi.fn(), crop: vi.fn(), convert, edit: vi.fn() },
    onSave,
  });
  mounted = harness;

  const select = document.querySelector('select');
  if (!select) throw new Error('Format select is missing');
  enter(select, 'jpeg');
  button('Convert').click();
  flushSync();
  expect(convert).toHaveBeenCalledWith(original.id, { format: 'jpeg' });
  expect(select.disabled).toBe(false);
  enter(select, 'png');
  switchLocale('es', {
    'images.image_editor.format_jpeg': 'JPEG personalizado',
  });
  const derivative = {
    ...original,
    id: 'derivative-id',
    sourceUri: '/derivative.jpeg',
  };
  response.resolve({ image: derivative });

  await vi.waitFor(() =>
    expect(statusText()).toBe(
      'Imagen convertida a JPEG personalizado correctamente (se creó un derivado nuevo).',
    ),
  );
  expect(select.value).toBe('png');
  switchLocale('en');
  expect(statusText()).toBe(
    'Image converted to JPEG successfully (new derivative created).',
  );
  expect(convert).toHaveBeenCalledTimes(1);
  expect(onSave).toHaveBeenCalledExactlyOnceWith(derivative);
});
