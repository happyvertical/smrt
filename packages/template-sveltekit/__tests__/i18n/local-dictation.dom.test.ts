import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dictationLanguage,
  type LocalDictation,
  localDictationSource,
  recordingToWav,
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

function composer() {
  document.body.innerHTML = `<div data-smrt-component="AssistantComposer"><textarea></textarea></div><button id="other"></button>`;
  return document.querySelector('textarea')!;
}

describe('the dictation probe is lazy', () => {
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
    expect(typeof onchange.mock.calls[0][0].source).toBe('function');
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

describe("this Mac's own speech recognition", () => {
  /** A page that can record but has no on-device recogniser of its own, as in the desktop app. */
  function desktopPage(answer: (init?: RequestInit) => unknown) {
    const microphone = vi.fn();
    const recognition = vi.fn();
    vi.stubGlobal('webkitSpeechRecognition', recognition);
    vi.stubGlobal('MediaRecorder', class {});
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: microphone },
    });
    const fetched = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = await answer(init);
      return body instanceof Response ? body : Response.json(body);
    });
    vi.stubGlobal('fetch', fetched);
    const offers: (LocalDictation | null)[] = [];
    const field = composer();
    return {
      fetched,
      microphone,
      recognition,
      offers,
      last: () => offers.at(-1),
      watch: (locale = 'en') =>
        watchLocalDictation(locale, (offer) => offers.push(offer)),
      use: () =>
        field.dispatchEvent(new FocusEvent('focusin', { bubbles: true })),
    };
  }
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, 'mediaDevices');
  });

  it('asks for nothing on load, and opens no microphone when it looks', async () => {
    const page = desktopPage(() => ({ state: 'ready' }));
    const dispose = page.watch();
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
    expect(page.fetched).not.toHaveBeenCalled();
    page.use();
    await vi.waitFor(() => expect(page.last()?.transcribe).toBeTypeOf('function'));
    expect(page.fetched).toHaveBeenCalledOnce();
    expect(page.fetched.mock.calls[0][0]).toBe('/api/dictation?language=en-US');
    // The microphone on offer does not go away under a recording.
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
    expect(page.fetched).toHaveBeenCalledOnce();
    expect(page.microphone).not.toHaveBeenCalled();
    expect(page.recognition).not.toHaveBeenCalled();
    dispose();
    expect(page.last()).toBeNull();
  });

  it.each([
    ['says so', () => ({ state: 'unavailable' })],
    ['refuses', () => Response.json({ state: 'ready' }, { status: 403 })],
    ['has no such route', () => new Response('<html>', { status: 404 })],
    ['cannot be reached', () => Promise.reject(new Error('offline'))],
  ])('shows no microphone when the app %s', async (_, answer) => {
    const page = desktopPage(answer);
    const dispose = page.watch();
    page.use();
    await vi.waitFor(() => expect(page.offers).toEqual([null]));
    dispose();
  });

  it('asks before macOS downloads anything, then offers the microphone', async () => {
    vi.useFakeTimers();
    let state = 'needs-download';
    const page = desktopPage((init) => {
      if (init?.method === 'POST') state = 'downloading';
      return { state };
    });
    const posts = () =>
      page.fetched.mock.calls.filter(([, init]) => init?.method === 'POST');
    const dispose = page.watch('es');
    page.use();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.last()?.setup).toMatchObject({
      state: 'needed',
      language: 'español',
    });
    expect(page.last()?.transcribe).toBeUndefined();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(posts()).toHaveLength(0);
    const { download } = page.last()!.setup!;
    download();
    download();
    await vi.advanceTimersByTimeAsync(0);
    expect(posts()).toHaveLength(1);
    expect(JSON.parse(String(posts()[0][1]?.body))).toEqual({
      action: 'download',
      language: 'es-ES',
    });
    expect(page.last()?.setup?.state).toBe('downloading');
    state = 'ready';
    await vi.advanceTimersByTimeAsync(2_000);
    expect(page.last()?.transcribe).toBeTypeOf('function');
    dispose();
  });

  it('says when the download did not work, and stops asking once closed', async () => {
    vi.useFakeTimers();
    let state = 'needs-download';
    const page = desktopPage((init) => ({
      state: init?.method === 'POST' ? 'downloading' : state,
    }));
    const dispose = page.watch();
    page.use();
    await vi.advanceTimersByTimeAsync(0);
    page.last()!.setup!.download();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(page.last()?.setup?.state).toBe('failed');
    state = 'downloading';
    page.last()!.setup!.download();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(page.last()?.setup?.state).toBe('downloading');
    dispose();
    const calls = page.fetched.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(page.fetched).toHaveBeenCalledTimes(calls);
    expect(page.last()).toBeNull();
  });

  /** What the page decodes its own recording to. */
  function stubDecoder(...channels: number[][]) {
    const rates: number[] = [];
    vi.stubGlobal(
      'OfflineAudioContext',
      class {
        constructor(_channels: number, _length: number, rate: number) {
          rates.push(rate);
        }
        async decodeAudioData() {
          if (!channels.length) throw new Error('EncodingError');
          return {
            length: channels[0].length,
            numberOfChannels: channels.length,
            getChannelData: (index: number) => Float32Array.from(channels[index]),
          };
        }
      },
    );
    return rates;
  }

  it('makes one 16 kHz mono file of whatever the page recorded', async () => {
    const rates = stubDecoder([1, 0.5, -2], [1, -0.5, -2]);
    const wav = await recordingToWav(new Blob(['opus']));
    expect(rates).toEqual([16_000]);
    expect(wav.type).toBe('audio/wav');
    const file = new DataView(await wav.arrayBuffer());
    expect(file.byteLength).toBe(50);
    expect(file.getUint32(24, true)).toBe(16_000);
    expect(file.getUint32(40, true)).toBe(6);
    expect([44, 46, 48].map((at) => file.getInt16(at, true))).toEqual([
      32767, 0, -32767,
    ]);
    stubDecoder();
    await expect(recordingToWav(new Blob(['x']))).rejects.toMatchObject({
      dictationKind: 'not-transcribed',
    });
  });

  it.each([
    ['its words', () => ({ text: 'Three jars' }), 'Three jars'],
    ['nothing heard', () => ({ text: '' }), ''],
    ['files that are gone', () => Response.json({}, { status: 409 }), 'language'],
    ['too long', () => Response.json({}, { status: 413 }), 'too-long'],
    ['refused', () => Response.json({}, { status: 403 }), 'forbidden'],
    ['a failure', () => Response.json({}, { status: 502 }), 'not-transcribed'],
  ])('sends the recording only to this app, and reads %s', async (_, reply, expected) => {
    stubDecoder([0, 0]);
    const page = desktopPage((init) =>
      init?.method === 'POST' ? reply() : { state: 'ready' },
    );
    const dispose = page.watch();
    page.use();
    await vi.waitFor(() => expect(page.last()?.transcribe).toBeTypeOf('function'));
    const result = await page
      .last()!
      .transcribe!(new Blob(['opus']), {
        mimeType: 'audio/webm',
        language: 'en',
        durationMs: 10,
        signal: new AbortController().signal,
      })
      .catch((error) => error.dictationKind);
    expect(result).toBe(expected);
    const [url, init] = page.fetched.mock.calls.at(-1)!;
    expect(new URL(url).origin).toBe(window.location.origin);
    expect(new URL(url).pathname).toBe('/api/dictation');
    expect(new URL(url).searchParams.get('language')).toBe('en-US');
    expect(init?.headers).toMatchObject({ 'Content-Type': 'audio/wav' });
    dispose();
  });
});
