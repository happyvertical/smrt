import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('smrt-workbench', {
  entries: ['i18n/catalog', 'i18n/messages', 'vite', 'runtime', 'i18n/catalogs'],
  svelte: 'svelte',
});
