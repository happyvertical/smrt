import {
  languageOperationFailure,
  languageOperations,
} from '#lib/server/languages.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
  try {
    const execute = languageOperations(locals);
    const values: Record<string, string> = Object.create(null);
    for (const [key, value] of url.searchParams) {
      if (Object.hasOwn(values, key))
        return Response.json(
          { error: 'Duplicate language option' },
          { status: 400 },
        );
      values[key] = value;
    }
    if ('operation' in values) throw new TypeError('Unexpected operation');
    return Response.json(
      await execute({ operation: 'inventory', scope: 'tenant', ...values }),
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (cause) {
    const { status, error } = languageOperationFailure(cause);
    return Response.json({ error }, { status });
  }
};

export const POST: RequestHandler = async ({ request, locals, url }) => {
  if (request.headers.get('origin') !== url.origin)
    return new Response(null, { status: 403 });
  try {
    const execute = languageOperations(locals);
    // API input is closed, including URL parameters; scope belongs in the JSON selection.
    if (url.search)
      return Response.json(
        { error: 'Unexpected query parameters' },
        { status: 400 },
      );
    const result = await execute(await request.json());
    return Response.json(result, { headers: { 'cache-control': 'no-store' } });
  } catch (cause) {
    const { status, error } = languageOperationFailure(cause);
    return Response.json({ error }, { status });
  }
};
