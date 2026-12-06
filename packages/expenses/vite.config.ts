import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('expenses', { entries: [{ name: 'i18n/catalog', source: 'src/i18n/catalog.ts' }, { name: 'i18n/component-messages', source: 'src/i18n/component-messages.ts' }, 'ui', 'playground', 'i18n/catalogs'], svelte: 'svelte' });
