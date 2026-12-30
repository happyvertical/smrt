import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('smrt-capacitor-app', {
  entries: [
    'config',
    'bundle',
    'validate',
    'storage',
    'device',
    'upload',
    'desktop',
    'sqlite',
    'local',
    'release',
    'cli',
  ],
});
