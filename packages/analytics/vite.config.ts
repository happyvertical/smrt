import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('analytics', {
  entries: ['i18n/catalog', 'playground', 'ui', 'browser', 'observability', 'i18n/catalogs'],
  svelte: 'svelte',
});
