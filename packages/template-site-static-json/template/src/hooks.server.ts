import type { Handle } from '@sveltejs/kit/hooks';
import { resolveSiteLocale } from './lib/i18n/catalog.js';
import { siteLocale } from './lib/i18n/site-locale.js';

export const handle: Handle = ({ event, resolve }) => resolve(event, {
  transformPageChunk: ({ html }) => html
    .replaceAll('%smrt.locale%', resolveSiteLocale(siteLocale))
    .replaceAll('%smrt.direction%', 'ltr'),
});
