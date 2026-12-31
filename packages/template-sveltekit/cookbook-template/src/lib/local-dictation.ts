import type { DictationSetup } from '@happyvertical/smrt-svelte/onboarding';
import {
  browserLocalSpeechStatus,
  canCaptureDictationAudio,
  createBrowserSpeechSource,
  createHttpTranscriber,
  DictationError,
  type DictationSourceProvider,
  type DictationTranscribe,
} from '@happyvertical/smrt-ui/forms';

/** BCP-47 tag the browser's recogniser expects, from the page's locale. */
export function dictationLanguage(locale: string): string {
  try {
    const tag = new Intl.Locale(locale).maximize();
    return `${tag.language}-${tag.region}`;
  } catch {
    return 'en-US';
  }
}

/**
 * The assistant's microphone source, or `null`. Speech is offered only when
 * the browser reports on-device recognition ready for this language, and the
 * source itself refuses to start if that stops being true. A browser that
 * would send audio to a vendor service, or that lacks the on-device pack,
 * gets no microphone: there is no cloud fallback.
 */
export async function localDictationSource(
  locale: string,
  probe: (language: string) => Promise<string> = browserLocalSpeechStatus,
): Promise<DictationSourceProvider | null> {
  if (
    typeof window === 'undefined' ||
    !window.isSecureContext ||
    window.top !== window
  )
    return null;
  const language = dictationLanguage(locale);
  try {
    if ((await probe(language)) !== 'available') return null;
  } catch {
    return null;
  }
  return createBrowserSpeechSource({
    localOnly: true,
    defaultLanguage: language,
  });
}

/** This app's own route: the desktop app's helper writes the recording down. */
const ROUTE = '/api/dictation';
const SAMPLE_RATE = 16_000;
/** A little over the two seconds the route gives the helper. */
const STATE_WAIT_MS = 3_000;
const DOWNLOAD_POLL_MS = 2_000;

type MacState = 'ready' | 'needs-download' | 'downloading' | 'unavailable';

/** The page's language, as the person speaks it when this computer says so. */
function spokenLanguage(locale: string): string {
  const tag = dictationLanguage(locale);
  const own = [...(navigator.languages ?? [])].find((candidate) => {
    try {
      const { language, region } = new Intl.Locale(candidate);
      return region && language === tag.split('-')[0];
    } catch {
      return false;
    }
  });
  return own ? new Intl.Locale(own).baseName : tag;
}

function languageName(locale: string): string {
  const language = dictationLanguage(locale).split('-')[0];
  try {
    return (
      new Intl.DisplayNames([locale], { type: 'language' }).of(language) ??
      language
    );
  } catch {
    return language;
  }
}

