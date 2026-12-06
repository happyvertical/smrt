import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('events', {
  entries: ['i18n/catalog', 'utils', 'ui', 'playground', 'i18n/catalogs'],
  svelte: 'svelte',
});
