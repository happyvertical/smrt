import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('agents', {
  svelte: 'svelte',
  entries: [
    { name: 'i18n/catalog', source: 'src/i18n/catalog.ts' },
    'playground',
    'summary-article',
    'ui',
    {
      name: 'vite-plugin',
      source: 'src/vite-plugin.ts',
    },
    {
      name: 'server',
      source: 'src/server/index.ts',
    },
    {
      name: 'server/action-types',
      source: 'src/server/action-types.ts',
    }, 'i18n/catalogs'],
});
