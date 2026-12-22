import type { AssistantApprovalView } from '@happyvertical/smrt-chat/assistant-turn';
import { createInferenceSettingsPage } from '@happyvertical/smrt-template-sveltekit/host/settings';
import { redirect } from '@sveltejs/kit';
import { nativeLanguageSnapshot } from '#lib/server/i18n.js';
import { host } from '#lib/server/smrt.js';
import type { PageServerLoad } from './$types';

// Connect AI shows AI settings' own key form here; saving posts to that page.
const inferenceSettings = createInferenceSettingsPage(host.inferenceSettings);

export const load: PageServerLoad = async (event) => {
  if (!event.locals.user) redirect(303, '/setup');
  const response = await host.prebuilt(event);
  if (!response.ok) throw new Error('Settings unavailable');
  const approvals = await host.assistant.GET({
    ...event,
    params: { ...event.params, path: 'approvals' },
  });
  if (!approvals.ok) throw new Error('Approvals unavailable');
  if (!event.locals.i18n) await nativeLanguageSnapshot(event);
  const { defaults, providers } = await inferenceSettings.load(event);
  return {
    inference: { defaults, providers },
    hasNativeRecipes: !!host.recipeSurfaces,
    canImportWorkbook: !!host.workbookImport && (await event.fetch('/api/recipes/approval')).ok,
    approvals: (await approvals.json()).approvals as AssistantApprovalView[],
    prebuilt: (await response.json()) as {
      enabled: boolean;
      revision: string | null;
    },
  };
};
