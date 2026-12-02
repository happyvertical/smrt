import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('support', {
  entries: ['i18n/catalog', 'i18n/catalogs'],
  svelte: 'svelte',
});
