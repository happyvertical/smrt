import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('playbooks', {
  // `dist/index.d.ts` re-exports the preflight contract types from
  // `./preflight-types.js`, so that module must be emitted as its own build
  // entry or the packed tarball fails packed-export verification.
  entries: ['preflight-types', 'i18n/catalog', 'i18n/catalogs'],
});
