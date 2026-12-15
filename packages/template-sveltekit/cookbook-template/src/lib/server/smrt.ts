import { createCookbookApplication } from '@happyvertical/smrt-template-sveltekit/host/server';
import { app, explicitComposition } from 'virtual:smrt-cookbook-app';
import { activationLoaders, activationManifest } from './smrt-register';
import { name } from '../../../package.json';
import './settings-registry';

export const host = createCookbookApplication({
  packageName: name,
  onboarding: !explicitComposition,
  ...(explicitComposition ? { app } : {}),
  lazyActivation: { manifest: activationManifest, loaders: activationLoaders, scope: name },
});
export const runtime = host.runtime;
