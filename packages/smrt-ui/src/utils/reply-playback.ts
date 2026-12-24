/**
 * Reads an assistant's replies aloud with a voice installed on this computer.
 *
 * Only a voice the browser marks `localService` is ever used. With none for
 * the page's language playback is `unavailable`, so a host never offers a
 * voice that would send the reply to a network service. Nothing touches the
 * browser's speech API until `connect()`, which lets a host wait for the
 * person's first interaction.
 */

/** `unavailable`: no installed voice for this language (or not connected). */
export type ReplyPlaybackStatus = 'off' | 'on' | 'unavailable';

/** The browser globals playback needs; a page passes `window`. */
export interface ReplyPlaybackBrowser {
  speechSynthesis?: SpeechSynthesis;
  SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
}

export interface ReplyPlaybackOptions {
  browser: ReplyPlaybackBrowser;
  /** BCP-47 language of the replies; only a voice for it is used. */
  language: string;
  /** Where the choice is remembered. Without it, it lasts for this page. */
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  /** Storage key of the choice. It is off until the person turns it on. */
  preference: string;
  /** Called after the status, or whether a reply is being read, changed. */
  onchange?: () => void;
}

export interface ReplyPlayback {
  readonly status: ReplyPlaybackStatus;
  /** A reply is being read aloud now. */
  readonly speaking: boolean;
  /** Start using the browser's voices. Makes no sound; later calls do nothing. */
  connect(): void;
  toggle(): void;
  /** Stop reading, and drop any reply still on its way. */
  stop(): void;
  /**
   * Call when a message is sent. The returned function reads the reply, unless
   * `stop()` was called in between. `undefined` while it is turned off. The
   * voice is looked up when the reply arrives: browsers list voices late.
   */
  beginReply(): ((text: string) => void) | undefined;
  destroy(): void;
}

export function createReplyPlayback(
  options: ReplyPlaybackOptions,
): ReplyPlayback {
  const { browser, language, storage, preference } = options;
  let enabled = false;
  try {
    enabled = storage?.getItem(preference) === '1';
  } catch {
    // Private browser sessions may block storage.
  }
  let synthesis: SpeechSynthesis | undefined;
  let utterance: SpeechSynthesisUtterance | undefined;
  let disposed = false;
  let generation = 0;

  function localVoice(): SpeechSynthesisVoice | undefined {
    if (!browser.SpeechSynthesisUtterance || !synthesis) return undefined;
    const lang = language.toLowerCase();
    const base = lang.split('-')[0];
    const matching = synthesis
      .getVoices()
      .filter(
        (voice) =>
          voice.localService === true &&
          voice.lang.toLowerCase().split(/[-_]/)[0] === base,
      );
    // The voice the person set as their system default comes first: the list
    // is alphabetical, and its first entry can be a novelty voice.
    const exact = matching.filter((voice) => voice.lang.toLowerCase() === lang);
    return (
      exact.find((voice) => voice.default) ??
      matching.find((voice) => voice.default) ??
      exact[0] ??
      matching[0]
    );
  }

  function changed() {
    if (!disposed) options.onchange?.();
  }

  function stop() {
    generation += 1;
    if (!utterance) return;
    utterance = undefined;
    synthesis?.cancel();
    changed();
  }

  return {
    get status() {
      if (!localVoice()) return 'unavailable';
      return enabled ? 'on' : 'off';
    },
    get speaking() {
      return utterance !== undefined;
    },
    connect() {
      if (disposed || synthesis || !browser.speechSynthesis) return;
      synthesis = browser.speechSynthesis;
      synthesis.addEventListener('voiceschanged', changed);
      changed();
    },
    toggle() {
      if (disposed || !localVoice()) return;
      enabled = !enabled;
      if (!enabled) stop();
      try {
        storage?.setItem(preference, enabled ? '1' : '0');
      } catch {
        // The in-memory choice is still effective for this session.
      }
      changed();
    },
    stop,
    beginReply() {
      if (disposed || !enabled) return undefined;
      const token = generation;
      return (text) => {
        if (disposed || !enabled || token !== generation || !text.trim())
          return;
        const voice = localVoice();
        if (!voice || !synthesis || !browser.SpeechSynthesisUtterance) return;
        stop();
        const reply = new browser.SpeechSynthesisUtterance(text);
        reply.lang = voice.lang;
        reply.voice = voice;
        const finished = () => {
          if (utterance !== reply) return;
          utterance = undefined;
          changed();
        };
        reply.onend = finished;
        reply.onerror = finished;
        utterance = reply;
        try {
          synthesis.speak(reply);
          changed();
        } catch {
          finished();
        }
      };
    },
    destroy() {
      disposed = true;
      synthesis?.removeEventListener('voiceschanged', changed);
      stop();
    },
  };
}
