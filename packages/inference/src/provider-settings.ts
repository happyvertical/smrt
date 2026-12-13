/**
 * `@happyvertical/smrt-inference/provider-settings`: a tenant's and a user's
 * text provider, model and write-only API key, with REST, MCP, CLI and WebMCP
 * projections from one list. Node-only.
 *
 * @packageDocumentation
 */
import './__smrt-register__.js';

export {
  createOperationRestClient,
  OperationError,
  operationCliUsage,
  parseOperationCommand,
} from '@happyvertical/smrt-core/operation-surface';
export {
  createInferenceEndpointPolicy,
  guardInferenceEndpoints,
  type InferenceEndpointPolicy,
  normalizeInferenceBaseUrl,
} from './provider-settings/endpoints.js';
export * from './provider-settings/operations.js';
export {
  type InferenceSettingsRecipeSurfaceOptions,
  inferenceSettingsRecipeSurface,
} from './provider-settings/recipe-surface.js';
export {
  createInferenceSettingsSurface,
  type InferenceSettingsSurface,
  type InferenceSettingsSurfaceOptions,
} from './provider-settings/surface.js';
export {
  createUserInferenceResolver,
  registerUserInferenceResolver,
} from './resolver.js';
