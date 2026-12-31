import { templateText } from '#lib/i18n/messages.js';
import { nativeLanguageSnapshot } from '#lib/server/i18n.js';
import { setLanguagePreference } from '#lib/server/language-preference.js';
import type { RequestHandler } from './$types';

/** Native POST works before hydration; JSON and remote MCP share the same preference operation. */
export const POST: RequestHandler = async (event) => {
  const { request, url } = event;
  const json =
    request.headers.get('content-type')?.split(';')[0].trim() ===
    'application/json';
  const caption = async (
    key: 'app.language.forbidden' | 'app.language.invalidPreference',
  ) => templateText(await nativeLanguageSnapshot(event), key);
  if (request.headers.get('origin') !== url.origin)
    return new Response(
      json ? 'Forbidden' : await caption('app.language.forbidden'),
      { status: 403 },
    );
  try {
    let input: unknown;
    if (json) input = await request.json();
    else {
      const form = await request.formData();
      if (
        form.getAll('locale').length !== 1 ||
        [...form.keys()].some((key) => key !== 'locale')
      )
        throw new TypeError('Invalid locale');
      input = Object.fromEntries(form);
    }
    const { locale, location } = await setLanguagePreference(input, event);
    return json
      ? Response.json(
          { locale, location },
          { headers: { 'cache-control': 'no-store' } },
        )
      : new Response(null, { status: 303, headers: { location } });
  } catch {
    return new Response(
      json
        ? 'Invalid language preference'
        : await caption('app.language.invalidPreference'),
      { status: 400 },
    );
  }
};
