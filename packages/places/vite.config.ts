import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('places', {
  entries: ['i18n/catalog', 'utils', 'i18n/catalogs'],
});
