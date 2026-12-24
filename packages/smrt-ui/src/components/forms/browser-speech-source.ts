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
  processLocally?: boolean;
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

interface BrowserSpeechRecognitionCtor {
  new (): BrowserSpeechRecognitionInstance;
  available?(options: LocalSpeechOptions): Promise<string>;
  install?(options: LocalSpeechOptions): Promise<boolean>;
}

interface LocalSpeechOptions {
  langs: string[];
  processLocally: true;
}

export type BrowserLocalSpeechStatus =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable';

interface BrowserSpeechWindow {
  SpeechRecognition?: BrowserSpeechRecognitionCtor;
  webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
}

/** Options for `createBrowserSpeechSource`. */
export interface BrowserSpeechSourceOptions {
  /** Default BCP-47 language when `start()` does not pass one. Default `'en-US'`. */
  defaultLanguage?: string;
  /** Require on-device processing. A language pack must already be available. */
  localOnly?: boolean;
}

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as BrowserSpeechWindow;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function localOptions(language: string): LocalSpeechOptions {
  return { langs: [language], processLocally: true };
}

/**
 * Automated browsers (`navigator.webdriver`) are never asked about on-device
 * speech. Headless Chromium advertises `SpeechRecognition.available()` but has
 * no on-device speech service behind it: the call itself terminates the
 * renderer ("No binder found for interface
 * media.mojom.OnDeviceSpeechRecognition"). Nothing feature-detectable
 * distinguishes that build, and an automated browser has no owner to dictate.
 */
function automatedBrowser(): boolean {
  return typeof navigator !== 'undefined' && navigator.webdriver === true;
}

/**
 * Android's WebView is the same case: it advertises the API, has no speech
 * service behind it, and asking ends the page's process. Its user agent always
 * carries `; wv)`.
 */
function androidWebView(): boolean {
  return (
    typeof navigator !== 'undefined' && /; wv\)/.test(navigator.userAgent ?? '')
  );
}

/** Asking this browser about on-device speech would end the page. */
const cannotAsk = () => automatedBrowser() || androidWebView();

async function localStatus(
  Ctor: BrowserSpeechRecognitionCtor | null,
  language: string,
): Promise<BrowserLocalSpeechStatus> {
  if (cannotAsk()) return 'unavailable';
  try {
    switch (await Ctor?.available?.(localOptions(language))) {
      case 'available':
        return 'available';
      case 'downloading':
        return 'downloading';
      case 'downloadable':
        // Do not advertise an install action if the browser has no installer.
        return Ctor?.install ? 'downloadable' : 'unavailable';
    }
  } catch {
    // Browser policy can deny availability queries.
  }
  return 'unavailable';
}

/** Check on-device availability without requesting a mic or downloading a pack. */
export async function browserLocalSpeechStatus(
  language: string,
): Promise<BrowserLocalSpeechStatus> {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor?.available || cannotAsk()) return 'unavailable';
  try {
    const recognition = new Ctor();
    if (!enableLocalProcessing(recognition)) return 'unavailable';
  } catch {
    return 'unavailable';
  }
  return localStatus(Ctor, language);
}

/** Install a downloadable language pack after an explicit user action. */
export async function installBrowserLocalSpeech(
  language: string,
): Promise<boolean> {
  const Ctor = getSpeechRecognitionCtor();
  if ((await browserLocalSpeechStatus(language)) !== 'downloadable')
    return false;
  try {
    return (await Ctor?.install?.(localOptions(language))) === true;
  } catch {
    return false;
  }
}

function enableLocalProcessing(
  recognition: BrowserSpeechRecognitionInstance,
): boolean {
  if (!('processLocally' in recognition)) return false;
  recognition.processLocally = true;
  return recognition.processLocally === true;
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
    let checking = false;
    let generation = 0;
    let commit = false;
    let finalParts: string[] = [];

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
      const finalText = finalParts.join(' ').trim();
      finalParts = [];
      if (commit && finalText) {
        for (const cb of resultListeners)
          cb({ text: finalText, isFinal: true });
      }
      commit = false;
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
        if (options.localOnly && payload.isFinal) finalParts.push(transcript);
        else for (const cb of resultListeners) cb(payload);
      }
    };

    recognition.onerror = (event) => {
      starting = false;
      commit = false;
      finalParts = [];
      const code = event.error || 'unknown';
      const error = Object.assign(
        new Error(event.message || `Speech recognition error: ${code}`),
        { speechError: code },
      );
      for (const cb of errorListeners) cb(error);
    };

    return {
      async start(startOptions?: DictationStartOptions): Promise<void> {
        if (listening || starting || checking) return;
        const language = startOptions?.language || defaultLanguage;
        if (options.localOnly) {
          const run = ++generation;
          checking = true;
          const status = await localStatus(Ctor, language);
          if (run !== generation) return;
          checking = false;
          if (status !== 'available' || !enableLocalProcessing(recognition)) {
            throw new DictationError(
              'unsupported',
              'On-device speech is unavailable',
              'unsupported',
            );
          }
        }
        stopRequested = false;
        commit = false;
        finalParts = [];
        starting = true;
        recognition.lang = language;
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
        if (checking) {
          generation++;
          checking = false;
          for (const cb of endListeners) cb();
        } else if (listening) {
          stopRequested = false;
          commit = Boolean(options.localOnly);
          recognition.stop();
        } else if (starting) {
          stopRequested = true;
          starting = false;
          recognition.abort();
        }
      },
      async abort(): Promise<void> {
        generation++;
        checking = false;
        commit = false;
        finalParts = [];
        stopRequested = true;
        if (starting || listening) recognition.abort();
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
