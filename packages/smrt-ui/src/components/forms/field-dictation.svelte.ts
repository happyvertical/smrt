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
  /** Discard capture on Escape, focus leaving the field, or a draft edit. */
  protectDraft?: boolean;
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
  /** Input and microphone focus region. */
  getFocusRegion?: () => HTMLElement | null;
  /** Current bound value, which can change before the DOM updates. */
  getValue?: () => unknown;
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

type SavedSelection = { start: number; end: number; value: string };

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
  let activeSource: DictationSourceProvider | null | undefined;
  const pendingDispose: Dictation[] = [];
  let cachedUrl: string | null = null;
  let cachedHttpOptions: HttpTranscriberOptions | undefined;
  let cachedHttpTranscriber: DictationTranscribe | null = null;
  let longPressSessionBehavior: DictationLongPressBehavior | null = null;
  let savedSelection: SavedSelection | null = null;

  let revision = $state(0);
  let initialValue: unknown;
  let initialDomValue: string | undefined;
  let sessionSelection: SavedSelection | null = null;
  let inserting = false;
  let cancelPendingHold: (() => boolean) | null = null;
  let pendingDraftMatches: (() => boolean) | null = null;

  function cancelDraft(): boolean {
    const canceledHold = cancelPendingHold?.() ?? false;
    cancelPendingHold = null;
    if (!activeInstance?.active && activeInstance?.state !== 'stopping')
      return canceledHold;
    longPressSessionBehavior = null;
    activeInstance.dispose();
    activeInstance = null;
    revision++;
    return true;
  }

  const options = $derived(normalizeOptions(binding.getProp()));
  const enabled = $derived(options !== null);

  function captureSelection(
    element: HTMLInputElement | HTMLTextAreaElement,
  ): void {
    try {
      const start = element.selectionStart;
      const end = element.selectionEnd;
      if (typeof start === 'number' && typeof end === 'number') {
        savedSelection = { start, end, value: element.value };
      }
    } catch {
      // Input types without selection support leave savedSelection unchanged.
    }
  }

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
      onStartRequest: opts.protectDraft
        ? () => {
            const element = binding.getElement();
            initialValue = binding.getValue?.();
            initialDomValue = element?.value;
            if (element === element?.ownerDocument.activeElement && element)
              captureSelection(element);
            sessionSelection = savedSelection;
          }
        : undefined,
      onText: (text: string) => {
        const element = binding.getElement();
        if (!element || element.disabled || element.readOnly) return;
        const selection = opts.protectDraft ? sessionSelection : savedSelection;
        if (
          opts.protectDraft &&
          (binding.getValue?.() !== initialValue ||
            element.value !== initialDomValue)
        )
          return;
        inserting = true;
        try {
          insertTextAtCursor(
            element,
            text,
            selection?.value === element.value ? selection : null,
          );
          captureSelection(element);
          binding.onValueSync(element.value);
          if (opts.protectDraft) {
            sessionSelection = savedSelection;
            initialValue = binding.getValue?.();
            initialDomValue = element.value;
          }
        } finally {
          inserting = false;
        }
        opts.onText?.(text);
      },
    };
  }

  // Track the field's caret/selection whenever the user interacts with it so
  // clicking the microphone button (which shifts focus) preserves an intentional
  // caret position, including offset 0/0.
  $effect(() => {
    const element = binding.getElement();
    if (!element || !enabled) {
      savedSelection = null;
      return;
    }
    const sync = () => captureSelection(element);
    const events = [
      'focus',
      'blur',
      'keyup',
      'mouseup',
      'select',
      'input',
      'click',
    ] as const;
    for (const type of events) {
      element.addEventListener(type, sync);
    }
    return () => {
      for (const type of events) {
        element.removeEventListener(type, sync);
      }
    };
  });

  // Create synchronously when enabled so SSR and initial hydration share the
  // exact same DOM structure (DictationButton + DictationStatus) without mismatch.
  // Recreate if the resolved speech source provider changes so Dictation never
  // keeps using a stale cached source.
  const instance = $derived.by(() => {
    // A canceled source can deliver late events; the replacement owns a new source.
    void revision;
    if (!options) return null;
    const nextSource =
      options.source === undefined
        ? DEFAULT_BROWSER_SPEECH_SOURCE
        : options.source;
    if (!activeInstance || activeSource !== nextSource) {
      if (activeInstance) {
        pendingDispose.push(activeInstance);
      }
      longPressSessionBehavior = null;
      activeSource = nextSource;
      activeInstance = new Dictation(buildDictationOptions(options));
    }
    return activeInstance;
  });

  // Keep options synchronized and dispose cleanly when disabled or unmounted.
  $effect(() => {
    const current = instance;
    if (pendingDispose.length > 0) {
      for (const old of pendingDispose.splice(0)) {
        old.dispose();
      }
    }
    if (!options) {
      if (activeInstance) {
        activeInstance.dispose();
        activeInstance = null;
      }
      activeSource = undefined;
      longPressSessionBehavior = null;
      return;
    }
    if (current) {
      current.setOptions(buildDictationOptions(options));
    }
  });

  // Clear gesture ownership if its session ends before pointer release.
  $effect(() => {
    if (longPressSessionBehavior !== null && !instance?.active) {
      longPressSessionBehavior = null;
    }
  });

  // Stop active dictation if the field becomes disabled/read-only, or if
  // hold-to-speak is disabled while a release-to-stop gesture owns the session.
  $effect(() => {
    const disabled = binding.isDisabled();
    const holdDisabled = !options || options.holdToSpeak === false || disabled;
    if (disabled && activeInstance?.active) {
      longPressSessionBehavior = null;
      void activeInstance.stop();
    } else if (
      holdDisabled &&
      longPressSessionBehavior !== null &&
      activeInstance?.active
    ) {
      const startedBehavior = longPressSessionBehavior;
      longPressSessionBehavior = null;
      if (startedBehavior === 'release-to-stop') {
        void activeInstance.stop();
      }
    }
  });

  $effect(() => {
    const region = binding.getFocusRegion?.();
    const element = binding.getElement();
    const win = region?.ownerDocument.defaultView;
    if (!options?.protectDraft || !region || !element || !win) return;

    const onEdit = () => {
      if (!inserting) cancelDraft();
    };
    const onFocusOut = (event: FocusEvent) => {
      if (!region.contains(event.relatedTarget as Node | null)) cancelDraft();
    };
    const onExit = () => cancelDraft();
    region.addEventListener('focusout', onFocusOut);
    element.addEventListener('input', onEdit);
    win.addEventListener('blur', onExit);
    win.addEventListener('pagehide', onExit);
    return () => {
      region.removeEventListener('focusout', onFocusOut);
      element.removeEventListener('input', onEdit);
      win.removeEventListener('blur', onExit);
      win.removeEventListener('pagehide', onExit);
    };
  });

  // Final cleanup on component unmount.
  $effect(() => {
    return () => {
      longPressSessionBehavior = null;
      for (const old of pendingDispose.splice(0)) {
        old.dispose();
      }
      activeInstance?.dispose();
      activeInstance = null;
      activeSource = undefined;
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
      onPressStart: (_press, cancel) => {
        if (opts?.protectDraft) {
          cancelPendingHold = cancel;
          const element = binding.getElement();
          const domValue = element?.value;
          const boundValue = binding.getValue?.();
          pendingDraftMatches = () =>
            element === binding.getElement() &&
            element?.value === domValue &&
            binding.getValue?.() === boundValue;
        }
        primeReadyBeep();
      },
      onCancel: () => {
        cancelPendingHold = null;
        pendingDraftMatches = null;
      },
      // Claim the press (and swallow its click) only when a hold can really
      // start dictation: not while a session is stopping or writing down.
      canClaim: () =>
        (!opts?.protectDraft || Boolean(pendingDraftMatches?.())) &&
        Boolean(activeInstance?.canStart) &&
        !binding.isDisabled(),
      onLongPress: () => {
        cancelPendingHold = null;
        pendingDraftMatches = null;
        if (!activeInstance?.canStart || binding.isDisabled()) return;
        longPressSessionBehavior = behavior;
        void activeInstance.start();
      },
      preventContextMenu: opts?.protectDraft,
      onInterrupted: opts?.protectDraft
        ? () => {
            if (longPressSessionBehavior !== null) cancelDraft();
          }
        : undefined,
      onRelease: () => {
        if (!activeInstance) return;
        void activeInstance.unlock();
        if (longPressSessionBehavior !== null) {
          const startedBehavior = longPressSessionBehavior;
          longPressSessionBehavior = null;
          if (startedBehavior === 'release-to-stop' && activeInstance.active) {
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
      if (event.key !== 'Escape') return false;
      if (options?.protectDraft) {
        if (!cancelDraft()) return false;
      } else {
        if (!activeInstance?.active) return false;
        longPressSessionBehavior = null;
        void activeInstance.stop();
      }
      event.preventDefault();
      event.stopPropagation();
      return true;
    },
    dispose() {
      longPressSessionBehavior = null;
      activeInstance?.dispose();
      activeInstance = null;
    },
  };
}
