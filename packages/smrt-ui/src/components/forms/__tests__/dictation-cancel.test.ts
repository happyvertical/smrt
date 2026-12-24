/**
 * `Dictation.cancel()`: the person closed the panel, hid the window or went
 * somewhere else. The microphone goes off, the audio is thrown away, writing
 * down is aborted and nothing heard before arrives later.
 */
import { render, screen } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DictationAudioCapture } from '../audio-capture.js';
import DictationStatus from '../DictationStatus.svelte';
import {
  Dictation,
  type DictationOptions,
  type DictationSpeechResult,
  type DictationSpeechSource,
} from '../dictation.svelte.js';
import type { HandsFreeCaptureOptions } from '../hands-free-capture.js';

function capture(start: Promise<void> = Promise.resolve()) {
  return {
    start: vi.fn(() => start),
    stop: vi.fn(async () => ({
      audio: new Blob(['opus']),
      mimeType: 'audio/webm',
      durationMs: 900,
      reachedTimeLimit: false,
    })),
    cancel: vi.fn(),
    onLimit: () => () => {},
  } satisfies DictationAudioCapture;
}

function recorder(options: Partial<DictationOptions> = {}, mic = capture()) {
  const onText = vi.fn();
  const onCancel = vi.fn();
  const signals: AbortSignal[] = [];
  const answers: Array<(text: string) => void> = [];
  const dictation = new Dictation({
    onText,
    onCancel,
    beep: false,
    log: () => {},
    capture: () => mic,
    transcribe: (_audio, { signal }) => {
      if (signal) signals.push(signal);
      return new Promise<string>((resolve) => answers.push(resolve));
    },
    ...options,
  });
  return { dictation, mic, onText, onCancel, signals, answers };
}

