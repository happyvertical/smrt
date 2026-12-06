import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('reports', {
  svelte: 'svelte',
  entries: [
    'i18n/catalog',
    'playground',
    'aggregate',
    'compiler',
    'decorators',
    'refresh',
    'scheduler',
    'state',
    'spec',
    'display',
    'i18n/catalogs',
  ],
});
