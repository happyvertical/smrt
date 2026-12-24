// What the assistant can run on differs in the hosted app (the owner's own API
// key only), so the page asks the profile. The API key screen is Settings >
// Inference's own form, so the page carries that page's defaults and providers.
import { shellProfile } from '#lib/server/host.js';
import { shellInferenceController } from '#lib/server/inference.js';
import { ownedInference } from '#lib/server/inference-owned.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => ({
  hosted: (await shellProfile()) === 'cloud',
  // Owner only; a refusal just means no key form here.
  inference: await ownedInference(
    event.locals,
    async (_owner, session) => {
      const page = await shellInferenceController().load(session, null);
      return { defaults: page.defaults, providers: page.providers };
    },
    event,
  ).catch(() => null),
});
