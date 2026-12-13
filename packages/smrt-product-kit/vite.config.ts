import { createPackageConfig } from '../../vite.config.base.js';

/**
 * One entry per kit subpath, each independent so a product bundles only the
 * features it enables. Add a subpath here and in `package.json` `exports`.
 */
export default createPackageConfig('smrt-product-kit', {
  svelte: 'svelte',
  entries: ['attention', 'i18n/catalog', 'i18n/messages', 'support', 'support-testing', 'support-operations', 'support-surface', 'errors', 'errors-browser', 'analytics', 'desktop', 'i18n/catalogs'],
});
