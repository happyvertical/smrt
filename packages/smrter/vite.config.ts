import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('smrter', {
  svelte: 'svelte',
  entries: [
    'server',
    { name: 'i18n/catalog', source: 'src/i18n/catalog.ts' },
    'i18n/catalogs',
  ],
});
