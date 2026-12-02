import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('events', {
  entries: ['i18n/catalog', 'utils', 'ui', 'playground'],
  svelte: 'svelte',
});
