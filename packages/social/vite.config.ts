import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('social', {
  entries: ['i18n/catalog', 'server', 'connect', 'publish-policy', 'i18n/catalogs'],
  svelte: 'svelte',
});
