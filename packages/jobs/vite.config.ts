import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('jobs', {
  svelte: 'svelte',
  entries: [{ name: 'i18n/catalog', source: 'src/i18n/catalog.ts' }, 'runner', 'ui', 'playground', 'worker-liveness-thread', 'i18n/catalogs'],
});
