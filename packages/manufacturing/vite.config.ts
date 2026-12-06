import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('manufacturing', {
  entries: ['i18n/catalog', 'ui', 'views', 'i18n/catalogs'],
  svelte: 'svelte',
});
