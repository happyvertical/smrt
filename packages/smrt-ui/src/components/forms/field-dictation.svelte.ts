/**
 * Shared dictation integration for `<Input>` and `<Textarea>`.
 *
 * Composes `Dictation`, `longPress`, `insertTextAtCursor`,
 * `createBrowserSpeechSource`, and `createHttpTranscriber` into a reusable,
 * SSR-safe controller that both text field primitives mount only when the
 * consumer opts in via the `dictation` prop.
 */
import type { DictationAudioCaptureFactory } from './audio-capture.js';
import { createBrowserSpeechSource } from './browser-speech-source.js';
import {
  Dictation,
  type DictationLogEvent,
  type DictationOptions,
  type DictationSourceProvider,
} from './dictation.svelte.js';
import {
  createHttpTranscriber,
  type DictationTranscribe,
  type HttpTranscriberOptions,
} from './dictation-transcribe.js';
import { insertTextAtCursor } from './insert-text.js';
import {
  LONG_PRESS_DEFAULT_DELAY_MS,
  LONG_PRESS_DEFAULT_MOVE_TOLERANCE_PX,
  type LongPressOptions,
} from './long-press.js';
import { primeReadyBeep } from './ready-beep.js';

/**
 * How a long press on a text field controls dictation:
 * - `'release-to-stop'` (default): push-and-hold; holding starts listening and
 *   releasing stops it (or finishes recording & transcribes).
 * - `'hold-to-start'`: holding starts listening and it stays on after release
 *   until stopped via the microphone button, Escape, or silence.
 */
export type DictationLongPressBehavior = 'release-to-stop' | 'hold-to-start';

/** Configuration for first-class opt-in dictation on `<Input>` and `<Textarea>`. */
export interface DictationFieldOptions {
  /**
   * Custom speech source provider (for example `createSttDictationSource()` from
   * `@happyvertical/smrt-svelte/browser-ai`). Omit to use the browser's built-in
   * Web Speech API (`createBrowserSpeechSource()`); pass `null` to skip Web
   * Speech and always use the `transcribe` / `transcribeUrl` recording fallback.
   */
  source?: DictationSourceProvider | null;
  /**
   * Recording fallback transcriber for browsers without Web Speech (Firefox) or
   * where Web Speech is blocked (Brave). Takes precedence over `transcribeUrl`.
   */
  transcribe?: DictationTranscribe | null;
  /**
   * Convenience endpoint URL wrapped with `createHttpTranscriber()`. Ignored
   * when `transcribe` is explicitly provided.
   */
  transcribeUrl?: string | URL;
  /** Extra options forwarded to `createHttpTranscriber()` when `transcribeUrl` is set. */
  transcribeHttpOptions?: HttpTranscriberOptions;
  /** BCP-47 language tag (default: `<html lang>` or `'en-US'`). */
  language?: string;
  /**
   * Enable hold-to-speak on the field via `use:longPress`. Default `true`.
   * Preserves the 10px move tolerance so drag-to-select still works.
   */
  holdToSpeak?: boolean;
  /** Behavior of hold-to-speak when the pointer is released. Default `'release-to-stop'`. */
  longPressBehavior?: DictationLongPressBehavior;
  /** Hold duration in ms before dictation starts. Default 500. */
  longPressDelay?: number;
  /** Pointer movement tolerance in px before a press becomes a drag. Default 10. */
  longPressMoveTolerance?: number;
  /** Ready beep: `true` (default), `false` to mute, or a custom player. */
  beep?: boolean | (() => Promise<boolean> | boolean);
  /** Ask for microphone permission before starting recognition. Default `true`. */
  requestMicrophone?: boolean;
  /** Early-end detection threshold in ms. Default 1000 (`0` disables). */
  earlyEndMs?: number;
  /** How long to wait for stop confirmation in ms. Default 1500. */
  stopTimeoutMs?: number;
  /** Longest recording in ms for the fallback recorder. Default 120000. */
  maxDurationMs?: number;
  /** Largest recording in bytes for the fallback recorder. Default 10 MB. */
  maxBytes?: number;
  /** Transcription request timeout in ms. Default 60000. */
  transcribeTimeoutMs?: number;
  /** Custom audio capture factory (for hosts and tests). */
  capture?: DictationAudioCaptureFactory;
  /** Diagnostic logger for dictation errors and fallbacks. */
  log?: (event: DictationLogEvent) => void;
  /** Accessible label for the microphone button when idle. */
  buttonLabel?: string;
  /** Accessible label for the microphone button while listening. */
  stopLabel?: string;
  /** Tooltip / title for the microphone button. */
  buttonTitle?: string;
  /** Whether to render the inline `<DictationButton>`. Default `true`. */
  showButton?: boolean;
  /** Whether to render `<DictationStatus>` below the field. Default `true`. */
  showStatus?: boolean;
  /** Called with each finalised phrase after it has been inserted into the field. */
  onText?: (text: string) => void;
  /** Called with interim (in-progress) speech text. */
  onInterim?: (text: string) => void;
}

