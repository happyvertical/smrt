import { createInferenceHistoryRoutes } from '@happyvertical/smrt-template-sveltekit/host/settings';
import { inferenceSettingsController } from '#lib/server/settings.js';
import { runtime } from '#lib/server/smrt.js';

const handlers = createInferenceHistoryRoutes(
  inferenceSettingsController(),
  () => runtime.database(),
);
export const POST = handlers.POST;
