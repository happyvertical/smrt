import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('smrt-desktop', {
  entries: [
    // Node-only runtime bundler (`smrt desktop bundle`). The root entry must
    // never import it.
    { name: 'bundler', source: 'src/bundler/index.ts' },
    // Installer build (`smrt desktop build`). Node only; the root entry must
    // never import it.
    { name: 'builder', source: 'src/builder/index.ts' },
    // Assistant-plugin launcher (`runLauncher`). Node only; needs app-runtime.
    { name: 'launcher', source: 'src/launcher/index.ts' },
    { name: 'profile', source: 'src/profile/index.ts' },
    // LAN listener for paired clients (smrt#6326). Node only; opt-in.
    { name: 'lan', source: 'src/lan/index.ts' },
    // Outbound client of the access relay (smrt#6446). Node only; opt-in.
    { name: 'remote', source: 'src/remote/index.ts' },
    // Idle-sleep leases, folder picker and wrapper-exit watch for the sidecar
    // (smrt#6421). Node only.
    { name: 'host', source: 'src/host/index.ts' },
    'i18n/catalogs',
    { name: 'local-inference', source: 'src/local-inference/index.ts' },
    { name: 'model-bank', source: 'src/model-bank/index.ts' },
    { name: 'local-llama', source: 'src/local-llama/index.ts' },
    { name: 'managed-local-model', source: 'src/managed-local-model/index.ts' },
  ],
  // Test-only fixtures must not ship as published types.
  dtsExclude: ['src/testing/**', 'src/**/testing/**'],
});
