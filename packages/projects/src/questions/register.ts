/**
 * Self-registration for the questions-only entry: the subset manifest, inlined
 * by the bundler. It must not import `../__smrt-register__.js`, which would
 * register every model of the package.
 */
import { ObjectRegistry } from '@happyvertical/smrt-core';
import manifest from '../manifest/questions.manifest.json' with {
  type: 'json',
};

ObjectRegistry.registerPackageManifest(
  manifest as unknown as Parameters<
    typeof ObjectRegistry.registerPackageManifest
  >[0],
);
