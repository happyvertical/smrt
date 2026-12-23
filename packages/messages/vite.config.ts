import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('messages', {
  entries: [
        { name: 'i18n/catalog', source: 'src/i18n/catalog.ts' },
    // Stable private host entries keep Node-only primitives outside browser graphs.
    'host',
    'host.browser',
    'ui',
    'connect',
    'playground',
    // Explicit provider entry points (#1979): the only modules allowed to
    // reference the provider SDK wrappers (@happyvertical/email//messages).
    { name: 'providers/email', source: 'src/providers/email.ts' },
    { name: 'providers/slack', source: 'src/providers/slack.ts' },
    { name: 'providers/telnyx', source: 'src/providers/telnyx.ts' },
    { name: 'providers/twitter', source: 'src/providers/twitter.ts' },
    { name: 'providers/all', source: 'src/providers/all.ts' }, 'i18n/catalogs'],
  svelte: 'svelte',
});
