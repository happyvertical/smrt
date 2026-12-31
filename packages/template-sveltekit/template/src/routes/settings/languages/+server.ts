/** Compatibility alias: the page and explicit API execute the same strict operations. */
import {
  languageOperationFailure,
  languageOperations,
} from '#lib/server/languages.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url, locals }) => {
  if (request.headers.get('origin') !== url.origin)
    return new Response(null, { status: 403 });
  try {
    const execute = languageOperations(locals);
    if (
      [...url.searchParams.keys()].some(
        (key) => key !== 'scope' && key !== 'locale',
      ) ||
      url.searchParams.getAll('scope').length > 1
    )
      throw new TypeError('Invalid selection');
    const scope = url.searchParams.get('scope') ?? 'tenant';
    const payload = await request.json();
    // Legacy callers select scope only in the URL; never allow a body to override it.
    if (
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload) ||
      'scope' in payload
    )
      throw new TypeError('Invalid selection');
    const result = await execute({ ...payload, scope });
    return 'ok' in result
      ? new Response(null, { status: 204 })
      : Response.json(result);
  } catch (cause) {
    const { status, error } = languageOperationFailure(cause);
    return Response.json({ error }, { status });
  }
};
