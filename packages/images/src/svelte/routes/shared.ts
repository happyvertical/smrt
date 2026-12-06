import type {
  SmrtRouteDefinition,
  SmrtRouteNavigationItem,
} from '@happyvertical/smrt-types';

export const IMAGES_ROUTE_IDS = {
  studio: '@happyvertical/smrt-images:studio',
} as const;

export type ImagesRouteId =
  (typeof IMAGES_ROUTE_IDS)[keyof typeof IMAGES_ROUTE_IDS];

export type ImagesRouteNavigationItem = SmrtRouteNavigationItem;

export const IMAGES_ROUTE_META = {
  studio: {
    id: IMAGES_ROUTE_IDS.studio,
    title: 'Image Studio',
    titleKey: 'images.metadata.image_studio',
    description:
      'Browse images, run uploads, and hand off selected assets into the package-owned image editor surface.',
    descriptionKey:
      'images.metadata.browse_images_run_uploads_and_hand_off_selected_assets_into_the_package_owned_image_editor_surface',
    defaultPath: '/images',
    loadKind: undefined,
    nav: {
      label: 'Images',
      labelKey: 'images.metadata.images',
      description: 'Browse image assets and open the image editor.',
      descriptionKey:
        'images.metadata.browse_image_assets_and_open_the_image_editor',
      icon: 'image',
      order: 20,
      group: 'content',
    },
  } satisfies Omit<SmrtRouteDefinition, 'component'>,
} as const;

export function createImagesRouteNavigation(
  mounts: Partial<Record<ImagesRouteId, string>> = {},
): ImagesRouteNavigationItem[] {
  return [IMAGES_ROUTE_META.studio].map((route) => ({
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

export const IMAGES_DEFAULT_ROUTE_NAVIGATION = createImagesRouteNavigation();
