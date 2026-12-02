import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('support', {
  entries: ['i18n/catalog'],
  svelte: 'svelte',
});
