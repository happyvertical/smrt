import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('inference', {
  entries: [
    'i18n/catalogs',
    { name: 'i18n/catalog', source: 'src/i18n/catalog.ts' },
    { name: 'i18n/presentation', source: 'src/i18n/presentation.ts' },
    { name: 'tier-request', source: 'src/tier-request.ts' },
    'node', 'resolver', 'gate', 'models', 'server',
    'local-apple',
    { name: 'agent-cli/test-support', source: 'src/agent-cli/test-support.ts' },
  ],
  svelte: 'svelte',
});
