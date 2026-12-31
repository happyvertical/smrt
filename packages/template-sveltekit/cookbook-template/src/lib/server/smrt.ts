import { app, explicitComposition } from 'virtual:smrt-cookbook-app';
import { createCookbookApplication } from '@happyvertical/smrt-template-sveltekit/host/server';
import { collectionDefinitions } from '@smrt/web';
import { name } from '../../../package.json';
import { createNativeRecipes, nativeStorageModels } from './native-recipes.js';
import { activationLoaders, activationManifest } from './smrt-register';
import './settings-registry';

const nativeRecipes = explicitComposition
  ? undefined
  : await createNativeRecipes(async (tenantId, recipeId, bindingId, tx) =>
      host.recipeSurfaces?.bindingSettings(tenantId, recipeId, bindingId, tx),
    );

export const host: ReturnType<typeof createCookbookApplication> =
  createCookbookApplication({
    packageName: name,
    app,
    onboarding: !explicitComposition,
    ...(explicitComposition && {
      compiledCollections: Object.values(collectionDefinitions),
    }),
    lazyActivation: {
      manifest: activationManifest,
      loaders: activationLoaders,
      scope: name,
      ...(nativeRecipes && {
        alwaysOn: [
          ...Object.keys(activationManifest.models).filter((id) =>
            /^@happyvertical\/smrt-(users|profiles|tenancy|chat|approvals|preferences|inference|secrets|jobs|languages):/.test(
              id,
            ),
          ),
          ...nativeStorageModels,
        ],
      }),
    },
    nativeRecipes,
  });
export const runtime = host.runtime;
