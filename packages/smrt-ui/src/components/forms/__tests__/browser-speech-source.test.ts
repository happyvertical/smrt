import { afterEach, describe, expect, it, vi } from 'vitest';
import { DictationError } from '../audio-capture.js';
import {
  browserLocalSpeechStatus,
  createBrowserSpeechSource,
  isBrowserSpeechSupported,
} from '../browser-speech-source.js';

interface FakeRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  abort: ReturnType<typeof vi.fn>;
}

function clearSpeechGlobals() {
  delete (window as { SpeechRecognition?: unknown }).SpeechRecognition;
  delete (window as { webkitSpeechRecognition?: unknown })
    .webkitSpeechRecognition;
}

describe('browser-speech-source', () => {
  afterEach(() => {
    clearSpeechGlobals();
  });

  it('reports unsupported when no SpeechRecognition global is present', () => {
    clearSpeechGlobals();
    expect(isBrowserSpeechSupported()).toBe(false);

    const provide = createBrowserSpeechSource();
    expect(() => provide()).toThrow(DictationError);
    try {
      provide();
    } catch (error) {
      expect(error).toBeInstanceOf(DictationError);
      expect((error as DictationError).dictationKind).toBe('unsupported');
    }
  });

  it('detects standard and webkit-prefixed SpeechRecognition', () => {
    clearSpeechGlobals();
    (window as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition =
      class {};
    expect(isBrowserSpeechSupported()).toBe(true);
  });

  it('rejects a browser that advertises an available pack without a local flag', async () => {
    const start = vi.fn();
    class RecognitionWithoutLocalMode {
      static available = vi.fn(async () => 'available');
      start = start;
    }
    (window as { SpeechRecognition?: unknown }).SpeechRecognition =
      RecognitionWithoutLocalMode;
    expect(await browserLocalSpeechStatus('en-US')).toBe('unavailable');
    const source = await createBrowserSpeechSource({ localOnly: true })();
    await expect(source.start()).rejects.toBeInstanceOf(DictationError);
    expect(start).not.toHaveBeenCalled();
  });

  it.each([
    ['an automated browser', { webdriver: true }],
    [
      'an Android WebView',
      { userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9; wv) Chrome/140' },
    ],
  ])('never constructs or queries a recogniser in %s', async (_name, browser) => {
    const constructed = vi.fn();
    class Recognition {
      static available = vi.fn(async () => 'available');
      static install = vi.fn(async () => true);
      processLocally = false;
      constructor() {
        constructed();
      }
    }
    (window as { SpeechRecognition?: unknown }).SpeechRecognition = Recognition;
    vi.stubGlobal('navigator', browser);
    try {
      expect(await browserLocalSpeechStatus('en-US')).toBe('unavailable');
      const source = await createBrowserSpeechSource({ localOnly: true })();
      await expect(source.start()).rejects.toBeInstanceOf(DictationError);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(Recognition.available).not.toHaveBeenCalled();
    expect(constructed).toHaveBeenCalledTimes(1); // the source's own, unused
  });

  it('cannot open the mic when release or cancellation wins the availability check', async () => {
    const start = vi.fn();
    let ready!: (status: string) => void;
    class RecognitionWithLocalMode {
      static available = () =>
        new Promise<string>((resolve) => (ready = resolve));
      processLocally = false;
      start = start;
    }
    (window as { SpeechRecognition?: unknown }).SpeechRecognition =
      RecognitionWithLocalMode;
    const source = await createBrowserSpeechSource({ localOnly: true })();

    const releasing = source.start();
    await source.stop();
    ready('available');
    await releasing;
    expect(start).not.toHaveBeenCalled();

    const aborting = source.start();
    await source.abort?.();
    ready('available');
    await aborting;
    expect(start).not.toHaveBeenCalled();
  });

  it('wires start, stop, results, errors, and end events on SpeechRecognition', async () => {
    let instance!: FakeRecognition;
    class MockSpeechRecognition {
      lang = '';
      continuous = false;
      interimResults = false;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onresult: ((event: unknown) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      start = vi.fn(() => {
        this.onstart?.();
      });
      stop = vi.fn(() => {
        this.onend?.();
      });
      abort = vi.fn();

      constructor() {
        instance = this;
      }
    }

    (window as { SpeechRecognition?: unknown }).SpeechRecognition =
      MockSpeechRecognition;

    const source = await createBrowserSpeechSource({
      defaultLanguage: 'fr-CA',
    })();

    const starts = vi.fn();
    const ends = vi.fn();
    const results: Array<{ text: string; isFinal: boolean }> = [];
    const errors: Array<Error & { speechError?: string }> = [];

    source.onStart?.(starts);
    source.onEnd(ends);
    source.onResult((r) => results.push(r));
    source.onError((e) => errors.push(e as Error & { speechError?: string }));

    await source.start({ continuous: true, interimResults: true });
    expect(instance.lang).toBe('fr-CA');
    expect(instance.continuous).toBe(true);
    expect(instance.interimResults).toBe(true);
    expect(starts).toHaveBeenCalledTimes(1);

    instance.onresult?.({
      resultIndex: 0,
      results: {
        length: 2,
        0: { isFinal: false, length: 1, 0: { transcript: 'hel' } },
        1: { isFinal: true, length: 1, 0: { transcript: 'hello world' } },
      },
    });

    expect(results).toEqual([
      { text: 'hel', isFinal: false },
      { text: 'hello world', isFinal: true },
    ]);

    instance.onerror?.({ error: 'network', message: 'offline' });
    expect(errors).toHaveLength(1);
    expect(errors[0].speechError).toBe('network');

    await source.stop();
    expect(instance.stop).toHaveBeenCalledTimes(1);
    expect(ends).toHaveBeenCalledTimes(1);
  });

  it('aborts a pending start when stop() is called before onstart fires', async () => {
    let instance!: FakeSpeechRecognition;
    class DelayedStartRecognition {
      lang = '';
      continuous = false;
      interimResults = false;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: { error: string; message?: string }) => void) | null = null;
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();

      constructor() {
        instance = this as unknown as FakeSpeechRecognition;
      }
    }

    (window as unknown as Record<string, unknown>).SpeechRecognition =
      DelayedStartRecognition;

    const source = createBrowserSpeechSource()();
    const starts = vi.fn();
    source.onStart?.(starts);

    await source.start();
    expect(instance.start).toHaveBeenCalledTimes(1);

    // Stop before native onstart fires
    await source.stop();
    expect(instance.abort).toHaveBeenCalledTimes(1);

    // Even if a late onstart arrives, it aborts again and never emits start
    instance.onstart?.();
    expect(starts).not.toHaveBeenCalled();
    expect(instance.abort).toHaveBeenCalledTimes(2);
  });
});
