import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('smrt-app-mcp', {
  entries: ['sveltekit', 'auth', 'host-operations', 'audit-store', 'i18n/catalog', 'i18n/catalogs'],
});
