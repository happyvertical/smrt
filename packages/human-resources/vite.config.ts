import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('human-resources', {
  entries: ['i18n/catalog', 'ui', 'i18n/catalogs'],
  svelte: 'svelte',
});
