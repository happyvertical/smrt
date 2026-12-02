import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('inventory', { svelte: 'svelte', entries: ['i18n/catalog', 'i18n/component-messages', 'i18n/catalogs'] });
