import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('fields', {
  entries: ['i18n/catalog', 'playground', 'policy'],
  svelte: 'svelte',
});
