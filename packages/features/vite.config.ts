import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('features', {
  entries: ['i18n/catalog', 'i18n/catalogs'],
  svelte: 'svelte',
});
