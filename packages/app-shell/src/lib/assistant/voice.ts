import { createReplyPlayback } from '@happyvertical/smrt-ui/utils/reply-playback.js';
import type { TurnEvent } from './events.js';

type ControlState = 'off' | 'on' | 'unavailable';
export type VoiceState = {
  playback: ControlState;
  dictation: ControlState;
  dictationReason:
    | 'browser'
    | 'language'
    | 'pack'
    | 'permission'
    | 'capture'
    | 'page';
};
export const initialVoiceState: VoiceState = {
  playback: 'unavailable',
  dictation: 'unavailable',
  dictationReason: 'language',
};

interface LocalRecognition {
  processLocally: boolean;
  lang: string;
  onresult:
    | ((event: {
        results: ArrayLike<ArrayLike<{ transcript: string }>>;
      }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}
interface RecognitionConstructor {
  new (): LocalRecognition;
  available?(options: {
    langs: string[];
    processLocally: true;
    quality: 'dictation';
  }): Promise<string>;
}
type VoiceBrowser = Pick<Window, 'speechSynthesis'> & {
  SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
  SpeechRecognition?: unknown;
  webkitSpeechRecognition?: unknown;
  navigator?: { userAgent: string };
};

/**
 * Android's WebView offers the on-device recognition API without anything
 * behind it, and ends the page's process when the API is asked what is
 * available. Its user agent carries `; wv)`.
 */
function isAndroidWebView(browser: VoiceBrowser): boolean {
  return /; wv\)/.test(browser.navigator?.userAgent ?? '');
}

function localRecognition(input: unknown): input is RecognitionConstructor {
  // A browser may ship the recognition constructor without local capability.
  if (typeof input !== 'function' || !input.prototype) return false;
  return (
    'processLocally' in input.prototype &&
    'available' in input &&
    typeof input.available === 'function'
  );
}

export function createAssistantVoice(
  browser: VoiceBrowser,
  language: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined,
  ownerId: string,
  update: (state: VoiceState) => void,
  insertDraft: (text: string) => void,
) {
  const playback = createReplyPlayback({
    browser,
    language,
    storage,
    preference: `smrt-app-shell:speak-replies:${ownerId}`,
    onchange: () => publish(),
  });
  const Recognition = isAndroidWebView(browser)
    ? undefined
    : [browser.SpeechRecognition, browser.webkitSpeechRecognition].find(
        localRecognition,
      );
  let dictation: ControlState = 'unavailable';
  let dictationReason = initialVoiceState.dictationReason;
  let recognition: LocalRecognition | undefined;
  let disposed = false;

  function publish() {
    if (disposed) return;
    update({
      playback: playback.status,
      dictation,
      dictationReason,
    });
  }

  function stopDictation() {
    if (!recognition) return;
    const active = recognition;
    recognition = undefined;
    dictation = 'off';
    try {
      active.abort();
    } catch {
      // The browser may have already ended capture.
    }
    publish();
  }

  /** A microphone must not stay on where nobody can see that it is. */
  function pageChanged() {
    if (document.visibilityState === 'hidden') stopDictation();
  }
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    document.addEventListener('visibilitychange', pageChanged);
    window.addEventListener('pagehide', stopDictation);
  }

  function cancel() {
    playback.stop();
    stopDictation();
  }

  async function probeDictation() {
    // Headless Chromium's available() has no on-device service behind it and
    // terminates the renderer, so an automated browser is never probed.
    if (!Recognition?.available || navigator.webdriver === true) {
      dictationReason = 'browser';
      publish();
      return;
    }
    try {
      const result = await Recognition.available({
        langs: [language],
        processLocally: true,
        quality: 'dictation',
      });
      if (disposed) return;
      if (result === 'available') dictation = 'off';
      else if (result === 'downloadable' || result === 'downloading')
        dictationReason = 'pack';
    } catch (error) {
      if (
        error instanceof Error &&
        ['NotAllowedError', 'SecurityError'].includes(error.name)
      )
        dictationReason = 'page';
    }
    publish();
  }

  function toggleDictation() {
    if (disposed || !Recognition || dictation === 'unavailable') return;
    if (recognition) {
      stopDictation();
      return;
    }
    let active: LocalRecognition;
    try {
      active = new Recognition();
      if (!('processLocally' in active))
        throw new Error('On-device speech recognition unavailable');
      active.processLocally = true;
      if (active.processLocally !== true)
        throw new Error('On-device speech recognition unavailable');
      active.lang = language;
      active.onresult = ({ results }) => {
        if (recognition !== active) return;
        const text = results[0]?.[0]?.transcript?.trim();
        if (text) insertDraft(text);
      };
      active.onend = () => {
        if (recognition !== active) return;
        recognition = undefined;
        dictation = 'off';
        publish();
      };
      active.onerror = ({ error }) => {
        if (recognition !== active) return;
        recognition = undefined;
        switch (error) {
          case 'not-allowed':
          case 'service-not-allowed':
            dictationReason = 'permission';
            break;
          case 'audio-capture':
            dictationReason = 'capture';
            break;
          case 'language-not-supported':
            dictationReason = 'language';
            break;
          default:
            dictation = 'off';
            publish();
            return;
        }
        dictation = 'unavailable';
        publish();
      };
      recognition = active;
      playback.stop();
      dictation = 'on';
      active.start();
    } catch (error) {
      recognition = undefined;
      dictation = 'unavailable';
      dictationReason =
        error instanceof Error && error.name === 'NotAllowedError'
          ? 'permission'
          : 'capture';
    }
    publish();
  }

  playback.connect();
  publish();
  void probeDictation();
  return {
    beginReply: playback.beginReply,
    cancel,
    toggleDictation,
    togglePlayback: playback.toggle,
    destroy() {
      disposed = true;
      if (typeof document !== 'undefined' && typeof window !== 'undefined') {
        document.removeEventListener('visibilitychange', pageChanged);
        window.removeEventListener('pagehide', stopDictation);
      }
      stopDictation();
      playback.destroy();
    },
  };
}

/** Only the final public text of a successful live turn is eligible for audio. */
export function collectVoiceReply(speak: (text: string) => void) {
  let text = '';
  let complete = false;
  let failed = false;
  return {
    event(event: TurnEvent) {
      complete = event.type === 'done' && event.stop === 'complete';
      if (event.type === 'text') text += event.delta;
      if (event.type === 'tool_call' || event.type === 'tool_result') text = '';
      if (event.type === 'error') failed = true;
    },
    finish() {
      if (complete && !failed && text.trim()) speak(text);
      complete = false;
    },
  };
}
