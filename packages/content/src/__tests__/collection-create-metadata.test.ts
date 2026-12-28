import { getTestDatabase } from '@happyvertical/smrt-core';
import { expect, it } from 'vitest';
import type { ContentContributionChannel } from '../content-contribution-config';
import { ContentContributionTypeCollection } from '../content-contribution-types';
import { ContentGovernanceProfileCollection } from '../content-governance-profiles';

const metadata = { source: { labels: ['editorial'], active: true } };
const channels: ContentContributionChannel[] = ['web', 'email'];
const promotion = {
  targetContentType: 'article',
  targetContentStatus: 'draft',
} as const;
const requirements = [{ policyKey: 'safety', blocking: true }];

it.each([
  {
    key: 'structured',
    typeFields: { metadata, allowedChannels: channels, promotion },
    profileFields: { metadata, requirements },
  },
  {
    key: 'serialized',
    typeFields: {
      metadata: JSON.stringify(metadata),
      allowedChannels: JSON.stringify(channels),
      promotion: JSON.stringify(promotion),
    },
    profileFields: {
      metadata: JSON.stringify(metadata),
      requirements: JSON.stringify(requirements),
    },
  },
  {
    key: 'omitted',
    typeFields: { promotion },
    profileFields: {},
  },
])('reloads a contribution type and governance profile with $key metadata', async ({
  key,
  typeFields,
  profileFields,
}) => {
  const db = await getTestDatabase({
    type: 'sqlite',
    url: ':memory:',
    classes: [
      'ContentContributionType',
      'ContentGovernanceAssignment',
      'ContentGovernancePolicy',
      'ContentGovernanceProfile',
    ],
  });
  try {
    const types = await ContentContributionTypeCollection.create({ db });
    const profiles = await ContentGovernanceProfileCollection.create({ db });
    const createdType = await types.create({ key, ...typeFields });
    const createdProfile = await profiles.create({ key, ...profileFields });

    const [reloadedType, reloadedProfile] = await Promise.all([
      types.get({ key }, { cache: false }),
      profiles.get({ key }, { cache: false }),
    ]);
    expect(reloadedType?.id).toBe(createdType.id);
    expect(reloadedProfile?.id).toBe(createdProfile.id);

    const expectedMetadata = key === 'omitted' ? {} : metadata;
    const storedMetadata = JSON.stringify(expectedMetadata);
    expect(reloadedType?.metadata).toBe(storedMetadata);
    expect(reloadedProfile?.metadata).toBe(
      key === 'omitted' ? '' : storedMetadata,
    );
    expect(reloadedType?.toDefinition()).toMatchObject({
      metadata: expectedMetadata,
      allowedChannels: key === 'omitted' ? ['web'] : channels,
      promotion,
    });
    expect(reloadedProfile?.toDefinition()).toMatchObject({
      metadata: expectedMetadata,
      requirements: key === 'omitted' ? [] : requirements,
    });

    if (key === 'structured') {
      await expect(
        types.create({ key: 'invalid', metadata }),
      ).rejects.toMatchObject({
        cause: {
          message: expect.stringContaining(
            'must define promotion.targetContentType',
          ),
        },
      });
      await expect(
        profiles.create({
          key: 'invalid',
          metadata,
          requirements: [{ policyKey: 'missing-policy' }],
        }),
      ).rejects.toMatchObject({
        cause: { message: expect.stringContaining('missing-policy') },
      });
      expect(await types.get({ key: 'invalid' }, { cache: false })).toBeNull();
      expect(
        await profiles.get({ key: 'invalid' }, { cache: false }),
      ).toBeNull();
    }
  } finally {
    await db.close?.();
  }
});
