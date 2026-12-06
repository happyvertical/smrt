import type {
  SmrtRouteDefinition,
  SmrtRouteNavigationItem,
} from '@happyvertical/smrt-types';

export const ASSETS_ROUTE_IDS = {
  manager: '@happyvertical/smrt-assets:manager',
} as const;

export type AssetsRouteId =
  (typeof ASSETS_ROUTE_IDS)[keyof typeof ASSETS_ROUTE_IDS];

export type AssetsRouteNavigationItem = SmrtRouteNavigationItem;

export const ASSETS_ROUTE_META = {
  manager: {
    id: ASSETS_ROUTE_IDS.manager,
    title: 'Asset Manager',
    titleKey: 'assets.metadata.asset_manager',
    description:
      'Manage uploads, browse the asset library, and review selection state from the package-owned asset management route.',
    descriptionKey:
      'assets.metadata.manage_uploads_browse_the_asset_library_and_review_selection_state_from_the_package_owned_asset_management_route',
    defaultPath: '/assets',
    loadKind: undefined,
    nav: {
      label: 'Assets',
      labelKey: 'assets.metadata.assets',
      description: 'Manage uploaded media and reusable files.',
      descriptionKey:
        'assets.metadata.manage_uploaded_media_and_reusable_files',
      icon: 'folder-image',
      order: 10,
      group: 'content',
    },
  } satisfies Omit<SmrtRouteDefinition, 'component'>,
} as const;

export function createAssetsRouteNavigation(
  mounts: Partial<Record<AssetsRouteId, string>> = {},
): AssetsRouteNavigationItem[] {
  return [ASSETS_ROUTE_META.manager].map((route) => ({
    routeId: route.id,
    href: mounts[route.id] ?? route.defaultPath,
    label: route.nav?.label ?? route.title,
    labelKey: route.nav?.labelKey ?? route.titleKey,
    description: route.nav?.description ?? route.description,
    descriptionKey: route.nav?.descriptionKey ?? route.descriptionKey,
    icon: route.nav?.icon,
    order: route.nav?.order,
    group: route.nav?.group,
  }));
}

export const ASSETS_DEFAULT_ROUTE_NAVIGATION = createAssetsRouteNavigation();
