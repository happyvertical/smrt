/**
 * The `inference.settings` recipe for a host's recipe-surface mount
 * (`createRecipeSurfaceMount`). The host owns inference registration and
 * passes the resolver that owns the settings and cache.
 */
import type { RecipeSurfaceDefinition } from '@happyvertical/smrt-core/operation-surface';
import type { UserInferenceResolver } from '../resolver.js';
import { INFERENCE_PERMISSION_DEFINITIONS } from '../settings/preferences.js';
import {
  INFERENCE_SETTINGS_OPERATIONS,
  INFERENCE_SETTINGS_READ_PERMISSION,
} from './operations.js';
import {
  createInferenceSettingsSurface,
  type InferenceSettingsSurfaceOptions,
} from './surface.js';

export interface InferenceSettingsRecipeSurfaceOptions {
  /** The application's existing settings resolver, e.g. `host.userResolver()`. */
  resolver: UserInferenceResolver;
  /**
   * Operator-allowed OpenAI-compatible base URLs. Operator configuration
   * only: never fill this from a request or the database.
   */
  allowedBaseUrls?: readonly string[];
}

type RecipeSurface = Awaited<ReturnType<RecipeSurfaceDefinition['create']>>;

export function inferenceSettingsRecipeSurface(
  options: InferenceSettingsRecipeSurfaceOptions,
): RecipeSurfaceDefinition {
  return {
    recipeId: 'inference.settings',
    operations: INFERENCE_SETTINGS_OPERATIONS,
    permissions: [
      {
        slug: INFERENCE_SETTINGS_READ_PERMISSION,
        category: 'inference',
        name: 'Read Inference Settings',
        description: 'See the provider and model in use, never a stored key',
      },
      ...INFERENCE_PERMISSION_DEFINITIONS,
    ],
    create: async (_host, hooks) =>
      createInferenceSettingsSurface({
        resolver: options.resolver,
        allowedBaseUrls: options.allowedBaseUrls,
        ...(hooks as Pick<
          InferenceSettingsSurfaceOptions,
          'permit' | 'around'
        >),
      }) as RecipeSurface,
  };
}
