import type {
  SmrtRouteDefinition,
  SmrtRouteModule,
} from '@happyvertical/smrt-types';
import { ImageStudioRoute } from './svelte/routes/index.js';
import {
  createImagesRouteNavigation,
  IMAGES_DEFAULT_ROUTE_NAVIGATION,
  IMAGES_ROUTE_IDS,
  IMAGES_ROUTE_META,
  type ImagesRouteId,
  type ImagesRouteNavigationItem,
} from './svelte/routes/shared.js';

export type { ImagesRouteId, ImagesRouteNavigationItem };
export {
  createImagesRouteNavigation,
  IMAGES_DEFAULT_ROUTE_NAVIGATION,
  IMAGES_ROUTE_IDS,
  IMAGES_ROUTE_META,
  ImageStudioRoute,
};

export interface ImagesRouteDefinitions {
  studio: SmrtRouteDefinition;
}

export type ImagesRouteModule = Omit<SmrtRouteModule, 'routes'> & {
  routes: ImagesRouteDefinitions;
};

export const IMAGES_ROUTE_MODULE: ImagesRouteModule = {
  packageName: '@happyvertical/smrt-images',
  displayName: 'Images',
  displayNameKey: 'images.metadata.images',
  description:
    'Package-owned route surface for image acquisition, browsing, and editing.',
  descriptionKey:
    'images.metadata.package_owned_route_surface_for_image_acquisition_browsing_and_editing',
  routes: {
    studio: {
      ...IMAGES_ROUTE_META.studio,
      component: ImageStudioRoute,
      tags: ['images', 'media', 'admin'],
    },
  },
};

export default IMAGES_ROUTE_MODULE;
