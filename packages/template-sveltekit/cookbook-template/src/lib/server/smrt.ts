import { createCookbookApplication } from '@happyvertical/smrt-template-sveltekit/host/server';
import { app } from 'virtual:smrt-cookbook-app';
import { name } from '../../../package.json';
import { createNativeRecipes } from './native-recipes.js';
import { activationLoaders, activationManifest } from './smrt-register';
import './settings-registry';

// These package tables are needed to open StockService collections, before
// any owning commands have been approved for a tenant.
const nativeStorage = [
  '@happyvertical/smrt-inventory:StockOperationReceipt',
  '@happyvertical/smrt-inventory:Lot',
  '@happyvertical/smrt-inventory:LotStockLevel',
];

const nativeRecipes = await createNativeRecipes(async (tenantId, recipeId, bindingId, tx) =>
  host.recipeSurfaces?.bindingSettings(tenantId, recipeId, bindingId, tx),
);

export const host: ReturnType<typeof createCookbookApplication> = createCookbookApplication({
  packageName: name,
  app,
  onboarding: true,
  lazyActivation: {
    manifest: activationManifest,
    loaders: activationLoaders,
    scope: name,
    ...(nativeRecipes && {
      alwaysOn: [
        ...Object.keys(activationManifest.models).filter((id) =>
          /^@happyvertical\/smrt-(users|profiles|tenancy|chat|approvals|preferences|inference|secrets|jobs|languages):/.test(id),
        ),
        ...nativeStorage,
      ],
    }),
  },
  nativeRecipes,
});
export const runtime = host.runtime;
