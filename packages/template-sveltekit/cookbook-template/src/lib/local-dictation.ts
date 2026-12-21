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
