import { parseHelpContext } from '#lib/help.js';
import { contextHelpFor } from '#lib/server/context-help.js';
import { callerOf, guarded, HttpError, json } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = guarded(async (event) => {
  const caller = await callerOf(event);
  const params = event.url.searchParams;
  const context = parseHelpContext(
    params.get('view'),
    params.get('name') ?? undefined,
  );
  if (!context || params.size !== ('name' in context ? 2 : 1))
    throw new HttpError(400, 'Invalid Help context.');
  return json(await contextHelpFor(caller, context));
});
