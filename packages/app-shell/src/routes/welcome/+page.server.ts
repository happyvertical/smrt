// The welcome steps differ in the hosted app: no local AI tool, no ChatGPT
// sign-in and no workbook import (the desktop's), so the page asks the profile.
// The API key form (step 2, "Use an API key") is Settings > Inference's own
// form, so the page also carries that page's defaults and providers.

import {
  asSettingsOwner,
  assistantSettings,
} from '#lib/server/agent-cli/service.js';
import { shellProfile } from '#lib/server/host.js';
import { shellInferenceController } from '#lib/server/inference.js';
import { ownedInference } from '#lib/server/inference-owned.js';
import { principalFromLocals, requireOwner } from '#lib/server/owner.js';
import { listTemplateSummaries } from '#lib/server/templates.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  const hosted = (await shellProfile()) === 'cloud';
  // Owner only; a refusal just means no key form (the welcome page itself is
  // gated by the layout).
  const templatePending = requireOwner(principalFromLocals(event.locals))
    .then((owner) => asSettingsOwner(owner, () => assistantSettings().read()))
    .then((settings) => settings.onboardingTemplate?.split(':')[0] ?? null)
    .catch(() => null);
  const inference = await ownedInference(
    event.locals,
    async (_owner, session) => {
      const page = await shellInferenceController().load(session, null);
      return { defaults: page.defaults, providers: page.providers };
    },
    event,
  ).catch(() => null);
  // The template catalog (shipped plus the product's own).
  return {
    hosted,
    inference,
    templates: listTemplateSummaries(),
    pendingTemplate: await templatePending,
  };
};
