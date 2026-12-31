/** Historical reads use their own permission, independent of an app's model grants. */
import { mountMcpAppRoute } from '@happyvertical/smrt-app-mcp/sveltekit';
import {
  createInferenceHistoryMcpTools,
  createInferenceTranscriptMcpTool,
} from '@happyvertical/smrt-inference/server';
import { inferenceSettingsController } from '#lib/server/settings.js';
import { runtime } from '#lib/server/smrt.js';

export const POST = mountMcpAppRoute({
  runtime,
  models: [],
  requiredScopes: ['inference.customize'],
  effects: ['read'],
  workflowTools: [
    ...createInferenceHistoryMcpTools(inferenceSettingsController()),
    createInferenceTranscriptMcpTool(() => runtime.database()),
  ],
});
