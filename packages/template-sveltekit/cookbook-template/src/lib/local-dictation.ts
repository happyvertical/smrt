import {
  browserLocalSpeechStatus,
  createBrowserSpeechSource,
  type DictationSourceProvider,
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

/** The assistant composer; its first use is what arms the speech probe. */
const COMPOSER = '[data-smrt-component="AssistantComposer"]';

/**
 * Probes for on-device dictation lazily, never on page load. Merely loading a
 * page must not touch the speech API: some browsers (headless Chromium) cannot
 * serve it and take the whole renderer down. The first time the owner focuses
 * or presses the assistant composer the probe runs once; its result is kept and
 * only refreshed when the window regains focus (a language pack may have been
 * installed). Until then, and whenever the probe says anything but
 * `available`, `onchange` receives `null` and the composer has no microphone.
 * Returns a disposer.
 */
export function watchLocalDictation(
  locale: string,
  onchange: (source: DictationSourceProvider | null) => void,
  probe?: (language: string) => Promise<string>,
): () => void {
  if (typeof document === 'undefined') return () => {};
  let armed = false;
  let disposed = false;
  let pending = 0;
  const refresh = async () => {
    const check = ++pending;
    const next = await localDictationSource(locale, probe);
    if (!disposed && check === pending) onchange(next);
  };
  const arm = (event: Pick<Event, 'target'>) => {
    const target = event.target;
    if (armed || !(target instanceof Element) || !target.closest(COMPOSER))
      return;
    armed = true;
    void refresh();
  };
  const regained = () => {
    if (armed) void refresh();
  };
  const events = ['focusin', 'pointerdown', 'keydown'] as const;
  for (const name of events) document.addEventListener(name, arm, true);
  window.addEventListener('focus', regained);
  if (document.activeElement) arm({ target: document.activeElement });
  return () => {
    disposed = true;
    for (const name of events) document.removeEventListener(name, arm, true);
    window.removeEventListener('focus', regained);
    onchange(null);
  };
}
