// The welcome steps differ in the hosted app: no local AI tool, no ChatGPT
// sign-in and no workbook import (the desktop's), so the page asks the profile.
// The API key form (step 2, "Use an API key") is Settings > Inference's own
// form, so the page also carries that page's defaults and providers.

import {
  asSettingsOwner,
  assistantSettings,
} from '#lib/server/agent-cli/service.js';
import { publishedWelcomeAttempt } from '#lib/server/changes.js';
import { shellProfile } from '#lib/server/host.js';
import { shellInferenceController } from '#lib/server/inference.js';
import { ownedInference } from '#lib/server/inference-owned.js';
import { principalFromLocals, requireOwner, runAs } from '#lib/server/owner.js';
import { listTemplateSummaries } from '#lib/server/templates.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  const hosted = (await shellProfile()) === 'cloud';
  // Owner only; a refusal just means no key form (the welcome page itself is
  // gated by the layout).
  const owned = requireOwner(principalFromLocals(event.locals));
  // The catalog is the owner's to see: listing a starter opens the app to
  // learn which packages it offers, which a signed-out visit must not do.
  const templates = await owned
    .then((owner) => runAs(owner, () => listTemplateSummaries()))
    .catch(() => []);
  const resume = owned
    .then(async (owner) => {
      const { onboardingTemplate } = await asSettingsOwner(owner, () =>
        assistantSettings().read(),
      );
      const pendingTemplate = onboardingTemplate?.split(':')[0] ?? null;
      const publishedTemplateAttempt =
        onboardingTemplate &&
        !templates.some(({ id }) => id === pendingTemplate)
          ? await runAs(owner, () =>
              publishedWelcomeAttempt(onboardingTemplate),
            )
          : null;
      return { pendingTemplate, publishedTemplateAttempt };
    })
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
    templates,
    ...(await resume),
  };
};
