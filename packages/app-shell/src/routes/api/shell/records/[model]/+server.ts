/**
 * Records of one model of the user app (the owner, or staff within the models
 * the owner granted them: #5197; every operation passes the engine's
 * `authorize.ts` with the caller's own principal). The copy is
 * named by `?target=live|draft` (default `live`): live records keep working
 * while a draft is open, and a draft's records are separate test data.
 *
 * `GET  /api/shell/records/<Model>?limit=200&target=` -> { records: object[] }
 * `GET  ...?field=<link field>&equals=<id>&limit=` -> { records, total,
 *   truncated }: only the records whose field equals the id (the related
 *   records of a record), `total` counting every match among the first
 *   `FILTER_SCAN_LIMIT` (newest) rows, a lower bound when `truncated`: the
 *   model has more rows than were scanned. `records` are newest first by the
 *   model's main date field (else creation time).
 * `POST /api/shell/records/<Model>?target=` body = the record's fields (JSON
 *   object) -> 201 the created record
 * Errors: { error, code? } with 400 (bad data), 404 (no such model/record, or
 * target=draft with no draft open).
 */

import {
  GUEST_MAX_LIST_LIMIT,
  guestPreflight,
  runGuestCreate,
  runGuestRead,
} from '#lib/server/guest-access.js';
import { hostFor } from '#lib/server/host.js';
import {
  callerOf,
  guarded,
  HttpError,
  ident,
  json,
  principalOfCaller,
  readJson,
} from '#lib/server/http.js';
import {
  recordSearchFromUrl,
  runRecordSearch,
} from '#lib/server/record-search.js';
import { orderRows } from '#lib/ui/columns.js';
import { FILTER_SCAN_LIMIT, matchLink } from '#lib/ui/related.js';
import type { RequestHandler } from './$types';

export const OPTIONS: RequestHandler = (event) => guestPreflight(event);

export const GET: RequestHandler = guarded(async (event) => {
  const who = await callerOf(event, { allowGuest: true });
  const model = ident(event.params.model, 'model');
  const params = event.url.searchParams;
  if (params.has('search')) {
    if (who.kind === 'guest')
      throw new HttpError(403, 'Record search is unavailable to this caller.');
    const input = recordSearchFromUrl(params);
    return json(
      await runRecordSearch(
        async () => {
          const host = await hostFor('live');
          return { host, caller: await principalOfCaller(who, host.def) };
        },
        model,
        input,
      ),
    );
  }
  const field = params.get('field');
  if (who.kind === 'guest') {
    const limit = Math.min(
      GUEST_MAX_LIST_LIMIT,
      Math.max(
        1,
        Number(event.url.searchParams.get('limit') ?? GUEST_MAX_LIST_LIMIT) ||
          GUEST_MAX_LIST_LIMIT,
      ),
    );
    return runGuestRead(event, who.guest, async ({ host, caller }) => {
      if (field !== null) {
        const all = await host.list(caller, model, GUEST_MAX_LIST_LIMIT + 1);
        const rows = orderRows(
          host.def.models[model],
          all.slice(0, GUEST_MAX_LIST_LIMIT),
        );
        const hits = matchLink(
          rows,
          ident(field, 'field'),
          ident(event.url.searchParams.get('equals') ?? undefined, 'equals'),
          limit,
        );
        return json({
          ...hits,
          truncated: all.length > GUEST_MAX_LIST_LIMIT,
        });
      }
      return json({ records: await host.list(caller, model, limit) });
    });
  }
  const limit = Math.min(
    1000,
    Math.max(1, Number(event.url.searchParams.get('limit') ?? 200) || 200),
  );
  const host = await hostFor('live');
  const caller = await principalOfCaller(who, host.def);
  if (field !== null) {
    // One row past the limit tells a table of exactly the limit from a longer one.
    const all = await host.list(caller, model, FILTER_SCAN_LIMIT + 1);
    // Newest first by the model's main date, so the page the limit keeps is
    // the latest rows, not the first imported.
    const rows = orderRows(
      host.def.models[model],
      all.slice(0, FILTER_SCAN_LIMIT),
    );
    const hits = matchLink(
      rows,
      ident(field, 'field'),
      ident(event.url.searchParams.get('equals') ?? undefined, 'equals'),
      limit,
    );
    return json({ ...hits, truncated: all.length > FILTER_SCAN_LIMIT });
  }
  return json({ records: await host.list(caller, model, limit) });
});

export const POST: RequestHandler = guarded(async (event) => {
  const who = await callerOf(event, { allowGuest: true });
  const model = ident(event.params.model, 'model');
  if (who.kind === 'guest') {
    return runGuestCreate(event, who.guest, { kind: 'model', model });
  }
  const data = await readJson(event.request);
  const host = await hostFor('live');
  return json(
    await host.create(await principalOfCaller(who, host.def), model, data),
    201,
  );
});
