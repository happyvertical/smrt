/** Presentation metadata for errors emitted by this package's own producers. */
export type BrowserAIMessageKey =
  | 'ui.browser_ai.all_adapters_failed'
  | 'ui.browser_ai.download_cancelled'
  | 'ui.browser_ai.speech_dependencies'
  | 'ui.browser_ai.speech_not_loaded';

const messageKey = Symbol('browser-ai-owned-message');

export function setBrowserAIMessageKey<T extends object>(
  value: T,
  key: BrowserAIMessageKey,
): T {
  return Object.defineProperty(value, messageKey, { value: key });
}

export function getBrowserAIMessageKey(
  value: object,
): BrowserAIMessageKey | undefined {
  return Object.hasOwn(value, messageKey)
    ? (value as { [messageKey]?: BrowserAIMessageKey })[messageKey]
    : undefined;
}
