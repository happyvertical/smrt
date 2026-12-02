import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('webhooks', {
  entries: ['i18n/catalog', 'admin', 'i18n/catalogs'],
  svelte: 'svelte',
});
