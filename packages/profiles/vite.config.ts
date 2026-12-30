import { createPackageConfig } from '../../vite.config.base.js';

const baseConfig = createPackageConfig('profiles', {
  entries: [
    'i18n/catalog',
    'utils',
    'identity-normalization',
    'identity',
    'server-auth',
    'server-auth-browser',
    {
      name: 'internal/oidc-provisioning',
      source: 'src/internal/oidc-provisioning.ts',
    }, 'i18n/catalogs'],
});

// Preserve the provider boundary in emitted modules. Shared bundler helpers must
// not make portable Person collections import a Node-only Nostr provider chunk.
export default async (env: Parameters<typeof baseConfig>[0]) => {
  const config = await baseConfig(env);
  const options = config.build?.rollupOptions ?? {};
  const output = options.output;
  const external = options.external;
  const preserve = (value: object = {}) => ({
    ...value,
    preserveModules: true,
    preserveModulesRoot: 'src',
    entryFileNames: '[name].js',
  });
  return {
    ...config,
    build: {
      ...config.build,
      rollupOptions: {
        ...options,
        external: [
          ...(Array.isArray(external) ? external : external ? [external] : []),
          /^@noble\//,
          'bech32',
        ] as (string | RegExp)[],
        output: Array.isArray(output) ? output.map(preserve) : preserve(output),
      },
    },
  };
};
