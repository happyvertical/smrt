/** App policy. Stored settings may replace these shipped defaults. */
export const defaultLanguageConfiguration = {
  defaultLocale: 'en',
  enabledLocales: ['en', 'es'],
};
export const languageCookie = 'smrt-locale';
export interface LanguageConfiguration {
  defaultLocale: string;
  enabledLocales: readonly string[];
}

export function canonicalLocale(value: string): string | undefined {
  try {
    return Intl.getCanonicalLocales(value)[0];
  } catch {
    return undefined;
  }
}

/** A regional preference can use its enabled base language; never enables a locale. */
export function enabledLocale(
  value: string,
  config: LanguageConfiguration,
): string | undefined {
  let candidate = canonicalLocale(value);
  const enabled = new Map(
    config.enabledLocales.map((locale) => [canonicalLocale(locale), locale]),
  );
  while (candidate) {
    const match = enabled.get(candidate);
    if (match) return canonicalLocale(match);
    const separator = candidate.lastIndexOf('-');
    candidate = separator < 0 ? undefined : candidate.slice(0, separator);
  }
  return undefined;
}

/** Explicit URL > persisted cookie > weighted browser preferences > app default. */
export function resolveRequestLocale(
  input: {
    explicit?: string | null;
    cookie?: string;
    acceptLanguage?: string | null;
  },
  config: LanguageConfiguration = defaultLanguageConfiguration,
): string {
  for (const preference of [input.explicit, input.cookie]) {
    const locale = preference && enabledLocale(preference, config);
    if (locale) return locale;
  }
  const preferences = (input.acceptLanguage ?? '')
    .split(',')
    .map((entry, index) => {
      const [locale, ...parameters] = entry.trim().split(';');
      const quality = parameters.find((parameter) =>
        parameter.trim().startsWith('q='),
      );
      const weight = quality ? Number(quality.trim().slice(2)) : 1;
      return { locale, weight, index };
    })
    .filter(
      ({ weight }) => Number.isFinite(weight) && weight > 0 && weight <= 1,
    )
    .sort((a, b) => b.weight - a.weight || a.index - b.index);
  for (const { locale } of preferences) {
    const match = enabledLocale(locale, config);
    if (match) return match;
  }
  const fallback =
    enabledLocale(config.defaultLocale, config) ??
    config.enabledLocales
      .map(canonicalLocale)
      .find((locale) => locale !== undefined);
  if (!fallback)
    throw new Error('Configure at least one valid enabled language');
  return fallback;
}

export function localeDirection(locale: string): 'ltr' | 'rtl' {
  // Script-aware: e.g. az-Arab is RTL while az-Latn is LTR.
  const script = new Intl.Locale(canonicalLocale(locale) ?? 'en').maximize()
    .script;
  return [
    'Arab',
    'Hebr',
    'Thaa',
    'Nkoo',
    'Adlm',
    'Rohg',
    'Syrc',
    'Samr',
    'Mand',
  ].includes(script ?? '')
    ? 'rtl'
    : 'ltr';
}
