import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dictationLanguage,
  localDictationSource,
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
