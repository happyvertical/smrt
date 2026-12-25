import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('commerce', {
  entries: [{ name: 'i18n/presentation-messages', source: 'src/i18n/presentation-messages.ts' }, { name: 'i18n/catalog', source: 'src/i18n/catalog.ts' }, { name: 'i18n/component-messages', source: 'src/i18n/component-messages.ts' }, 'ui', 'playground', 'invoices', 'cost-billing', 'money', 'seller-identity-form', 'i18n/catalogs'],
  svelte: 'svelte',
});
