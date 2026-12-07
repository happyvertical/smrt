import { createPackageConfig } from '../../vite.config.base.js';

export default createPackageConfig('projects', {
  entries: [
    'i18n/catalog',
    'ui',
    'playground',
    'project-board-types',
    'i18n/catalogs',
    'questions',
  ],
  svelte: 'svelte',
});
