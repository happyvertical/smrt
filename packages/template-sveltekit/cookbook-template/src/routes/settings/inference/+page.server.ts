import { createInferenceSettingsPage } from '@happyvertical/smrt-template-sveltekit/host/settings';
import { host } from '#lib/server/smrt.js';
export const { load, actions } = createInferenceSettingsPage(
  host.inferenceSettings,
  host.assistantSettings,
);
