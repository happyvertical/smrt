import { error } from '@sveltejs/kit';
import { LanguageSettingsService } from '@happyvertical/smrt-languages';
import { applicationCatalogs } from '$lib/i18n/catalog';
import { defaultLanguageConfiguration } from '$lib/i18n/locales';
import { runtime } from './smrt';

/** Preferences are public UI policy; overrides remain scoped to the verified tenant. */
export function languagePreferences(tenantId: string | null) {
  return LanguageSettingsService.create(runtime.classOptions('LanguageOverride'), {
    scope: tenantId ? { type: 'tenant', tenantId } : { type: 'app' },
    catalogs: applicationCatalogs,
    defaults: defaultLanguageConfiguration,
    authorize: ({ operation }) => operation === 'read',
  });
}

import { requireSettingsSession } from './settings';

/** The app context is explicit; tenant identity always comes from the verified session. */
export async function applicationLanguagePermission(locals: App.Locals): Promise<boolean> {
  return typeof locals.sessionId === 'string' &&
    await runtime.hasApplicationPermission(locals.sessionId, 'languages.customize_app');
}

export async function languageSettings(locals: App.Locals, appScope: boolean) {
  const session = requireSettingsSession(locals);
  if (appScope && !await applicationLanguagePermission(locals)) error(403, 'Application language settings access denied');
  return LanguageSettingsService.create(runtime.classOptions('LanguageOverride'), {
    scope: appScope ? { type: 'app' } : { type: 'tenant', tenantId: session.tenantId },
    catalogs: applicationCatalogs,
    defaults: defaultLanguageConfiguration,
    authorize: async ({ operation, scope }) => appScope
      ? scope.type === 'app' && await applicationLanguagePermission(locals)
      : scope.type === 'tenant' && scope.tenantId === session.tenantId &&
        (operation === 'read' || session.can('languages.customize')),
  });
}
