/** Request-local fixture; query parameters select the SSR language and direction. */
export function load({ url }: { url: URL }): {
  locale: 'en' | 'es';
  direction: 'ltr' | 'rtl';
} {
  return {
    locale: url.searchParams.get('locale') === 'en' ? 'en' : 'es',
    direction: url.searchParams.get('dir') === 'rtl' ? 'rtl' : 'ltr',
  };
}
