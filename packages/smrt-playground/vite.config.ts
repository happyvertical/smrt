import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('smrt-playground', {
  entries: ['vite', 'runtime', 'i18n/catalog', 'i18n/catalogs'],
  svelte: 'svelte',
});
