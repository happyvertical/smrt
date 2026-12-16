/**
 * BrowserSpeechSTTAdapter errors: every Web Speech error reaches `onError`
 * with its code (`speechError`), including an `aborted` the adapter did not
 * cause, and through smrt-ui's `Dictation` Brave's "starts, then `network`"
 * becomes a plain error instead of a silent stop.
 */
import { Dictation } from '@happyvertical/smrt-ui/forms';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type BrowserSpeechError,
  BrowserSpeechSTTAdapter,
} from './browser-speech.js';
import { createSttDictationSource } from './dictation-source.js';

class FakeRecognition {
  static last: FakeRecognition | null = null;
  /** What the browser does after start(): Brave errors with `network`. */
  static afterStart: ((r: FakeRecognition) => void) | null = null;
  /** The browser has accepted start() but `onstart` has not arrived yet. */
  static deferStart = false;
  /** The microphone is open (what a late start would leak). */
  capturing = false;
  lang = '';
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onresult: unknown = null;
  onerror: ((event: { error: string; message: string }) => void) | null = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    FakeRecognition.last = this;
  }
  pendingStart = false;
  start = vi.fn(() => {
    if (FakeRecognition.deferStart) {
      this.pendingStart = true;
      return;
    }
    this.begin();
  });
  /** Finish a deferred start, as the browser does once the mic is ready. */
  begin() {
    this.pendingStart = false;
    this.capturing = true;
    this.onstart?.();
    FakeRecognition.afterStart?.(this);
  }
  stop = vi.fn(() => {
    this.capturing = false;
    this.onend?.();
  });
  abort = vi.fn(() => {
    // A real abort cancels a start that has not begun.
    this.pendingStart = false;
    this.capturing = false;
    this.onerror?.({ error: 'aborted', message: '' });
    this.onend?.();
  });
  fail(code: string) {
    this.onerror?.({ error: code, message: '' });
    this.onend?.();
  }
}

function install() {
  (window as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition =
    FakeRecognition;
}

afterEach(() => {
  delete (window as { webkitSpeechRecognition?: unknown })
    .webkitSpeechRecognition;
  FakeRecognition.last = null;
  FakeRecognition.afterStart = null;
  FakeRecognition.deferStart = false;
});

describe('BrowserSpeechSTTAdapter errors', () => {
  it.each([
    'network',
    'not-allowed',
    'service-not-allowed',
    'no-speech',
    'audio-capture',
    'aborted',
    'language-not-supported',
  ])('reports %s with its code', async (code) => {
    install();
    const adapter = new BrowserSpeechSTTAdapter();
    const errors: BrowserSpeechError[] = [];
    adapter.onError((error) => errors.push(error));
    await adapter.start({ continuous: true });
    FakeRecognition.last?.fail(code);
    expect(errors).toHaveLength(1);
    expect(errors[0].speechError).toBe(code);
  });

  it('does not report the abort it caused itself', async () => {
    install();
    const adapter = new BrowserSpeechSTTAdapter();
    const onError = vi.fn();
    adapter.onError(onError);
    await adapter.start();
    adapter.abort();
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('BrowserSpeechSTTAdapter teardown before onstart', () => {
  it.each([
    'abort',
    'dispose',
    'stop',
  ] as const)('cancels the native attempt on %s so no late microphone capture starts', async (teardown) => {
    install();
    FakeRecognition.deferStart = true;
    const adapter = new BrowserSpeechSTTAdapter();
    const onError = vi.fn();
    adapter.onError(onError);
    await adapter.start({ continuous: true });
    const native = FakeRecognition.last;
    expect(native?.pendingStart).toBe(true);

    if (teardown === 'abort') adapter.abort();
    else if (teardown === 'dispose') await adapter.dispose();
    else await adapter.stop();

    expect(native?.abort).toHaveBeenCalledOnce();
    expect(native?.pendingStart).toBe(false);
    expect(native?.capturing).toBe(false);
    expect(onError).not.toHaveBeenCalled();
  });

  it('aborts when the browser reports onstart after teardown', async () => {
    install();
    FakeRecognition.deferStart = true;
    const adapter = new BrowserSpeechSTTAdapter();
    await adapter.start();
    const native = FakeRecognition.last;
    // A browser that started anyway: abort is issued but the start lands late.
    native?.abort.mockImplementationOnce(() => {});
    adapter.abort();
    native?.begin();
    expect(native?.abort).toHaveBeenCalledTimes(2);
    expect(adapter.isListening()).toBe(false);
  });

  it('ignores a second start while the first has not begun', async () => {
    install();
    FakeRecognition.deferStart = true;
    const adapter = new BrowserSpeechSTTAdapter();
    await adapter.start();
    await adapter.start();
    expect(FakeRecognition.last?.start).toHaveBeenCalledOnce();
  });
});

describe('Dictation over the browser adapter', () => {
  it("Brave: it beeps, then 'network' — shown as unavailable, not a silent stop", async () => {
    install();
    FakeRecognition.afterStart = (r) => queueMicrotask(() => r.fail('network'));
    const log = vi.fn();
    const beep = vi.fn(async () => true);
    const dictation = new Dictation({
      source: createSttDictationSource(),
      onText: () => {},
      beep,
      log,
      requestMicrophone: false,
    });
    await dictation.start();
    await vi.waitFor(() => expect(dictation.state).toBe('error'));
    expect(beep).toHaveBeenCalled();
    expect(dictation.errorKind).toBe('unsupported');
    expect(dictation.errorCode).toBe('network');
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'unsupported', code: 'network' }),
    );
  });

  it('replaces the memoized browser adapter after a synchronous abort', async () => {
    install();
    const provide = createSttDictationSource();
    const dictation = new Dictation({
      source: provide,
      onText: () => {},
      beep: false,
      log: () => {},
      requestMicrophone: false,
    });
    await dictation.start();
    const first = await provide();
    const dispose = vi.spyOn(first, 'dispose');
    const original = FakeRecognition.last;
    expect(() => original?.fail('no-speech')).not.toThrow();
    expect(dictation.state).toBe('error');
    expect(dispose).toHaveBeenCalledOnce();

    await dictation.start();
    expect(dictation.state).toBe('listening');
    expect(await provide()).not.toBe(first);
    expect(FakeRecognition.last).not.toBe(original);
    original?.onend?.();
    expect(dictation.state).toBe('listening');
    await dictation.stop();
  });

  it('an end straight after starting with no error is a failure too', async () => {
    install();
    FakeRecognition.afterStart = (r) => queueMicrotask(() => r.onend?.());
    const dictation = new Dictation({
      source: createSttDictationSource(),
      onText: () => {},
      beep: false,
      log: () => {},
      requestMicrophone: false,
    });
    await dictation.start();
    await vi.waitFor(() => expect(dictation.state).toBe('error'));
    expect(dictation.errorKind).toBe('interrupted');
  });
});
