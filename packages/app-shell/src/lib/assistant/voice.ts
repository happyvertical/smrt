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
  const preference = `smrt-app-shell:speak-replies:${ownerId}`;
  let enabled = false;
  try {
    enabled = storage?.getItem(preference) === '1';
  } catch {
    // Private browser sessions may block storage.
  }

  const synthesis = browser.speechSynthesis;
  const Utterance = browser.SpeechSynthesisUtterance;
  const Recognition = isAndroidWebView(browser)
    ? undefined
    : [browser.SpeechRecognition, browser.webkitSpeechRecognition].find(
        localRecognition,
      );
  let dictation: ControlState = 'unavailable';
  let dictationReason = initialVoiceState.dictationReason;
  let recognition: LocalRecognition | undefined;
  let utterance: SpeechSynthesisUtterance | undefined;
  let disposed = false;
  let generation = 0;

  function localVoice() {
    if (!Utterance || !synthesis) return;
    const local = synthesis
      .getVoices()
      .filter((voice) => voice.localService === true);
    const lang = language.toLowerCase();
    const base = lang.split('-')[0];
    const matching = local.filter(
      (voice) => voice.lang.toLowerCase().split('-')[0] === base,
    );
    return (
      matching.find((voice) => voice.lang.toLowerCase() === lang) ??
      matching.find((voice) => voice.default) ??
      matching[0]
    );
  }

  function publish() {
    if (disposed) return;
    update({
      playback: localVoice() ? (enabled ? 'on' : 'off') : 'unavailable',
      dictation,
      dictationReason,
    });
  }

  function stopPlayback() {
    generation += 1;
    if (!utterance) return;
    utterance = undefined;
    synthesis.cancel();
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

  function cancel() {
    stopPlayback();
    stopDictation();
  }

  function togglePlayback() {
    if (disposed || !localVoice()) return;
    enabled = !enabled;
    if (!enabled) stopPlayback();
    try {
      storage?.setItem(preference, enabled ? '1' : '0');
    } catch {
      // The in-memory choice is still effective for this session.
    }
    publish();
  }

  function beginReply() {
    if (disposed || !enabled || !localVoice()) return;
    const token = generation;
    return (text: string) => {
      if (disposed || !enabled || token !== generation || !text.trim()) return;
      const voice = localVoice();
      if (!voice || !Utterance) return;
      stopPlayback();
      const reply = new Utterance(text);
      reply.lang = voice.lang;
      reply.voice = voice;
      const finished = () => {
        if (utterance === reply) utterance = undefined;
      };
      reply.onend = finished;
      reply.onerror = finished;
      utterance = reply;
      try {
        synthesis.speak(reply);
      } catch {
        finished();
      }
    };
  }

  async function probeDictation() {
    if (!Recognition?.available) {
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
      stopPlayback();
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

  synthesis?.addEventListener('voiceschanged', publish);
  publish();
  void probeDictation();
  return {
    beginReply,
    cancel,
    toggleDictation,
    togglePlayback,
    destroy() {
      disposed = true;
      synthesis?.removeEventListener('voiceschanged', publish);
      cancel();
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
