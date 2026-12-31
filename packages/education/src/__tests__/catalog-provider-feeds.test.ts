import { describe, expect, it } from 'vitest';
import type { CatalogSyncCheckpoint } from '../catalog-contracts.js';
import {
  type AuthorizedCatalogFeed,
  AuthorizedCatalogFeedAdapter,
  type CatalogProviderId,
  createCk12Adapter,
  createIllustrativeMathematicsAdapter,
  createOerCommonsAdapter,
  openCatalogProviderFeedRequirements,
  type ProviderFeedRequirement,
  type StandardOpenCatalogProviderId,
} from '../catalog-provider-feeds.js';
import {
  type HearthCatalogProviderId,
  providerFeedRequirements,
} from '../hearth-catalog-providers.js';
import * as education from '../index.js';

const checkpoint: CatalogSyncCheckpoint = {
  providerId: 'custom-open-provider',
  complete: false,
  importedCount: 0,
  failures: [],
};

describe('neutral catalog provider feeds', () => {
  it('defines openCatalogProviderFeedRequirements without hearth or class-crunchlabs coupling', () => {
    const ids = openCatalogProviderFeedRequirements.map(
      (entry) => entry.providerId,
    );
    expect(ids).toEqual(['illustrative-mathematics', 'ck12', 'oer-commons']);
    for (const entry of openCatalogProviderFeedRequirements) {
      expect(entry.providerId).not.toContain('crunchlabs');
      expect(entry.providerId).not.toContain('hearth');
      expect(entry.requirement.toLowerCase()).not.toContain('crunchlabs');
      expect(entry.requirement.toLowerCase()).not.toContain('hearth');
    }

    // Backwards-compatible Hearth shim still preserves the legacy 4th entry.
    const legacyIds: readonly HearthCatalogProviderId[] =
      providerFeedRequirements.map((entry) => entry.providerId);
    expect(legacyIds).toContain('class-crunchlabs');
  });

  it('supports arbitrary CatalogProviderId values and custom feedRequirements', async () => {
    type CustomProviderId = 'khan-open' | StandardOpenCatalogProviderId;
    const providerId: CatalogProviderId = 'khan-open';
    const customRequirements: readonly ProviderFeedRequirement<CustomProviderId>[] =
      [
        {
          providerId: 'khan-open',
          requirement:
            'Partner-approved Khan Open metadata feed and signed license terms.',
        },
      ];

    const unconfigured = new AuthorizedCatalogFeedAdapter<CustomProviderId>(
      'khan-open',
      undefined,
      customRequirements,
    );
    await expect(unconfigured.enumerate({ checkpoint })).resolves.toMatchObject(
      {
        records: [],
        complete: false,
        paused: true,
        exclusions: [
          {
            code: 'provider_feed_not_configured',
            message:
              'Partner-approved Khan Open metadata feed and signed license terms.',
          },
        ],
      },
    );

    const feed: AuthorizedCatalogFeed<CatalogProviderId> = {
      providerId,
      metadataFeedUrl: 'https://partner.example/feed.json',
      termsAccepted: true,
      async enumerate() {
        return {
          complete: true,
          records: [
            {
              providerId,
              stableId: 'khan-algebra-1',
              revision: 'r1',
              canonicalUrl: 'https://partner.example/algebra-1',
              title: 'Algebra 1',
              licenseEvidence: { state: 'verified' },
              visibility: 'catalog',
            },
          ],
        };
      },
    };

    const configured = new AuthorizedCatalogFeedAdapter(
      providerId,
      feed,
      customRequirements,
    );
    await expect(configured.enumerate({ checkpoint })).resolves.toMatchObject({
      complete: true,
      records: [{ providerId: 'khan-open', stableId: 'khan-algebra-1' }],
    });
  });

  it('exports neutral feed symbols from the package root alongside backwards-compatible shims', () => {
    expect(education.AuthorizedCatalogFeedAdapter).toBe(
      AuthorizedCatalogFeedAdapter,
    );
    expect(education.openCatalogProviderFeedRequirements).toBe(
      openCatalogProviderFeedRequirements,
    );
    expect(education.createIllustrativeMathematicsAdapter).toBe(
      createIllustrativeMathematicsAdapter,
    );
    expect(education.createCk12Adapter).toBe(createCk12Adapter);
    expect(education.createOerCommonsAdapter).toBe(createOerCommonsAdapter);
    expect(education.providerFeedRequirements).toBe(providerFeedRequirements);
  });
});
