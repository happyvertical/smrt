import { ASSETS_ROUTE_MODULE } from './route-module.js';
import playground from './svelte/playground.js';

const routeModule = {
  ...ASSETS_ROUTE_MODULE,
  routes: {
    manager: ASSETS_ROUTE_MODULE.routes.manager,
  },
};

export default {
  packageName: '@happyvertical/smrt-assets',
  displayName: 'Assets',
  displayNameKey: 'assets.metadata.assets',
  description:
    'Workbench surfaces for asset browsing, selection, organization, and package previews.',
  descriptionKey:
    'assets.metadata.workbench_surfaces_for_asset_browsing_selection_organization_and_package_previews',
  routeModules: [routeModule],
  recommendedCommands: [
    {
      id: 'assets:test',
      label: 'Test',
      labelKey: 'assets.metadata.test',
      command: 'pnpm --filter @happyvertical/smrt-assets test',
    },
    {
      id: 'assets:typecheck',
      label: 'Typecheck',
      labelKey: 'assets.metadata.typecheck',
      command: 'pnpm --filter @happyvertical/smrt-assets typecheck',
    },
  ],
  examples: [
    {
      id: 'assets:playground',
      title: 'Assets playground module',
      titleKey: 'assets.metadata.assets_playground_module',
      path: 'src/svelte/playground.ts',
      source: 'playground',
    },
  ],
};

export { playground };
