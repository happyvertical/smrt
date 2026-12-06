// @vitest-environment jsdom
import type { PhotoCutoutRig } from '@happyvertical/animation';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountLocalized } from './__tests__/localized-mount.js';
import PhotoCutoutSetup from './PhotoCutoutSetup.svelte';

let component: ReturnType<typeof mount>;
const button = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (element) => element.textContent?.trim() === name,
  );
async function click(name: string) {
  await vi.waitFor(() =>
    expect(button(name), `${name}: ${document.body.textContent}`).toBeTruthy(),
  );
  button(name)?.click();
  await tick();
}

const mocks = vi.hoisted(() => ({
  isolate: vi.fn(),
  detectFaceLandmarks: vi.fn(),
  mouth: vi.fn(),
  expression: vi.fn(),
  mountPreview: vi.fn(),
  destroy: vi.fn(),
}));
vi.mock('../head-isolation.ts', () => ({ isolatePhotoHead: mocks.isolate }));
vi.mock('@happyvertical/images/segmentation', () => ({
  detectFaceLandmarks: mocks.detectFaceLandmarks,
}));
vi.mock('@happyvertical/animation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@happyvertical/animation')>()),
  mountPhotoCutout: (...args: unknown[]) => {
    mocks.mountPreview(...args);
    return {
      setMouthOpen: mocks.mouth,
      setExpression: mocks.expression,
      destroy: mocks.destroy,
    };
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    'Image',
    class {
      src = '';
      naturalWidth = 0;
      naturalHeight = 0;
      decode = async () => {};
    },
  );
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:synthetic-head');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  mocks.isolate.mockResolvedValue({
    file: new File(['synthetic'], 'head.png', { type: 'image/png' }),
    width: 100,
    height: 120,
    outline: {
      points: [
        { x: 100, y: 0 },
        { x: 900, y: 0 },
        { x: 900, y: 1000 },
        { x: 100, y: 1000 },
      ],
    },
  });
  mocks.detectFaceLandmarks.mockResolvedValue({
    mouthLeft: { x: 340, y: 520 },
    mouthRight: { x: 660, y: 520 },
    chin: { x: 500, y: 880 },
  });
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(async () => {
  if (component) await unmount(component);
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('redo during speech', () => {
  it.each([
    'head isolation',
    'mouth segmentation',
  ])('stops and neutralizes speech before pending %s', async (stage) => {
    let active:
      | {
          signal: AbortSignal;
          onLevel: (level: number) => void;
          onStart?: () => void;
        }
      | undefined;
    const speechPreview = vi.fn(
      (_text: string, options: NonNullable<typeof active>) => {
        active = options;
        options.onStart?.();
        options.onLevel(1);
        return new Promise<void>(() => {});
      },
    );
    component = mount(PhotoCutoutSetup, {
      target: document.body,
      props: { speechPreview },
    });
    await tick();
    const input = document.querySelector('input');
    if (!input) throw new Error('Photo input is missing');
    Object.defineProperty(input, 'files', {
      value: [new File(['synthetic'], 'source.png', { type: 'image/png' })],
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    await click('Isolate head');
    await click('Continue: segment mouth');
    await click('Play speech');
    expect(active?.signal.aborted).toBe(false);
    expect(mocks.mouth).toHaveBeenLastCalledWith(1);
    expect(mocks.expression).toHaveBeenLastCalledWith(
      expect.objectContaining({ jawTiltDegrees: 7 }),
    );
    mocks.isolate.mockImplementation(() => new Promise(() => {}));
    mocks.detectFaceLandmarks.mockImplementation(() => new Promise(() => {}));
    await click(`Redo ${stage}`);
    await vi.waitFor(() => expect(active?.signal.aborted).toBe(true));
    expect(mocks.mouth).toHaveBeenLastCalledWith(0);
    expect(mocks.expression).toHaveBeenLastCalledWith({
      headTiltDegrees: 0,
      jawTiltDegrees: 0,
    });
    await vi.waitFor(() =>
      expect(
        stage === 'head isolation' ? mocks.isolate : mocks.detectFaceLandmarks,
      ).toHaveBeenCalledTimes(2),
    );
    expect(button('Cancel')).toBeTruthy();
    expect(mocks.destroy).not.toHaveBeenCalled();
    active?.onLevel(1);
    expect(mocks.mouth).toHaveBeenLastCalledWith(0);
  });
});

describe('local mouth landmarks', () => {
  it('uses the isolated local image without fetching a vision endpoint', async () => {
    component = mount(PhotoCutoutSetup, { target: document.body });
    await tick();
    const input =
      document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('Photo picker is missing');
    Object.defineProperty(input, 'files', {
      value: [new File(['synthetic'], 'source.png', { type: 'image/png' })],
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await click('Isolate head');
    await click('Continue: segment mouth');
    await vi.waitFor(() => expect(button('Open mouth')).toBeTruthy());
    expect(mocks.detectFaceLandmarks).toHaveBeenCalledWith(
      expect.any(Image),
      expect.objectContaining({
        assetBaseUrl: '/api/dev-image-segmentation',
        signal: expect.any(AbortSignal),
      }),
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('setup workflow', () => {
  it('shows one next step and explains that saving adds a gallery character', async () => {
    component = mount(PhotoCutoutSetup, {
      target: document.body,
      props: { saveSetup: vi.fn() },
    });
    await tick();
    expect(
      document
        .querySelector('[data-smrt-part="group"] button')
        ?.textContent?.trim(),
    ).toBe('Isolate head');
    const input =
      document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('Photo picker is missing');
    Object.defineProperty(input, 'files', {
      value: [new File(['synthetic'], 'source.png', { type: 'image/png' })],
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await click('Isolate head');
    await vi.waitFor(() =>
      expect(button('Continue: segment mouth')).toBeTruthy(),
    );
    expect(
      document
        .querySelector('[data-smrt-part="group"] button')
        ?.textContent?.trim(),
    ).toBe('Continue: segment mouth');
    await click('Continue: segment mouth');
    await vi.waitFor(() => expect(button('Save character')).toBeTruthy());
    expect(
      document
        .querySelector('[data-smrt-part="group"] button')
        ?.textContent?.trim(),
    ).toBe('Save character');
    expect(document.body.textContent).toContain(
      'Saving adds this character to your gallery.',
    );
  });

  it('keeps save as the next action after loading a saved character', async () => {
    component = mount(PhotoCutoutSetup, {
      target: document.body,
      props: {
        saveSetup: vi.fn(),
        loadSetup: vi.fn().mockResolvedValue({
          pngDataUrl: 'data:image/png;base64,c3ludGhldGlj',
          rig: {},
          savedAt: '2026-10-08T15:00:00.000Z',
        }),
      },
    });
    await tick();
    await click('Load saved character');
    await vi.waitFor(() => expect(button('Save character')).toBeTruthy());
    expect(
      document
        .querySelector('[data-smrt-part="group"] button')
        ?.textContent?.trim(),
    ).toBe('Save character');
    expect(document.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
    expect(
      document.querySelector('[aria-current="step"]')?.textContent,
    ).toContain('Save to gallery');
  });
});

describe('photo picker', () => {
  it('keeps the accepted photo when an unsupported replacement is selected', async () => {
    component = mount(PhotoCutoutSetup, { target: document.body });
    await tick();
    const input =
      document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('Photo picker is missing');
    expect(input.getAttribute('aria-label')).toBe('Choose character photo');
    expect(button('Isolate head')?.disabled).toBe(true);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new File(['synthetic'], 'source.png', { type: 'image/png' })],
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(button('Isolate head')?.disabled).toBe(false);
    Object.defineProperty(input, 'files', {
      value: [new File(['not an image'], 'source.txt', { type: 'text/plain' })],
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(document.body.textContent).toContain(
      'Your previous photo is still selected.',
    );
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    await click('Isolate head');
    await vi.waitFor(() => expect(mocks.isolate).toHaveBeenCalledTimes(1));
  });
});

function dropPhoto(file: File) {
  const picker = document.querySelector(
    'label[data-smrt-component="FilePicker"]',
  );
  if (!picker) throw new Error('File picker drop target is missing');
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { files: [file] } });
  picker.dispatchEvent(event);
}

describe('photo picker drop', () => {
  it('accepts a first dropped photo for isolation', async () => {
    component = mount(PhotoCutoutSetup, { target: document.body });
    await tick();
    const photo = new File(['first'], 'first.png', { type: 'image/png' });
    dropPhoto(photo);
    await tick();
    expect(URL.createObjectURL).toHaveBeenCalledWith(photo);
    expect(button('Isolate head')?.disabled).toBe(false);
    await click('Isolate head');
    await vi.waitFor(() => expect(mocks.isolate).toHaveBeenCalledTimes(1));
  });

  it('cancels pending work and clears the old rig when a replacement is dropped', async () => {
    component = mount(PhotoCutoutSetup, { target: document.body });
    await tick();
    const input =
      document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('Photo picker is missing');
    Object.defineProperty(input, 'files', {
      value: [new File(['first'], 'first.png', { type: 'image/png' })],
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    await click('Isolate head');
    await click('Continue: segment mouth');
    await vi.waitFor(() => expect(button('Open mouth')).toBeTruthy());
    const previousHead = await mocks.isolate.mock.results[0].value;
    let complete: (head: typeof previousHead) => void = () => {};
    mocks.isolate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    await click('Redo head isolation');
    await vi.waitFor(() => expect(mocks.isolate).toHaveBeenCalledTimes(2));
    const pendingSignal = mocks.isolate.mock.calls[1][1].signal;
    expect(pendingSignal.aborted).toBe(false);
    const replacement = new File(['replacement'], 'replacement.png', {
      type: 'image/png',
    });
    dropPhoto(replacement);
    await tick();
    expect(pendingSignal.aborted).toBe(true);
    expect(URL.createObjectURL).toHaveBeenLastCalledWith(replacement);
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
    expect(button('Open mouth')).toBeUndefined();
    expect(button('Continue: segment mouth')).toBeUndefined();
    expect(button('Isolate head')?.disabled).toBe(false);
    complete(previousHead);
    await tick();
    expect(button('Continue: segment mouth')).toBeUndefined();
    expect(
      document.querySelector('img[alt="Selected character source"]'),
    ).toBeTruthy();
  });
});

describe('localized cutout feedback and speech', () => {
  const saved = {
    pngDataUrl: 'data:image/png;base64,c3ludGhldGlj',
    rig: {} as PhotoCutoutRig,
    savedAt: '2026-10-08T15:00:00.000Z',
  };
  const englishSpeech = 'Hello, I am your HappyVertical assistant.';
  const spanishSpeech = 'Hola, soy tu asistente de HappyVertical.';
  const status = () =>
    document.querySelector('[data-smrt-part="status"]')?.textContent;
  function textarea() {
    const control = document.querySelector('textarea');
    if (!control) throw new Error('Speech textarea is missing');
    return control;
  }

  it('switches the untouched stock sample and submits it in the current locale', async () => {
    const speechPreview = vi.fn().mockResolvedValue(undefined);
    const loadSetup = vi.fn().mockResolvedValue(saved);
    const { harness, switchLocale } = mountLocalized(PhotoCutoutSetup, {
      loadSetup,
      speechPreview,
    });
    component = harness;
    await click('Load saved character');
    await vi.waitFor(() => expect(textarea().value).toBe(englishSpeech));

    switchLocale('es');
    expect(textarea().value).toBe(spanishSpeech);
    expect(speechPreview).not.toHaveBeenCalled();
    await click('Reproducir voz');
    expect(speechPreview).toHaveBeenCalledExactlyOnceWith(spanishSpeech, {
      signal: expect.any(AbortSignal),
      onStart: expect.any(Function),
      onLevel: expect.any(Function),
    });
    switchLocale('en');
    expect(textarea().value).toBe(englishSpeech);
    expect(loadSetup).toHaveBeenCalledTimes(1);
    expect(speechPreview).toHaveBeenCalledTimes(1);
  });

  it('preserves an explicit edit matching the EN sample, and a later empty edit', async () => {
    const speechPreview = vi.fn().mockResolvedValue(undefined);
    const { harness, switchLocale } = mountLocalized(PhotoCutoutSetup, {
      loadSetup: vi.fn().mockResolvedValue(saved),
      speechPreview,
    });
    component = harness;
    await click('Load saved character');
    await vi.waitFor(() => expect(textarea().value).toBe(englishSpeech));

    textarea().value = englishSpeech;
    textarea().dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    switchLocale('es');
    expect(textarea().value).toBe(englishSpeech);
    expect(speechPreview).not.toHaveBeenCalled();
    await click('Reproducir voz');
    await vi.waitFor(() =>
      expect(speechPreview).toHaveBeenCalledExactlyOnceWith(
        englishSpeech,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );

    textarea().value = '';
    textarea().dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    switchLocale('en');
    expect(textarea().value).toBe('');
    expect(button('Play speech')?.disabled).toBe(true);
    expect(speechPreview).toHaveBeenCalledTimes(1);
  });

  it.each([
    'images.ui.cancel',
    'Choose a photo below 16 megapixels.',
  ])('treats colliding save and load callback diagnostics as literal: %s', async (diagnostic) => {
    const saveSetup = vi.fn().mockRejectedValue(new Error(diagnostic));
    const loadSetup = vi
      .fn()
      .mockResolvedValueOnce(saved)
      .mockRejectedValueOnce(new Error(diagnostic));
    const { harness, switchLocale } = mountLocalized(PhotoCutoutSetup, {
      loadSetup,
      saveSetup,
    });
    component = harness;
    await click('Load saved character');
    await click('Save character');
    await vi.waitFor(() =>
      expect(status()).toBe(
        `Character save failed. Please retry. ${diagnostic}`,
      ),
    );
    switchLocale('es');
    expect(status()).toBe(
      `No se pudo guardar el personaje. Inténtalo de nuevo. ${diagnostic}`,
    );
    switchLocale('en');
    await click('Load saved character');
    await vi.waitFor(() =>
      expect(status()).toBe(
        `Character load failed. Please retry. ${diagnostic}`,
      ),
    );
    switchLocale('es');
    expect(status()).toBe(
      `No se pudo cargar el personaje. Inténtalo de nuevo. ${diagnostic}`,
    );
    expect(saveSetup).toHaveBeenCalledExactlyOnceWith({
      pngDataUrl: saved.pngDataUrl,
      rig: saved.rig,
    });
    expect(loadSetup).toHaveBeenCalledTimes(2);
  });

  it.each([
    'data:image/jpeg;base64,AA==',
    'data:image/png;base64,A',
  ])('replaces the prior status with owning feedback for current malformed data %s', async (pngDataUrl) => {
    const { promise, resolve } = Promise.withResolvers<typeof saved>();
    const loadSetup = vi
      .fn()
      .mockResolvedValueOnce(saved)
      .mockReturnValueOnce(promise);
    const { harness, switchLocale } = mountLocalized(PhotoCutoutSetup, {
      loadSetup,
    });
    component = harness;

    await click('Load saved character');
    await vi.waitFor(() =>
      expect(status()).toContain('Saved character loaded'),
    );
    await click('Load saved character');
    expect(button('Loading…')?.disabled).toBe(true);
    resolve({ ...saved, pngDataUrl });
    await vi.waitFor(() =>
      expect(status()).toBe(
        'Character load failed. Please retry. Saved character cutout is not a PNG.',
      ),
    );
    switchLocale('es');
    expect(status()).toBe(
      'No se pudo cargar el personaje. Inténtalo de nuevo. El recorte del personaje guardado no es un PNG.',
    );
    expect(mocks.mountPreview).toHaveBeenCalledTimes(1);
    expect(loadSetup).toHaveBeenCalledTimes(2);
  });

  it.each([
    'success',
    'malformed data',
    'callback rejection',
  ] as const)('ignores %s from a load superseded by active isolation', async (result) => {
    const load = Promise.withResolvers<typeof saved>();
    const isolation =
      Promise.withResolvers<
        Awaited<
          ReturnType<typeof import('../head-isolation.js').isolatePhotoHead>
        >
      >();
    const loadSetup = vi.fn().mockReturnValue(load.promise);
    mocks.isolate.mockReturnValueOnce(isolation.promise);
    const { harness, switchLocale } = mountLocalized(PhotoCutoutSetup, {
      loadSetup,
    });
    component = harness;

    const photo = new File(['selected'], 'original.png', { type: 'image/png' });
    dropPhoto(photo);
    await click('Load saved character');
    await click('Isolate head');
    await vi.waitFor(() => expect(mocks.isolate).toHaveBeenCalledTimes(1));
    const { signal, onProgress } = mocks.isolate.mock.calls[0][1];

    if (result === 'callback rejection')
      load.reject(new Error('stale diagnostic'));
    else
      load.resolve(
        result === 'malformed data'
          ? { ...saved, pngDataUrl: 'invalid' }
          : saved,
      );
    await tick();
    expect(status()).toContain('Isolating head on a transparent background');
    expect(mocks.mountPreview).not.toHaveBeenCalled();
    switchLocale('es');
    expect(status()).toContain('Aislando la cabeza');
    switchLocale('en');

    await click('Cancel');
    expect(signal.aborted).toBe(true);
    onProgress('loading');
    isolation.reject(new Error('stale isolation diagnostic'));
    await tick();
    expect(status()).toBe(
      'Head isolation cancelled. Your photo is still selected.',
    );
    expect(button('Load saved character')?.disabled).toBe(false);
    expect(URL.createObjectURL).toHaveBeenLastCalledWith(photo);
    expect(loadSetup).toHaveBeenCalledTimes(1);
  });

  it('translates a stock diagnostic from the actual head-isolation validation', async () => {
    const { isolatePhotoHead } = await vi.importActual<
      typeof import('../head-isolation.js')
    >('../head-isolation.js');
    mocks.isolate.mockImplementationOnce(isolatePhotoHead);
    const { harness, switchLocale } = mountLocalized(PhotoCutoutSetup, {});
    component = harness;
    dropPhoto(
      new File(['empty dimensions'], 'original.png', { type: 'image/png' }),
    );
    await click('Isolate head');

    await vi.waitFor(() =>
      expect(status()).toContain('Choose a photo below 16 megapixels.'),
    );
    switchLocale('es');
    expect(status()).toContain('Elige una foto de menos de 16 megapíxeles.');
    expect(mocks.isolate).toHaveBeenCalledTimes(1);
  });
});
