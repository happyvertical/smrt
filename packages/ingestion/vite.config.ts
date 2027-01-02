import { createPackageConfig } from '../../vite.config.base.js';
export default createPackageConfig('ingestion', {
  svelte: 'svelte',
  entries: ['i18n/catalog', 'dto', 'models', 'server', 'local-intake', 'extraction-worker', 'execution', 'proposals', 'i18n/catalogs'],
  dtsExclude: ['src/test-support/**'],
});
