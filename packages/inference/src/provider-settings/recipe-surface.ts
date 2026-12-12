/**
 * The `inference.settings` recipe for a host's recipe-surface mount
 * (`createRecipeSurfaceMount`): one resolver over the application database,
 * registered behind the endpoint guard so stored endpoints are re-checked at
 * use.
 */
import type {
  RecipeSurfaceDefinition,
  RecipeSurfaceHost,
} from '@happyvertical/smrt-core/operation-surface';
import {
  createUserInferenceResolver,
  registerUserInferenceResolver,
  type UserInferenceResolver,
  type UserInferenceResolverOptions,
} from '../resolver.js';
import { INFERENCE_PERMISSION_DEFINITIONS } from '../settings/preferences.js';
import { guardInferenceEndpoints } from './endpoints.js';
import {
  INFERENCE_SETTINGS_OPERATIONS,
  INFERENCE_SETTINGS_READ_PERMISSION,
} from './operations.js';
import {
  createInferenceSettingsSurface,
  type InferenceSettingsSurfaceOptions,
} from './surface.js';

export interface InferenceSettingsRecipeSurfaceOptions {
  /**
   * Operator-allowed OpenAI-compatible base URLs. Operator configuration
   * only: never fill this from a request or the database.
   */
  allowedBaseUrls?: readonly string[];
  /** The operator's hosted gateway endpoints; never offered as choices. */
  hostedBaseUrls?: readonly string[];
}

type RecipeSurface = Awaited<ReturnType<RecipeSurfaceDefinition['create']>>;

export function inferenceSettingsRecipeSurface(
  options: InferenceSettingsRecipeSurfaceOptions = {},
): RecipeSurfaceDefinition {
  let pending: Promise<UserInferenceResolver> | undefined;
  const build = async (host: RecipeSurfaceHost) => {
    const resolver = createUserInferenceResolver({
      db: (await host.database()) as UserInferenceResolverOptions['db'],
      masterKeyProvider: () => host.secretMasterKey(),
    });
    registerUserInferenceResolver(
      guardInferenceEndpoints(resolver, options.allowedBaseUrls, {
        hostedBaseUrls: options.hostedBaseUrls,
      }),
    );
    return resolver;
  };
  /** Built once: the cache and the process registration must be one. */
  const resolverFor = (host: RecipeSurfaceHost) => {
    pending ??= build(host).catch((error: unknown) => {
      pending = undefined;
      throw error;
    });
    return pending;
  };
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
    init: async (host) => {
      await resolverFor(host);
    },
    create: async (host, hooks) =>
      createInferenceSettingsSurface({
        resolver: await resolverFor(host),
        allowedBaseUrls: options.allowedBaseUrls,
        ...(hooks as Pick<
          InferenceSettingsSurfaceOptions,
          'permit' | 'around'
        >),
      }) as RecipeSurface,
  };
}