/** Prop value accepted by `<Input dictation={...}>` and `<Textarea dictation={...}>`. */
export type DictationFieldProp = boolean | DictationFieldOptions;

/** Internal configuration passed by `<Input>` and `<Textarea>` to `createFieldDictation`. */
export interface FieldDictationBinding {
  /** Reactive getter for the component's `dictation` prop. */
  getProp: () => DictationFieldProp | undefined;
  /** Reactive getter for the underlying native input/textarea element. */
  getElement: () => HTMLInputElement | HTMLTextAreaElement | null;
  /** Reactive getter for whether the field is disabled or read-only. */
  isDisabled: () => boolean;
  /** Syncs the component's bindable `value` after inserting text into the DOM element. */
  onValueSync: (nextValue: string) => void;
}

/** Reactive handle returned by `createFieldDictation`. */
export interface FieldDictationController {
  /** Whether dictation is enabled for this field. */
  readonly enabled: boolean;
  /** Resolved options object when enabled, or `null` when disabled. */
  readonly options: DictationFieldOptions | null;
  /** Active `Dictation` state machine instance when enabled, or `null`. */
  readonly instance: Dictation | null;
  /** Whether to render `<DictationButton>`. */
  readonly showButton: boolean;
  /** Whether to render `<DictationStatus>`. */
  readonly showStatus: boolean;
  /** Options to pass to `use:longPress` on the native field element. */
  readonly longPressOptions: LongPressOptions;
  /**
   * Coordinates Escape while dictating: stops active dictation and prevents
   * bubbling (so parent modals do not close). Returns `true` when consumed.
   */
  handleEscape(event: KeyboardEvent): boolean;
  /** Disposes the active `Dictation` instance, if any. */
  dispose(): void;
}

const DEFAULT_BROWSER_SPEECH_SOURCE = createBrowserSpeechSource();

function normalizeOptions(
  prop: DictationFieldProp | undefined,
): DictationFieldOptions | null {
  if (!prop) return null;
  return prop === true ? {} : prop;
}

/**
 * Creates a Svelte 5 runes controller that wires `Dictation`, `longPress`,
 * `insertTextAtCursor`, Escape handling, and lifecycle cleanup for `<Input>`
 * and `<Textarea>`.
 */
