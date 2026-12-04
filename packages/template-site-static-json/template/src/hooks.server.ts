import type { Handle } from '@sveltejs/kit/hooks';
import { resolveSiteLocale } from './lib/i18n/catalog.js';
import { siteLocale } from './lib/i18n/site-locale.js';

export const handle: Handle = ({ event, resolve }) => resolve(event, {
  transformPageChunk: ({ html }) => html.replace(
    /^(<!DOCTYPE html>\r?\n)<html lang="%smrt\.locale%" dir="%smrt\.direction%">/,
    (_openingTag, doctype) => `${doctype}<html lang="${resolveSiteLocale(siteLocale)}" dir="ltr">`,
  ),
});
