import { createInferenceHistoryRoutes } from '@happyvertical/smrt-template-sveltekit/host/settings';
import { inferenceSettingsController } from '#lib/server/settings.js';
import { runtime } from '#lib/server/smrt.js';
export const { POST } = createInferenceHistoryRoutes(inferenceSettingsController(), () => runtime.database());
