/**
 * Owner only: staff per-model access, public (guest) per-model access, and
 * per-tenant cross-site origin allow-list (#5197). Everything starts closed.
 *
 * `GET /api/shell/access`
 * -> { models, guestHosted, allowedOrigins }
 *
 * `PUT /api/shell/access` accepts one of three strict payloads:
 * 1) Staff: `{ model, action: 'read'|'create'|'update', allowed }`
 * 2) Guest: `{ audience: 'guest', model, action: 'read'|'create', allowed, allowedFields? }`
 * 3) Origins: `{ allowedOrigins: string[] }`
 */
import {
  accessSettingsState,
  setAccess,
  setAllowedOrigins,
  setGuestAccess,
} from '#lib/server/access-settings.js';
import {
  guarded,
  HttpError,
  json,
  ownerOf,
  readJson,
} from '#lib/server/http.js';
import { runAs } from '#lib/server/owner.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  return json(await runAs(owner, () => accessSettingsState()));
});

export const PUT: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const body = await readJson(event.request);
  const keys = Object.keys(body);

  if (keys.length === 1 && Object.hasOwn(body, 'allowedOrigins')) {
    return json(
      await runAs(owner, () => setAllowedOrigins(body.allowedOrigins)),
    );
  }

  if (body.audience === 'guest') {
    if (
      typeof body.model !== 'string' ||
      typeof body.action !== 'string' ||
      typeof body.allowed !== 'boolean' ||
      keys.some(
        (k) =>
          !['audience', 'model', 'action', 'allowed', 'allowedFields'].includes(
            k,
          ),
      )
    ) {
      throw new HttpError(
        400,
        'send { audience: "guest", model, action, allowed, allowedFields? }',
      );
    }
    const { model, action, allowed, allowedFields } = body;
    return json(
      await runAs(owner, () =>
        setGuestAccess(model, action, allowed, allowedFields),
      ),
    );
  }

  if (
    typeof body.model !== 'string' ||
    typeof body.action !== 'string' ||
    typeof body.allowed !== 'boolean' ||
    keys.some((k) => !['model', 'action', 'allowed'].includes(k))
  )
    throw new HttpError(400, 'send { model, action, allowed }');

  const { model, action, allowed } = body;
  return json(
    await runAs(owner, async () => {
      await setAccess(model, action, allowed);
      return accessSettingsState();
    }),
  );
});
