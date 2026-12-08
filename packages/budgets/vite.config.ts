import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('budgets', {
  entries: ['i18n/catalog', 'i18n/catalogs'],
});
