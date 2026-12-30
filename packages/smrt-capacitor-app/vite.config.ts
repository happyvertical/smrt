import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('smrt-capacitor-app', {
  entries: ['config', 'bundle', 'validate', 'storage', 'device', 'release', 'cli'],
});
