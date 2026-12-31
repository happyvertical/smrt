/**
 * Backwards-compatible shim for Hearth catalog provider presets.
 *
 * @deprecated Single-app Hearth preset; use neutral CatalogProviderId and openCatalogProviderFeedRequirements from @happyvertical/smrt-education and move app-specific provider registries into downstream src/lib/modules/ (#6632).
 */
import {
  openCatalogProviderFeedRequirements,
  type ProviderFeedRequirement,
} from './catalog-provider-feeds.js';

export type {
  AuthorizedCatalogFeed,
  OerCommonsRssConfig,
  ProviderFeedRequirement,
  ProviderMetadataFetch,
  ProviderMetadataResponse,
  PublicIllustrativeMathematicsK5Config,
} from './catalog-provider-feeds.js';
export {
  AuthorizedCatalogFeedAdapter,
  createCk12Adapter,
  createIllustrativeMathematicsAdapter,
  createOerCommonsAdapter,
  createOerCommonsRssAdapter,
  createPublicIllustrativeMathematicsK5Adapter,
} from './catalog-provider-feeds.js';

/**
 * Legacy Hearth-scoped catalog provider IDs.
 *
 * @deprecated Single-app Hearth preset; use neutral CatalogProviderId and openCatalogProviderFeedRequirements from @happyvertical/smrt-education and move app-specific provider registries into downstream src/lib/modules/ (#6632).
 */
export type HearthCatalogProviderId =
  | 'illustrative-mathematics'
  | 'ck12'
  | 'oer-commons'
  | 'class-crunchlabs';

/**
 * Legacy Hearth provider feed requirement list including single-app CrunchLabs entry.
 *
 * @deprecated Single-app Hearth preset; use neutral CatalogProviderId and openCatalogProviderFeedRequirements from @happyvertical/smrt-education and move app-specific provider registries into downstream src/lib/modules/ (#6632).
 */
export const providerFeedRequirements: readonly ProviderFeedRequirement<HearthCatalogProviderId>[] =
  [
    ...openCatalogProviderFeedRequirements,
    {
      providerId: 'class-crunchlabs',
      requirement:
        'Class CrunchLabs permission (pending). Until then the provider is operator-only; making it public is the operator’s single publicListing switch (see createClassCrunchLabsCatalogAdapter).',
    },
  ];
