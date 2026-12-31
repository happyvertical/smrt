import { guarded, json, ownerOf } from '#lib/server/http.js';
import { packageImportOffered } from '#lib/server/package-import.js';
import type { RequestHandler } from './$types';

/** Whether the app's packages offer anything a workbook can fill. */
export const GET: RequestHandler = guarded(async (event) =>
  json({ offered: await packageImportOffered(await ownerOf(event)) }),
);
