import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('smrt-web', {
  entries: [
    'bearer-fetch',
    'webmcp',
    'intents',
    'ai',
    'webmcp-tool-names',
    'webmcp-page-tools',
  ],
});
