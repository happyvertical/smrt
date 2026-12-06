import { createInferenceSettingsPage } from "@happyvertical/smrt-template-sveltekit/host/settings";
import { inferenceSettingsController } from "#lib/server/settings.js";
import { nativeLanguageSnapshot } from "#lib/server/i18n.js";
import type { Actions, PageServerLoad } from "./$types";
import type { RequestEvent } from "@sveltejs/kit";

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
