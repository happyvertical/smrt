import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('projects', {
  entries: [
    'i18n/catalog',
    'ui',
    'playground',
    'project-board-types',
    'i18n/catalogs',
    'questions',
    // Registration-free entries for browser screens and host tooling.
    'project-types',
    'questions/operations',
    'questions/cli',
    'work-item-surface/operations',
    'work-item-surface/cli',
  ],
  svelte: 'svelte',
});
