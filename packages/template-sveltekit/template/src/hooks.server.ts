/**
 * Request foundation from `@happyvertical/smrt-app-runtime/sveltekit`, in
 * order: the fail-closed startup gate (`init`), URL tenant selection
 * (`locals.selectedTenant*`, never authority; tenant headers are ignored), the
 * signed session (the only source of tenant context and permissions), and
 * `locals.tenantContext` published only for the verified session tenant.
 *
 * Membership-gated tenant switching belongs in an explicit action using
 * `switchSessionTenant()` from `@happyvertical/smrt-users/sveltekit`.
 * Configure the runtime in `$lib/server/smrt`.
 */

import type { Handle } from '@sveltejs/kit';
import { buildI18nSnapshot } from '@happyvertical/smrt-svelte/i18n/server';
import { applicationCatalog } from '$lib/i18n/catalog';
import { languageCookie, localeDirection, resolveRequestLocale } from '$lib/i18n/locales';
import { languagePreferences } from '$lib/server/languages';
import { installInferenceOverrides } from '$lib/server/settings';
import { runtime } from '$lib/server/smrt';

export const { init } = runtime;

// Resolve after the runtime establishes the session and request transaction.
// No locale, tenant snapshot or database handle is retained between requests.
export const handle: Handle = ({ event, resolve }) => runtime.handle({
  event,
  resolve: async (authorizedEvent, options) => {
    const tenantId = authorizedEvent.locals.tenantId ?? null;
    const preferences = await languagePreferences(tenantId);
    const configuration = await preferences.getPreferences();
    const locale = resolveRequestLocale({
      explicit: authorizedEvent.url.searchParams.get('lang'),
      cookie: authorizedEvent.cookies.get(languageCookie),
      acceptLanguage: authorizedEvent.request.headers.get('accept-language'),
    }, configuration);
    authorizedEvent.locals.languageConfiguration = configuration;
    authorizedEvent.locals.direction = localeDirection(locale);
    authorizedEvent.locals.i18n = await buildI18nSnapshot({
      locale,
      defaultLocale: configuration.defaultLocale,
      tenantId,
      db: runtime.classOptions('LanguageOverride').db,
      catalog: applicationCatalog,
    });
    return resolve(authorizedEvent, {
      ...options,
      transformPageChunk: async (chunk) => {
        const html = options?.transformPageChunk
          ? (await options.transformPageChunk(chunk)) ?? chunk.html
          : chunk.html;
        return html.replaceAll('%smrt.locale%', locale)
          .replaceAll('%smrt.direction%', authorizedEvent.locals.direction);
      },
    });
  },
});

// Tier bindings, aliases and fusions saved on the Inference settings page
// apply to every inference call (lazy: the database resolves in `init`).
installInferenceOverrides();
