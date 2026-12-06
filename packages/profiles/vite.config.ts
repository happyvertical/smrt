import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('profiles', {
  entries: [
    'i18n/catalog',
    'utils',
    {
      name: 'internal/oidc-provisioning',
      source: 'src/internal/oidc-provisioning.ts',
    }, 'i18n/catalogs'],
});
