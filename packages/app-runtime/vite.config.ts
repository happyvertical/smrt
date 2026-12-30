import type { UserConfig } from 'vite';
import { createPackageConfig } from '../../vite.config.base.js';

const baseConfig = createPackageConfig('app-runtime', {
  entries: [
    'sveltekit',
    'sveltekit-runtime',
    'windows-storage',
    'vault-recovery',
    'vault-device-key',
    'vault-key-generation',
    'device-entitlements',
    'service-account',
    'vault-device-transfer',
    'vault-key-store',
    'vault-key-lifecycle',
    'i18n/catalogs',
  ],
  // Fake Windows runtime for the custody tests; never published.
  dtsExclude: ['src/test-support/**'],
});

/**
 * `@sveltejs/kit` is an optional peer used only by the `./sveltekit` entry.
 * It must resolve to the consumer's single copy: SvelteKit recognizes
 * `redirect()` / `fail()` results by class identity, so bundling it would
 * silently break form actions.
 */
export default async (
  env: Parameters<typeof baseConfig>[0],
): Promise<UserConfig> => {
  const config = await baseConfig(env);
  const rollupOptions = config.build?.rollupOptions ?? {};
  const external = rollupOptions.external;
  return {
    ...config,
    build: {
      ...config.build,
      rollupOptions: {
        ...rollupOptions,
        external: [
          ...(Array.isArray(external) ? external : external ? [external] : []),
          // Resolve the target's native Keychain binding at runtime.
          '@napi-rs/keyring',
          /^@sveltejs\/kit(\/|$)/,
        ] as (string | RegExp)[],
      },
    },
  };
};
