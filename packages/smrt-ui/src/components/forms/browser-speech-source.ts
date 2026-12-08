/**
 * Provider-free Web Speech API source for `Dictation`.
 *
 * Uses the browser's built-in `SpeechRecognition` / `webkitSpeechRecognition`
 * with zero backend and zero model download in Chrome, Edge, and Safari.
 * SSR-safe: never touches `window` until invoked in the browser. When the
 * browser lacks Web Speech (such as Firefox), resolving the source throws a
 * `DictationError('unsupported', ...)` so `Dictation` can automatically fall
 * back to `MediaRecorder` + `transcribe` when configured.
 */
import { DictationError } from './audio-capture.js';
import type {
  DictationSourceProvider,
  DictationSpeechResult,
  DictationSpeechSource,
  DictationStartOptions,
} from './dictation.svelte.js';

interface BrowserSpeechRecognitionAlternative {
  readonly transcript: string;
}

interface BrowserSpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: BrowserSpeechRecognitionAlternative | undefined;
}

interface BrowserSpeechRecognitionResultList {
  readonly length: number;
  readonly [index: number]: BrowserSpeechRecognitionResult | undefined;
}

interface BrowserSpeechRecognitionEvent {
  readonly resultIndex: number;
  readonly results: BrowserSpeechRecognitionResultList;
}

interface BrowserSpeechRecognitionErrorEvent {
  readonly error: string;
  readonly message?: string;
}

interface BrowserSpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognitionInstance;

interface BrowserSpeechWindow {
  SpeechRecognition?: BrowserSpeechRecognitionCtor;
  webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
}

/** Options for `createBrowserSpeechSource`. */
export interface BrowserSpeechSourceOptions {
  /** Default BCP-47 language when `start()` does not pass one. Default `'en-US'`. */
  defaultLanguage?: string;
}

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as BrowserSpeechWindow;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

/**
 * Whether the current runtime exposes the Web Speech API
 * (`SpeechRecognition` or `webkitSpeechRecognition`). Always `false` in SSR.
 */
export function isBrowserSpeechSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

/**
 * Creates a lazy `DictationSourceProvider` backed by the browser's built-in
 * Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`).
 */
export function createBrowserSpeechSource(
  options: BrowserSpeechSourceOptions = {},
): DictationSourceProvider {
  const defaultLanguage = options.defaultLanguage ?? 'en-US';

  return (): DictationSpeechSource => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      throw new DictationError(
        'unsupported',
        'Web Speech API (SpeechRecognition) is not available in this browser',
        'unsupported',
      );
    }

    const recognition = new Ctor();
    let listening = false;
    let starting = false;
    let stopRequested = false;

    const resultListeners = new Set<(result: DictationSpeechResult) => void>();
    const errorListeners = new Set<(error: Error) => void>();
    const startListeners = new Set<() => void>();
    const endListeners = new Set<() => void>();

    recognition.onstart = () => {
      starting = false;
      if (stopRequested) {
        stopRequested = false;
        listening = false;
        recognition.abort();
        return;
      }
      listening = true;
      for (const cb of startListeners) cb();
    };

    recognition.onend = () => {
      starting = false;
      stopRequested = false;
      listening = false;
      for (const cb of endListeners) cb();
    };

    recognition.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result?.[0]?.transcript ?? '';
        if (!result) continue;
        const payload: DictationSpeechResult = {
          text: transcript,
          isFinal: Boolean(result.isFinal),
        };
        for (const cb of resultListeners) cb(payload);
      }
    };

    recognition.onerror = (event) => {
      starting = false;
      const code = event.error || 'unknown';
      const error = Object.assign(
        new Error(event.message || `Speech recognition error: ${code}`),
        { speechError: code },
      );
      for (const cb of errorListeners) cb(error);
    };

    return {
      async start(startOptions?: DictationStartOptions): Promise<void> {
        if (listening || starting) return;
        stopRequested = false;
        starting = true;
        recognition.lang = startOptions?.language || defaultLanguage;
        recognition.continuous = startOptions?.continuous ?? true;
        recognition.interimResults = startOptions?.interimResults ?? true;
        try {
          recognition.start();
        } catch (error) {
          starting = false;
          throw error;
        }
      },
      async stop(): Promise<void> {
        if (listening) {
          stopRequested = false;
          recognition.stop();
        } else if (starting) {
          stopRequested = true;
          starting = false;
          recognition.abort();
        }
      },
      onResult(callback) {
        resultListeners.add(callback);
        return () => resultListeners.delete(callback);
      },
      onError(callback) {
        errorListeners.add(callback);
        return () => errorListeners.delete(callback);
      },
      onStart(callback) {
        startListeners.add(callback);
        return () => startListeners.delete(callback);
      },
      onEnd(callback) {
        endListeners.add(callback);
        return () => endListeners.delete(callback);
      },
    };
  };
}