function show(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('Dictation.cancel', () => {
  it('stops a recording, throws it away and writes nothing down', async () => {
    const { dictation, mic, onText, onCancel, answers } = recorder();
    await dictation.start();
    dictation.cancel();
    expect(mic.cancel).toHaveBeenCalled();
    expect(mic.stop).not.toHaveBeenCalled();
    expect(answers).toHaveLength(0);
    expect(dictation.state).toBe('idle');
    expect(dictation.recording).toBe(false);
    expect(onText).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('lets go of a microphone that opens after the cancel', async () => {
    let open!: () => void;
    const mic = capture(new Promise<void>((resolve) => (open = resolve)));
    const { dictation } = recorder({}, mic);
    const started = dictation.start();
    dictation.cancel();
    open();
    await started;
    expect(mic.cancel).toHaveBeenCalled();
    expect(dictation.state).toBe('idle');
  });

  it('is what stop() does while the recogniser is still loading', async () => {
    const onCancel = vi.fn();
    const source = {
      stopTimeoutMs: 90_000,
      start: vi.fn(() => new Promise<void>(() => {})),
      stop: vi.fn(() => new Promise<void>(() => {})),
      abort: vi.fn(),
      onResult: () => () => {},
      onError: () => () => {},
      onEnd: () => () => {},
    } satisfies DictationSpeechSource;
    const dictation = new Dictation({
      source: () => source,
      onText: () => {},
      onCancel,
      beep: false,
    });
    void dictation.start();
    await vi.waitFor(() => expect(source.start).toHaveBeenCalled());
    expect(dictation.state).toBe('starting');
    await dictation.stop();
    expect(dictation.state).toBe('idle');
    expect(source.abort).toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledOnce();
    expect(dictation.cutOff).toBe(false);
  });

  it('aborts writing down and drops an answer that still arrives', async () => {
    const { dictation, onText, signals, answers } = recorder();
    await dictation.start();
    const stopped = dictation.stop();
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    dictation.cancel();
    expect(signals[0].aborted).toBe(true);
    expect(dictation.state).toBe('idle');
    // A new recording is already running when the old answer comes.
    await dictation.start();
    answers[0]('for Alpha');
    await stopped;
    expect(onText).not.toHaveBeenCalled();
    expect(dictation.state).toBe('listening');
  });

  it('drops hands-free sentences still being written down', async () => {
    let mic!: HandsFreeCaptureOptions;
    let answer!: (text: string) => void;
    const hands = {
      start: vi.fn(async () => {}),
      stop: vi.fn(),
      cancel: vi.fn(),
    };
    const { dictation, onText } = recorder({
      mode: 'hands-free',
      handsFreeCapture: (options) => {
        mic = options;
        return hands;
      },
      source: () => ({
        start: async () => {},
        stop: async () => {},
        onResult: () => () => {},
        onError: () => () => {},
        onEnd: () => () => {},
        transcribePcm: () => new Promise((resolve) => (answer = resolve)),
      }),
    });
    await dictation.start();
    mic.onUtterance({
      pcm: new Float32Array([0.1]),
      sampleRate: 16_000,
      durationMs: 500,
      reason: 'silence',
    });
    const settled = dictation.whenSettled();
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
    dictation.cancel();
    expect(hands.cancel).toHaveBeenCalled();
    answer('for Alpha');
    await settled;
    expect(onText).not.toHaveBeenCalled();
    expect(dictation.queued).toBe(0);
  });

  it('drops the last words of a recogniser it can only ask to stop', async () => {
    const results = new Set<(result: DictationSpeechResult) => void>();
    const ends = new Set<() => void>();
    const source: DictationSpeechSource = {
      start: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
      onResult: (cb) => {
        results.add(cb);
        return () => results.delete(cb);
      },
      onError: () => () => {},
      onEnd: (cb) => {
        ends.add(cb);
        return () => ends.delete(cb);
      },
    };
    const { dictation, onText } = recorder({
      source: () => source,
      transcribe: null,
      requestMicrophone: false,
    });
    const say = (text: string) => {
      for (const cb of results) cb({ text, isFinal: true });
    };
    await dictation.start();
    dictation.cancel();
    expect(source.stop).toHaveBeenCalled();
    await dictation.start();
    say('for Alpha');
    for (const cb of ends) cb();
    expect(onText).not.toHaveBeenCalled();
    expect(dictation.state).toBe('listening');
    say('for Beta');
    expect(onText).toHaveBeenCalledExactlyOnceWith('for Beta');
  });

  it('stops a recogniser whose start finishes after the cancel', async () => {
    let ready!: () => void;
    const source = {
      start: vi.fn(() => new Promise<void>((resolve) => (ready = resolve))),
      stop: vi.fn(async () => {}),
      onResult: () => () => {},
      onError: () => () => {},
      onEnd: () => () => {},
    } satisfies DictationSpeechSource;
    const { dictation } = recorder({
      source: () => source,
      transcribe: null,
      requestMicrophone: false,
    });
    const started = dictation.start();
    await vi.waitFor(() => expect(source.start).toHaveBeenCalled());
    dictation.cancel();
    const before = source.stop.mock.calls.length;
    ready();
    await started;
    expect(source.stop.mock.calls.length).toBeGreaterThan(before);
    expect(dictation.state).toBe('idle');
  });

  it('does nothing while idle', () => {
    const { dictation, onCancel } = recorder();
    dictation.cancel({ left: true });
    expect(onCancel).not.toHaveBeenCalled();
    expect(dictation.cutOff).toBe(false);
  });
});

describe('leaving the page while dictating', () => {
  it.each([
    ['the window is hidden', () => show('hidden')],
    ['the page goes away', () => window.dispatchEvent(new Event('pagehide'))],
  ])('stops the microphone when %s, and says so', async (_, leave) => {
    const { dictation, mic, onText } = recorder();
    render(DictationStatus, { props: { dictation } });
    await dictation.start();
    leave();
    expect(mic.cancel).toHaveBeenCalled();
    expect(dictation.state).toBe('idle');
    flushSync();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Recording was stopped because you left. Anything not written down yet was not kept.',
    );
    expect(onText).not.toHaveBeenCalled();
    show('visible');
    await dictation.start();
    flushSync();
    expect(screen.getByRole('status')).not.toHaveTextContent(
      'because you left',
    );
  });

  it('aborts writing down when the window is hidden', async () => {
    const { dictation, signals, answers } = recorder();
    await dictation.start();
    void dictation.stop();
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    show('hidden');
    expect(signals[0].aborted).toBe(true);
  });

  it('never opens the microphone for a hidden window', async () => {
    const { dictation, mic } = recorder();
    show('hidden');
    await dictation.start();
    expect(mic.start).not.toHaveBeenCalled();
    expect(dictation.state).toBe('idle');
  });

  it('stops watching the page once it is done', async () => {
    const { dictation, answers } = recorder();
    await dictation.start();
    const stopped = dictation.stop();
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    answers[0]('done');
    await stopped;
    show('hidden');
    expect(dictation.cutOff).toBe(false);
  });
});
