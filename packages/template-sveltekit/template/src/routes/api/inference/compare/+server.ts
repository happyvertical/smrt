import { createInferenceHistoryRoutes } from '#lib/server/inference-settings-page.js';
import { inferenceSettingsController } from '#lib/server/settings.js';
import { runtime } from '#lib/server/smrt.js';

const handlers = createInferenceHistoryRoutes(
  inferenceSettingsController(),
  () => runtime.database(),
);
export const POST = handlers.POST;