async function macState(request: Promise<Response>): Promise<MacState> {
  try {
    const response = await request;
    const state = response.ok && (await response.json()).state;
    return ['ready', 'needs-download', 'downloading'].includes(state)
      ? state
      : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

/** The recording as 16 kHz mono 16-bit WAV, whatever format this page records. */
export async function recordingToWav(audio: Blob): Promise<Blob> {
  let sound: AudioBuffer;
  try {
    // Decoding for this context also resamples to its rate.
    sound = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(
      await audio.arrayBuffer(),
    );
  } catch {
    throw new DictationError(
      'not-transcribed',
      'The recording could not be read',
    );
  }
  const channels = Array.from({ length: sound.numberOfChannels }, (_, index) =>
    sound.getChannelData(index),
  );
  const bytes = sound.length * 2;
  const wav = new DataView(new ArrayBuffer(44 + bytes));
  const ascii = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++)
      wav.setUint8(at + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  wav.setUint32(4, 36 + bytes, true);
  ascii(8, 'WAVEfmt ');
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true);
  wav.setUint16(22, 1, true);
  wav.setUint32(24, SAMPLE_RATE, true);
  wav.setUint32(28, SAMPLE_RATE * 2, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  ascii(36, 'data');
  wav.setUint32(40, bytes, true);
  for (let i = 0; i < sound.length; i++) {
    let sample = 0;
    for (const channel of channels) sample += channel[i];
    sample = Math.max(-1, Math.min(1, sample / channels.length));
    wav.setInt16(44 + i * 2, Math.round(sample * 0x7fff), true);
  }
  return new Blob([wav.buffer as ArrayBuffer], { type: 'audio/wav' });
}

/** Writes a recording down through this app's own route, and nowhere else. */
function macTranscriber(language: string): DictationTranscribe {
  const post = createHttpTranscriber(ROUTE);
  return async (audio, options) => {
    const wav = await recordingToWav(audio);
    try {
      return await post(wav, { ...options, language, mimeType: 'audio/wav' });
    } catch (error) {
      // macOS no longer has this language's files.
      if (error instanceof DictationError && error.code === 'http-409')
        throw new DictationError('language', error.message, error.code);
      throw error;
    }
  };
}

/** What the composer may offer now; `null` is no microphone and no question. */
export interface LocalDictation {
  /** The page's own on-device recogniser. */
  source?: DictationSourceProvider;
  /** This Mac's speech recognition, through the desktop app. */
  transcribe?: DictationTranscribe;
  /** macOS would first have to download its speech files: ask. */
  setup?: DictationSetup;
}

/** The assistant composer; its first use is what arms the speech probe. */
const COMPOSER = '[data-smrt-component="AssistantComposer"]';

/**
 * Looks for on-device dictation lazily, never on page load. Merely loading a
 * page must not touch the speech API: some browsers (headless Chromium) cannot
 * serve it and take the whole renderer down. The first time the owner focuses
 * or presses the assistant composer it asks the page's own recogniser, then
 * this Mac's through the desktop app. Both only answer whether they are ready:
 * no microphone opens and nothing downloads. It looks again when the window
 * regains focus (files may have been installed), unless this Mac's is already
 * offered: the microphone must not go away under a recording. `onchange`
 * receives `null` while there is nothing to offer. Returns a disposer.
 */
export function watchLocalDictation(
  locale: string,
  onchange: (offer: LocalDictation | null) => void,
  probe?: (language: string) => Promise<string>,
): () => void {
  if (typeof document === 'undefined') return () => {};
  let armed = false;
  let disposed = false;
  let pending = 0;
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const language = spokenLanguage(locale);
  const ask = () =>
    macState(
      fetch(`${ROUTE}?language=${encodeURIComponent(language)}`, {
        signal: AbortSignal.timeout(STATE_WAIT_MS),
      }),
    );
  const setup = (state: DictationSetup['state']): LocalDictation => ({
    setup: { state, language: languageName(locale), download },
  });
  /** `asked`: the person pressed Download, so missing files mean it failed. */
  const show = (state: MacState, asked: boolean) => {
    if (disposed) return;
    settled = state === 'ready' || state === 'downloading';
    if (state === 'ready')
      return onchange({ transcribe: macTranscriber(language) });
    if (state === 'downloading') {
      timer = setTimeout(
        async () => show(await ask(), asked),
        DOWNLOAD_POLL_MS,
      );
      return onchange(setup('downloading'));
    }
    if (asked) return onchange(setup('failed'));
    onchange(state === 'needs-download' ? setup('needed') : null);
  };
  async function download() {
    if (disposed || settled) return;
    settled = true;
    pending++;
    onchange(setup('downloading'));
    show(
      await macState(
        fetch(ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'download', language }),
        }),
      ),
      true,
    );
  }
  const refresh = async () => {
    const check = ++pending;
    const current = () => !disposed && check === pending;
    const source = await localDictationSource(locale, probe);
    if (!current()) return;
    if (source) return onchange({ source });
    const state =
      window.isSecureContext &&
      window.top === window &&
      canCaptureDictationAudio()
        ? await ask()
        : 'unavailable';
    if (current()) show(state, false);
  };
  const arm = (event: Pick<Event, 'target'>) => {
    const target = event.target;
    if (armed || !(target instanceof Element) || !target.closest(COMPOSER))
      return;
    armed = true;
    void refresh();
  };
  const regained = () => {
    if (armed && !settled) void refresh();
  };
  const events = ['focusin', 'pointerdown', 'keydown'] as const;
  for (const name of events) document.addEventListener(name, arm, true);
  window.addEventListener('focus', regained);
  if (document.activeElement) arm({ target: document.activeElement });
  return () => {
    disposed = true;
    clearTimeout(timer);
    for (const name of events) document.removeEventListener(name, arm, true);
    window.removeEventListener('focus', regained);
    onchange(null);
  };
}
