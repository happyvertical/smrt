import { createPackageConfig } from '../../vite.config.base.js';
export default createPackageConfig('reactions', { svelte: 'svelte', entries: [
        { name: 'i18n/catalog', source: 'src/i18n/catalog.ts' },'server', 'i18n/catalogs'] });
