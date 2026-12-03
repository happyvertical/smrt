import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('tags', {
  entries: ['i18n/catalog', 'utils', 'i18n/catalogs'],
});
