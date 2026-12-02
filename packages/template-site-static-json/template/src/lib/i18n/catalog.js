/** Pure scaffold chrome catalog; safe for Node inventory without Svelte. */
const en = {
  'static_site.weather.celsius': '°C',
  'static_site.weather.fahrenheit': '°F',
  'static_site.weather.current': 'Current weather',
  'static_site.home.title': '{siteName} - Local News & Weather',
  'static_site.home.latest': 'Latest News',
  'static_site.home.empty': 'No news articles yet. Please check back soon.',
};
const es = {
  'static_site.weather.celsius': '°C',
  'static_site.weather.fahrenheit': '°F',
  'static_site.weather.current': 'Tiempo actual',
  'static_site.home.title': '{siteName} - Noticias locales y tiempo',
  'static_site.home.latest': 'Últimas noticias',
  'static_site.home.empty': 'Todavía no hay noticias. Vuelve a visitarnos pronto.',
};

export const messageCatalog = {
  packageName: '@happyvertical/smrt-template-site-static-json',
  messages: Object.entries({ en, es }).flatMap(([locale, messages]) =>
    Object.entries(messages).map(([key, template]) => ({ key, locale, template })),
  ),
};

/** Regional English/Spanish tags use their base catalog; unknown tags use English. */
export function resolveSiteLocale(/** @type {unknown} */ locale) {
  if (typeof locale !== 'string') return 'en';
  try {
    const language = Intl.getCanonicalLocales(locale)[0]?.split('-')[0];
    return language === 'es' ? 'es' : 'en';
  } catch {
    return 'en';
  }
}

export function siteSnapshot(/** @type {unknown} */ locale) {
  const resolved = resolveSiteLocale(locale);
  return {
    locale: resolved,
    messages: Object.fromEntries(messageCatalog.messages
      .filter((message) => message.locale === resolved)
      .map(({ key, template }) => [key, template])),
  };
}
