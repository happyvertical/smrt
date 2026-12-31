import { LanguageSettingsService } from '@happyvertical/smrt-languages';
import { error } from '@sveltejs/kit';
import { applicationCatalogs } from '#lib/i18n/catalog.js';
import { defaultLanguageConfiguration } from '#lib/i18n/locales.js';
import { runtime } from './smrt.js';

/** Preferences are public UI policy; overrides remain scoped to the verified tenant. */
export function languagePreferences(tenantId: string | null) {
  return LanguageSettingsService.create(
    runtime.classOptions('LanguageOverride'),
    {
      scope: tenantId ? { type: 'tenant', tenantId } : { type: 'app' },
      catalogs: applicationCatalogs,
      defaults: defaultLanguageConfiguration,
      authorize: ({ operation }) => operation === 'read',
    },
  );
}

import { requireSettingsSession } from './settings.js';

/** The app context is explicit; tenant identity always comes from the verified session. */
export async function applicationLanguagePermission(
  locals: App.Locals,
): Promise<boolean> {
  return (
    typeof locals.sessionId === 'string' &&
    (await runtime.hasApplicationPermission(
      locals.sessionId,
      'languages.customize_app',
    ))
  );
}

export async function languageSettings(
  locals: App.Locals,
  appScope: boolean,
  presentation?: LanguagePresentation,
) {
  const session = settingsSession(locals, presentation);
  if (appScope && !(await applicationLanguagePermission(locals)))
    error(
      403,
      presentation?.applicationAccessDenied ??
        'Application language settings access denied',
    );
  return LanguageSettingsService.create(
    runtime.classOptions('LanguageOverride'),
    {
      scope: appScope
        ? { type: 'app' }
        : { type: 'tenant', tenantId: session.tenantId },
      catalogs: applicationCatalogs,
      defaults: defaultLanguageConfiguration,
      authorize: async ({ operation, scope }) =>
        appScope
          ? scope.type === 'app' &&
            (await applicationLanguagePermission(locals))
          : scope.type === 'tenant' &&
            scope.tenantId === session.tenantId &&
            (operation === 'read' || session.can('languages.customize')),
    },
  );
}

import { createLanguageOperationExecutor } from '@happyvertical/smrt-languages';
import { LanguageFillCoordinator } from '@happyvertical/smrt-languages/jobs';
import { applicationCatalog } from '#lib/i18n/catalog.js';

/** One request, one verified actor and current runtime transaction. Never cache this executor. */
export function languageOperations(
  locals: App.Locals,
  presentation?: LanguagePresentation,
) {
  if (typeof locals.sessionId !== 'string' || !locals.sessionId)
    error(401, presentation?.signInRequired ?? 'Sign in required');
  const session = settingsSession(locals, presentation);
  return createLanguageOperationExecutor({
    reviewerId: session.userId,
    authorize: async (operation, scope) => {
      if (scope === 'app') {
        if (!(await applicationLanguagePermission(locals)))
          error(
            403,
            presentation?.accessDenied ?? 'Language settings access denied',
          );
      } else if (
        operation !== 'inventory' &&
        !session.can('languages.customize')
      ) {
        error(
          403,
          presentation?.accessDenied ?? 'Language settings access denied',
        );
      }
    },
    settings: (scope) =>
      languageSettings(locals, scope === 'app', presentation),
    fill: (service) =>
      new LanguageFillCoordinator(
        service,
        service.getDbOptions(),
        service.getScope(),
        applicationCatalog.messages.filter(
          (message) => message.locale === 'en',
        ),
      ),
  });
}

/** Safe transport error: internal storage/provider diagnostics never leave the server. */
export function languageOperationFailure(cause: unknown) {
  const status = (cause as { status?: number } | null)?.status;
  return {
    status: status === 401 ? 401 : status === 403 ? 403 : 400,
    error:
      status === 401
        ? 'Sign in required'
        : status === 403
          ? 'Language settings access denied'
          : 'Invalid language settings request',
  };
}

/** Optional native-page captions; SDK/JSON/MCP callers keep their existing defaults. */
interface LanguagePresentation {
  signInRequired: string;
  accessDenied: string;
  applicationAccessDenied: string;
}
function settingsSession(
  locals: App.Locals,
  presentation?: LanguagePresentation,
) {
  if (presentation && (!locals.user?.id || !locals.tenantId))
    error(401, presentation.signInRequired);
  return requireSettingsSession(locals);
}
