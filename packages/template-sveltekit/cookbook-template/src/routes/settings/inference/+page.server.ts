import { createInferenceSettingsPage } from '@happyvertical/smrt-template-sveltekit/host/settings';
import type { Actions, RequestEvent } from '@sveltejs/kit';
import { nativeLanguageSnapshot } from '#lib/server/i18n.js';
import { host } from '#lib/server/smrt.js';
import type { PageServerLoad } from './$types';

const settings = createInferenceSettingsPage(
  host.inferenceSettings,
  host.assistantSettings,
);

export const load: PageServerLoad = async (event) => {
  if (!event.locals.i18n) await nativeLanguageSnapshot(event);
  return settings.load(event);
};

export const actions: Actions = Object.fromEntries(
  Object.entries(settings.actions).map(([name, action]) => [
    name,
    async (event: RequestEvent) => {
      if (!event.locals.i18n) await nativeLanguageSnapshot(event);
      return action(event);
    },
  ]),
);
