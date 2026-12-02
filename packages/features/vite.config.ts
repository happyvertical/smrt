import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('features', {
  entries: ['i18n/catalog'],
  svelte: 'svelte',
});
