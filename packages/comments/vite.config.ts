import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('comments', { svelte: 'svelte', entries: [
        { name: 'i18n/catalog', source: 'src/i18n/catalog.ts' },'participation', 'i18n/catalogs'] });