export function createFieldDictation(
  binding: FieldDictationBinding,
): FieldDictationController {
  let activeInstance: Dictation | null = null;
  let cachedUrl: string | null = null;
  let cachedHttpOptions: HttpTranscriberOptions | undefined;
  let cachedHttpTranscriber: DictationTranscribe | null = null;
  let startedByLongPress = false;

  const options = $derived(normalizeOptions(binding.getProp()));
  const enabled = $derived(options !== null);

  function resolveTranscribe(
    opts: DictationFieldOptions,
  ): DictationTranscribe | null {
    if (opts.transcribe !== undefined) {
      return opts.transcribe;
    }
    if (opts.transcribeUrl !== undefined) {
      const urlKey = String(opts.transcribeUrl);
      if (
        !cachedHttpTranscriber ||
        cachedUrl !== urlKey ||
        cachedHttpOptions !== opts.transcribeHttpOptions
      ) {
        cachedUrl = urlKey;
        cachedHttpOptions = opts.transcribeHttpOptions;
        cachedHttpTranscriber = createHttpTranscriber(
          opts.transcribeUrl,
          opts.transcribeHttpOptions,
        );
      }
      return cachedHttpTranscriber;
    }
    return null;
  }

  function buildDictationOptions(
    opts: DictationFieldOptions,
  ): DictationOptions {
    return {
      source:
        opts.source === undefined ? DEFAULT_BROWSER_SPEECH_SOURCE : opts.source,
      transcribe: resolveTranscribe(opts),
      language: opts.language,
      beep: opts.beep,
      requestMicrophone: opts.requestMicrophone,
      earlyEndMs: opts.earlyEndMs,
      stopTimeoutMs: opts.stopTimeoutMs,
      maxDurationMs: opts.maxDurationMs,
      maxBytes: opts.maxBytes,
      transcribeTimeoutMs: opts.transcribeTimeoutMs,
      capture: opts.capture,
      log: opts.log,
      onInterim: opts.onInterim,
      onText: (text: string) => {
        const element = binding.getElement();
        if (element && !element.disabled && !element.readOnly) {
          insertTextAtCursor(element, text);
          binding.onValueSync(element.value);
        }
        opts.onText?.(text);
      },
    };
  }

  // Create synchronously when enabled so SSR and initial hydration share the
  // exact same DOM structure (DictationButton + DictationStatus) without mismatch.
  const instance = $derived.by(() => {
    if (!options) return null;
    if (!activeInstance) {
      activeInstance = new Dictation(buildDictationOptions(options));
    }
    return activeInstance;
  });

  // Keep options synchronized and dispose cleanly when disabled or unmounted.
  $effect(() => {
    if (!options) {
      if (activeInstance) {
        activeInstance.dispose();
        activeInstance = null;
      }
      startedByLongPress = false;
      return;
    }
    if (activeInstance) {
      activeInstance.setOptions(buildDictationOptions(options));
    }
  });

  // Stop active dictation if the field becomes disabled or read-only.
  $effect(() => {
    if (binding.isDisabled() && activeInstance?.active) {
      startedByLongPress = false;
      void activeInstance.stop();
    }
  });

  // Final cleanup on component unmount.
  $effect(() => {
    return () => {
      startedByLongPress = false;
      activeInstance?.dispose();
      activeInstance = null;
    };
  });

  const longPressOptions = $derived.by<LongPressOptions>(() => {
    const opts = options;
    const holdDisabled =
      !opts || opts.holdToSpeak === false || binding.isDisabled();
    const behavior: DictationLongPressBehavior =
      opts?.longPressBehavior ?? 'release-to-stop';

    return {
      delay: opts?.longPressDelay ?? LONG_PRESS_DEFAULT_DELAY_MS,
      moveTolerance:
        opts?.longPressMoveTolerance ?? LONG_PRESS_DEFAULT_MOVE_TOLERANCE_PX,
      disabled: holdDisabled,
      onPressStart: () => {
        primeReadyBeep();
      },
      onLongPress: () => {
        if (!activeInstance || binding.isDisabled()) return;
        if (!activeInstance.active) {
          startedByLongPress = true;
          void activeInstance.start();
        }
      },
      onRelease: () => {
        if (!activeInstance) return;
        void activeInstance.unlock();
        if (startedByLongPress) {
          startedByLongPress = false;
          if (behavior === 'release-to-stop' && activeInstance.active) {
            void activeInstance.stop();
          }
        }
      },
    };
  });

  return {
    get enabled() {
      return enabled;
    },
    get options() {
      return options;
    },
    get instance() {
      return instance;
    },
    get showButton() {
      return enabled && options?.showButton !== false;
    },
    get showStatus() {
      return enabled && options?.showStatus !== false;
    },
    get longPressOptions() {
      return longPressOptions;
    },
    handleEscape(event: KeyboardEvent): boolean {
      if (event.key !== 'Escape' || !activeInstance?.active) {
        return false;
      }
      event.preventDefault();
      event.stopPropagation();
      startedByLongPress = false;
      void activeInstance.stop();
      return true;
    },
    dispose() {
      startedByLongPress = false;
      activeInstance?.dispose();
      activeInstance = null;
    },
  };
}
