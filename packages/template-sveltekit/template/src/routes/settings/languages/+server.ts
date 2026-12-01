import { LanguageFillCoordinator } from '@happyvertical/smrt-languages/jobs';
import { applicationCatalog } from '$lib/i18n/catalog';
import { applicationLanguagePermission, languageSettings } from '$lib/server/languages';
import { requireSettingsSession } from '$lib/server/settings';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url, locals }) => {
  if (request.headers.get('origin') !== url.origin) return new Response(null, { status: 403 });
  // Authenticate before decoding caller input or opening application storage.
  const session = requireSettingsSession(locals);
  const appScope = url.searchParams.get('scope') === 'app';
  const authorized = appScope ? await applicationLanguagePermission(locals) : session.can('languages.customize');
  if (!authorized) return new Response(null, { status: 403 });
  try {
    const payload = await request.json();
    const service = await languageSettings(locals, appScope);
    if (['fillPreview', 'fillEnqueue', 'fillRetry', 'fillProgress'].includes(payload.operation)) {
      if (['scope', 'tenantId', 'sourceTemplate', 'sourceDefinitions', 'glossary'].some((field) => field in payload)) return new Response('Invalid translation request', { status: 400 });
      const fill = new LanguageFillCoordinator(service, service.getDbOptions(), service.getScope(),
        applicationCatalog.messages.filter((message) => message.locale === 'en'));
      // Scope, source templates, tenant and glossary can never come from JSON.
      const selection = { locale: payload.locale, keys: payload.keys, search: payload.search, packageName: payload.packageName };
      switch (payload.operation) {
        case 'fillPreview': return Response.json(await fill.preview(selection));
        case 'fillEnqueue': return Response.json(await fill.enqueue(selection));
        case 'fillRetry': return Response.json(await fill.retry(selection));
        case 'fillProgress': return Response.json(await fill.progress(payload.ids));
      }
    }
    switch (payload.operation) {
      case 'save': await service.saveOverride(payload.key, payload.locale, payload.template); break;
      case 'reset': await service.resetOverride(payload.key, payload.locale); break;
      case 'review': await service.reviewOverride(payload.key, payload.locale, session.userId); break;
      case 'preferences': await service.setPreferences(payload.value); break;
      default: return new Response('Unknown operation', { status: 400 });
    }
    return new Response(null, { status: 204 });
  } catch (cause) {
    const status = (cause as { status?: number }).status === 403 ? 403 : 400;
    return Response.json({ error: status === 403 ? 'Language settings access denied' : 'Unable to save language settings. Check the values and placeholders.' }, { status });
  }
};
