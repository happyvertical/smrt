import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('subscriptions', {
  svelte: 'svelte',
 entries: [{ name: 'i18n/catalog', source: 'src/i18n/catalog.ts' }, { name: 'i18n/component-messages', source: 'src/i18n/component-messages.ts' }, 'i18n/catalogs'],
});
