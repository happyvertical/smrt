/**
 * Self-registration for the questions-only entry. The bundler inlines the
 * subset shape and the package's release version. Importing
 * `../__smrt-register__.js` would register every model of the package.
 */
import { ObjectRegistry } from '@happyvertical/smrt-core';
import packageJson from '../../package.json' with { type: 'json' };
import manifest from '../manifest/questions.manifest.json' with {
  type: 'json',
};

ObjectRegistry.registerPackageManifest({
  ...manifest,
  packageVersion: packageJson.version,
} as unknown as Parameters<typeof ObjectRegistry.registerPackageManifest>[0]);
