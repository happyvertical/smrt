import { createInferenceSettingsPage } from '@happyvertical/smrt-template-sveltekit/host/settings';
import type { RequestEvent } from '@sveltejs/kit';
import { nativeLanguageSnapshot } from '#lib/server/i18n.js';
import { inferenceSettingsController } from '#lib/server/settings.js';
import type { Actions, PageServerLoad } from './$types';

const settings = createInferenceSettingsPage(inferenceSettingsController());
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
