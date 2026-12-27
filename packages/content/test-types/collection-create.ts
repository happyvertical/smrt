import {
  type ContentContributionType,
  ContentContributionTypeCollection,
  type ContentGovernanceProfile,
  ContentGovernanceProfileCollection,
} from '@happyvertical/smrt-content';
import type { SmrtCollection } from '@happyvertical/smrt-core';
import { expectTypeOf } from 'vitest';

class ExtendedProfiles extends ContentGovernanceProfileCollection {
  override create(
    ...args: Parameters<ContentGovernanceProfileCollection['create']>
  ) {
    return super.create(...args);
  }
}

async function checkCreate(
  types: ContentContributionTypeCollection,
  profiles: ExtendedProfiles,
) {
  const type = await types.create(
    {
      key: 'letters',
      metadata: { form: { label: 'Letters' } },
      allowedChannels: ['web', 'email'],
      promotion: { targetContentType: 'article', targetContentStatus: 'draft' },
      intakeRules: '{}',
      tenantId: null,
      customField: true,
    },
    {},
  );
  expectTypeOf(type).toEqualTypeOf<ContentContributionType>();
  expectTypeOf(type.metadata).toEqualTypeOf<string>();
  expectTypeOf(type.getMetadata()).toEqualTypeOf<Record<string, unknown>>();
  await types.create({ metadata: '{}', allowedChannels: '[]', promotion: '{}' });
  await types.create({});

  const profile = await profiles.create(
    {
      key: 'desk',
      requirements: [{ policyKey: 'safety', blocking: true }],
      metadata: { audience: ['editors'] },
      tenantId: null,
      customField: true,
    },
    {},
  );
  expectTypeOf(profile).toEqualTypeOf<ContentGovernanceProfile>();
  expectTypeOf(profile.metadata).toEqualTypeOf<string>();
  expectTypeOf(profile.getMetadata()).toEqualTypeOf<Record<string, unknown>>();
  await profiles.create({ metadata: '{}', requirements: '[]' });
  await profiles.create({});

  // @ts-expect-error Metadata must be a record or a JSON string.
  await types.create({ metadata: 123 });
  // @ts-expect-error Channels remain restricted to the named channels.
  await types.create({ allowedChannels: ['sms'] });
  // @ts-expect-error Promotion retains its target status union.
  await types.create({ promotion: { targetContentStatus: 'published' } });
  // @ts-expect-error Metadata must be a record or a JSON string.
  await profiles.create({ metadata: ['editors'] });
  // @ts-expect-error Each structured requirement needs a policy key.
  await profiles.create({ requirements: [{ blocking: true }] });
  // @ts-expect-error Named model fields retain their original types.
  await profiles.create({ key: 123 });

  expectTypeOf(types.update).toEqualTypeOf<
    SmrtCollection<ContentContributionType>['update']
  >();
  expectTypeOf(types.getOrUpsert).toEqualTypeOf<
    SmrtCollection<ContentContributionType>['getOrUpsert']
  >();
  expectTypeOf(profiles.update).toEqualTypeOf<
    SmrtCollection<ContentGovernanceProfile>['update']
  >();
  expectTypeOf(profiles.getOrUpsert).toEqualTypeOf<
    SmrtCollection<ContentGovernanceProfile>['getOrUpsert']
  >();
}

export type CollectionCreateContract = typeof checkCreate;
