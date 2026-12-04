import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('tenancy', {
  entries: [
    'i18n/catalog',
    'decorators',
    'testing',
    'ui',
    'playground',
    {
      name: 'adapters/index',
      source: 'src/adapters/index.ts',
    }, 'i18n/catalogs'],
  svelte: 'svelte',
});
