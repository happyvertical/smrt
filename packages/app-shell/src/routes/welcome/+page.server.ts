// The welcome steps differ in the hosted app: no local AI tool, no ChatGPT
// sign-in and no workbook import (the desktop's), so the page asks the profile.
// The API key form (step 2, "Use an API key") is Settings > Inference's own
// form, so the page also carries that page's defaults and providers.

import { shellProfile } from '#lib/server/host.js';
import { shellInferenceController } from '#lib/server/inference.js';
import { ownedInference } from '#lib/server/inference-owned.js';
import { RECIPES } from '../../engine/definition.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  const hosted = (await shellProfile()) === 'cloud';
  // Owner only; a refusal just means no key form (the welcome page itself is
  // gated by the layout).
  const inference = await ownedInference(
    event.locals,
    async (_owner, session) => {
      const page = await shellInferenceController().load(session, null);
      return { defaults: page.defaults, providers: page.providers };
    },
    event,
  ).catch(() => null);
  // The templates on offer: the engine's shipped recipes, applied through the
  // same `enableRecipe` command the assistant uses.
  return { hosted, inference, templates: Object.keys(RECIPES) };
};
