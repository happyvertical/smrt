import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dictationLanguage,
  localDictationSource,
  watchLocalDictation,
} from '../../cookbook-template/src/lib/local-dictation.js';

type Available = 'available' | 'downloadable' | 'downloading' | 'unavailable';

/** A recogniser class like Chromium's, with or without on-device support. */
function stubRecognition(options: { available?: Available; local?: boolean }) {
  class Base {
    start() {}
    stop() {}
    abort() {}
    static available = options.available
      ? vi.fn(async () => options.available)
      : undefined;
    static install = vi.fn(async () => true);
  }
  // A recogniser with no on-device switch is a vendor-service engine.
  const Recognition =
    options.local === false
      ? Base
      : class extends Base {
          processLocally = false;
        };
  vi.stubGlobal('webkitSpeechRecognition', Recognition);
  vi.stubGlobal('SpeechRecognition', Recognition);
  return { Recognition: Recognition as typeof Base };
}

beforeEach(() => vi.stubGlobal('isSecureContext', true));
afterEach(() => vi.unstubAllGlobals());

describe('cookbook assistant dictation is on-device only', () => {
  it('offers a source when the browser reports on-device speech ready', async () => {
    const { Recognition } = stubRecognition({ available: 'available' });
    expect(typeof (await localDictationSource('en'))).toBe('function');
    expect(Recognition.available).toHaveBeenCalledWith({
      langs: ['en-US'],
      processLocally: true,
    });
  });

  it('offers nothing when the pack is missing, downloading or unsupported', async () => {
    for (const available of [
      'downloadable',
      'downloading',
      'unavailable',
    ] as const) {
      stubRecognition({ available });
      expect(await localDictationSource('en')).toBeNull();
    }
  });

  it('offers nothing when the browser has no recogniser or no on-device query', async () => {
    expect(await localDictationSource('en')).toBeNull();
    stubRecognition({});
    expect(await localDictationSource('en')).toBeNull();
  });

  it('offers nothing when the recogniser cannot be forced on-device', async () => {
    stubRecognition({ available: 'available', local: false });
    expect(await localDictationSource('en')).toBeNull();
  });

  it('offers nothing when the probe throws', async () => {
    const probe = vi.fn().mockRejectedValue(new Error('policy'));
    expect(await localDictationSource('en', probe)).toBeNull();
  });

  it('never starts a recogniser once on-device is no longer ready', async () => {
    const { Recognition } = stubRecognition({ available: 'available' });
    const speech = await (await localDictationSource('en'))!();
    const start = vi.spyOn(Recognition.prototype, 'start');
    (Recognition.available as ReturnType<typeof vi.fn>).mockResolvedValue(
      'downloadable',
    );
    await expect(speech.start({ language: 'en-US' })).rejects.toBeDefined();
    expect(start).not.toHaveBeenCalled();
  });

  it('offers nothing on an insecure page', async () => {
    stubRecognition({ available: 'available' });
    vi.stubGlobal('isSecureContext', false);
    expect(await localDictationSource('en')).toBeNull();
  });

  it('derives a region-qualified language tag', () => {
    expect(dictationLanguage('es')).toBe('es-ES');
    expect(dictationLanguage('en-CA')).toBe('en-CA');
  });
});

describe('the dictation probe is lazy', () => {
  function composer() {
    document.body.innerHTML = `<div data-smrt-component="AssistantComposer"><textarea></textarea></div><button id="other"></button>`;
    return document.querySelector('textarea')!;
  }

  it('makes no speech API call until the composer is first used', async () => {
    const { Recognition } = stubRecognition({ available: 'available' });
    const constructed = vi.fn();
    const Spy = new Proxy(Recognition, {
      construct(target, args) {
        constructed();
        return Reflect.construct(target, args);
      },
    });
    vi.stubGlobal('SpeechRecognition', Spy);
    vi.stubGlobal('webkitSpeechRecognition', Spy);
    const field = composer();
    const onchange = vi.fn();
    const dispose = watchLocalDictation('en', onchange);
    window.dispatchEvent(new Event('focus'));
    document.getElementById('other')!.dispatchEvent(
      new FocusEvent('focusin', { bubbles: true }),
    );
    await Promise.resolve();
    expect(Recognition.available).not.toHaveBeenCalled();
    expect(constructed).not.toHaveBeenCalled();
    expect(onchange).not.toHaveBeenCalled();

    field.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    field.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await vi.waitFor(() => expect(onchange).toHaveBeenCalledTimes(1));
    expect(typeof onchange.mock.calls[0][0]).toBe('function');
    expect(Recognition.available).toHaveBeenCalledTimes(1);

    dispose();
    expect(onchange).toHaveBeenLastCalledWith(null);
  });

  it('keeps the microphone hidden when the probe fails or the API is missing', async () => {
    const field = composer();
    const onchange = vi.fn();
    const throwing = vi.fn().mockRejectedValue(new Error('crash'));
    const dispose = watchLocalDictation('en', onchange, throwing);
    field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true }));
    await vi.waitFor(() => expect(throwing).toHaveBeenCalledOnce());
    await Promise.resolve();
    expect(onchange.mock.calls.every(([next]) => next === null)).toBe(true);
    dispose();
  });

  it('re-probes on window focus only after first use', async () => {
    const field = composer();
    const probe = vi.fn().mockResolvedValue('unavailable');
    const dispose = watchLocalDictation('en', () => {}, probe);
    window.dispatchEvent(new Event('focus'));
    expect(probe).not.toHaveBeenCalled();
    field.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(probe).toHaveBeenCalledTimes(2));
    dispose();
  });
});
