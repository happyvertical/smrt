import { runCommand } from '#lib/server/builder.js';
import { readBusinessSettings } from '#lib/server/business-settings.js';
import {
  guarded,
  HttpError,
  json,
  ownerOf,
  readJson,
} from '#lib/server/http.js';
import { runAs } from '#lib/server/owner.js';
import { isBusinessSettingsPatch } from '../../../../engine/business-settings.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = guarded(async (event) =>
  json(await readBusinessSettings(await ownerOf(event))),
);

export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const { expectedRevision, patch, ...extra } = await readJson(
    event.request,
    10_000,
  );
  if (
    Object.keys(extra).length ||
    typeof expectedRevision !== 'number' ||
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 0 ||
    !isBusinessSettingsPatch(patch)
  )
    throw new HttpError(400, 'Enter valid business settings to review.');
  return json(
    await runAs(owner, () =>
      runCommand(
        { type: 'setBusinessSettings', expectedRevision, patch },
        owner,
      ),
    ),
  );
});
