// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces

import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import type { LanguageConfiguration } from '#lib/i18n/locales.js';
import type { SmrtRuntimeLocals } from '@happyvertical/smrt-app-runtime/sveltekit';

declare global {
  namespace App {
    // interface Error {}
    // Session user, permissions, the authorized `tenantId`/`tenantContext`,
    // and the URL-selected tenant candidate (never authorization).
    interface Locals extends SmrtRuntimeLocals {
      i18n?: I18nSnapshot;
      direction?: 'ltr' | 'rtl';
      languageConfiguration?: LanguageConfiguration;
    }
    // interface PageData {}
    // interface PageState {}
    // interface Platform {}
  }
}

export {};
