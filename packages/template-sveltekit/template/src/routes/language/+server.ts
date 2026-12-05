import type { RequestHandler } from './$types';
import { setLanguagePreference } from '#lib/server/language-preference.js';

/** Native POST works before hydration; JSON and remote MCP share the same preference operation. */
export const POST: RequestHandler = async (event) => {
  const { request, url } = event;
  if (request.headers.get('origin') !== url.origin) return new Response('Forbidden', { status: 403 });
  const json = request.headers.get('content-type')?.split(';')[0].trim() === 'application/json';
  try {
    let input: unknown;
    if (json) input = await request.json();
    else {
      const form = await request.formData();
      if (form.getAll('locale').length !== 1 || [...form.keys()].some((key) => key !== 'locale')) throw new TypeError('Invalid locale');
      input = Object.fromEntries(form);
    }
    const { locale, location } = await setLanguagePreference(input, event);
    return json ? Response.json({ locale, location }, { headers: { 'cache-control': 'no-store' } }) : new Response(null, { status: 303, headers: { location } });
  } catch { return new Response('Invalid language preference', { status: 400 }); }
};
