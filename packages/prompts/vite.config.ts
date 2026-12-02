import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('prompts', {
  entries: [{ name: 'i18n/catalog', source: 'src/i18n/catalog.ts' }, 'i18n/catalogs'],
  svelte: 'svelte',
});
