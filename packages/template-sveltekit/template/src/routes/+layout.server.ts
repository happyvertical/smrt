import type { SmrtRuntimeLocals } from '@happyvertical/smrt-app-runtime/sveltekit';
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import type { LanguageConfiguration } from '$lib/i18n/locales';
import { createSessionLayoutLoad } from '@happyvertical/smrt-app-runtime/sveltekit';

/**
 * Server-owned session summary: whether a user is signed in, the tenant the
 * session authorizes, and (display only) the URL-selected tenant candidate.
 */
const sessionLoad = createSessionLayoutLoad();
export const load = (event: { locals: SmrtRuntimeLocals & { i18n: I18nSnapshot; direction: 'ltr' | 'rtl'; languageConfiguration: LanguageConfiguration } }) => ({
  ...sessionLoad(event),
  i18n: event.locals.i18n,
  direction: event.locals.direction,
  languageConfiguration: event.locals.languageConfiguration,
});
