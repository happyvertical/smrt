import type { OperationContext } from '@happyvertical/smrt-core/operation-surface';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  Organization,
  Person,
  ProfileCollection,
  ProfileTypeCollection,
} from '@happyvertical/smrt-profiles';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VendorCollection } from '../collections/VendorCollection.js';
import {
  commerceVendorRelationshipRegistrations,
  commerceVendorSetupOperation,
  commerceVendorSetupProtectedModels,
} from '../recipes.js';
import { VendorStatus } from '../types/index.js';
import { commerceVendorRecipeSurface } from '../vendor-setup.js';

const tenantId = '00000000-0000-4000-8000-000000000627';
const foreignTenant = '00000000-0000-4000-8000-000000000628';
const context: OperationContext = {
  tenantId,
  actor: { type: 'user', id: 'confirmed-owner' },
};
const input = {
  operationId: 'first-vendor',
  name: 'Prairie Paper',
  partyType: 'organization',
  currency: 'CAD',
};

describe('Commerce native vendor setup on SQLite', () => {
  let db: DatabaseInterface;
  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    // The selected Vendors and Profiles recipes make these tables available
    // before a confirmed setup request enters its first transaction.
    await ProfileCollection.create({ db });
    await VendorCollection.create({ db });
    enableTenancy();
  });
  afterEach(async () => {
    disableTenancy();
    await db.close?.();
  });

  function create(database = db, approved = true) {
    return commerceVendorRecipeSurface({
      resolveActorProfileId: () => null,
    }).create(
      { database: async () => database, secretMasterKey: async () => null },
      {
        permit: ({ operation, context: principal }) =>
          approved &&
          operation.permission === 'commerce.vendors.add' &&
          principal.actor.id === context.actor.id &&
          principal.tenantId === tenantId,
      },
    );
  }

  async function rows(target = tenantId) {
    return withTenant({ tenantId: target }, async () => ({
      vendors: await (await VendorCollection.create({ db })).list(),
      profiles: await (await ProfileCollection.create({ db })).list(),
    }));
  }

  it('requires the narrow human grant and accepts no raw linked profile ID', async () => {
    expect(commerceVendorSetupOperation).toEqual({
      recipeId: 'commerce.vendors',
      operation: 'addVendor',
    });
    expect(commerceVendorRelationshipRegistrations.offers).toEqual([
      {
        recipeId: 'commerce.vendors',
        offerId: 'vendors',
        interface: '@happyvertical/smrt-commerce:vendors',
        version: 1,
        operations: { addVendor: 'addVendor' },
      },
    ]);
    expect(commerceVendorSetupProtectedModels).toContain(
      '@happyvertical/smrt-commerce:Vendor',
    );
    const blocked = await create(db, false);
    await expect(
      blocked.invoke('addVendor', context, input),
    ).rejects.toMatchObject({
      code: 'forbidden',
    });
    const allowed = await create();
    await expect(
      allowed.invoke(
        'addVendor',
        { ...context, actor: { ...context.actor, type: 'agent' } },
        input,
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      withTenant({ tenantId: foreignTenant }, () =>
        allowed.invoke('addVendor', context, input),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      allowed.invoke('addVendor', context, {
        ...input,
        profileId: crypto.randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'invalid' });
    await expect(
      allowed.invoke('addVendor', context, { ...input, currency: 'ZZZ' }),
    ).rejects.toMatchObject({ code: 'invalid' });
    expect(await rows()).toEqual({ vendors: [], profiles: [] });
  });

  it('persists the linked private Profile, replays exactly and requires an explicit reuse choice', async () => {
    const surface = await create();
    const first = await surface.invoke('addVendor', context, input);
    expect(first).toEqual({
      id: expect.any(String),
      name: input.name,
      currency: 'CAD',
      partyType: 'organization',
    });
    expect(await surface.invoke('addVendor', context, input)).toEqual(first);
    const { vendors, profiles } = await rows();
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toBeInstanceOf(Organization);
    expect(profiles[0]).toMatchObject({
      tenantId,
      name: input.name,
      isPublic: false,
    });
    expect(vendors).toMatchObject([
      {
        id: first.id,
        tenantId,
        profileId: profiles[0].id,
        currency: 'CAD',
        paymentTerms: '',
      },
    ]);
    await expect(
      surface.invoke('addVendor', context, { ...input, currency: 'USD' }),
    ).rejects.toMatchObject({ code: 'conflict' });
    const repeat = { ...input, operationId: 'another-confirmation' };
    await expect(
      surface.invoke('addVendor', context, repeat),
    ).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(
      await surface.invoke('addVendor', context, {
        ...repeat,
        existingProfile: 'reuse',
      }),
    ).toEqual(first);
    await expect(
      surface.invoke('addVendor', context, {
        ...repeat,
        operationId: 'attempted-change',
        currency: 'USD',
        existingProfile: 'reuse',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect((await rows()).vendors).toHaveLength(1);
    await withTenant({ tenantId }, async () => {
      const [stored] = vendors;
      stored.status = VendorStatus.SUSPENDED;
      await stored.save();
    });
    await expect(
      surface.invoke('addVendor', context, {
        ...repeat,
        operationId: 'attempted-reactivation',
        existingProfile: 'reuse',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect((await rows()).vendors[0].status).toBe(VendorStatus.SUSPENDED);
  });

  it('cannot reuse a same-name Profile from another tenant and rolls back both writes with its caller', async () => {
    const foreign = await commerceVendorRecipeSurface({
      resolveActorProfileId: () => null,
    }).create(
      { database: async () => db, secretMasterKey: async () => null },
      { permit: () => true },
    );
    await foreign.invoke(
      'addVendor',
      { ...context, tenantId: foreignTenant },
      input,
    );
    const surface = await create();
    await expect(
      surface.invoke('addVendor', context, {
        ...input,
        existingProfile: 'reuse',
      }),
    ).rejects.toMatchObject({ code: 'not_found' });
    if (!db.transaction)
      throw new Error('Fixture does not support transactions');
    await expect(
      db.transaction(async (tx) => {
        await (await create(tx)).invoke('addVendor', context, input);
        throw new Error('Host audit append failed');
      }),
    ).rejects.toThrow('Host audit append failed');
    expect(await rows()).toEqual({ vendors: [], profiles: [] });
    expect((await rows(foreignTenant)).vendors).toHaveLength(1);
    const result = await surface.invoke('addVendor', context, input);
    expect(result.id).not.toBe((await rows(foreignTenant)).vendors[0].id);
    expect((await rows()).vendors).toHaveLength(1);
  });

  it('fails closed on two exact same-type matches and treats person as a separate choice', async () => {
    const surface = await create();
    await surface.invoke('addVendor', context, input);
    const [first] = (await rows()).profiles;
    await withTenant({ tenantId }, async () => {
      const duplicate = new Organization({
        db,
        tenantId,
        name: input.name,
        typeId: first.typeId,
        slug: 'another-record-with-the-same-name',
      });
      await duplicate.initialize();
      await duplicate.save();
    });
    await expect(
      surface.invoke('addVendor', context, {
        ...input,
        operationId: 'ambiguous-reuse',
        existingProfile: 'reuse',
      }),
    ).rejects.toMatchObject({ code: 'conflict', message: /ambiguous/ });
    await surface.invoke('addVendor', context, {
      ...input,
      operationId: 'person-vendor',
      partyType: 'person',
    });
    const { vendors, profiles } = await rows();
    expect(vendors).toHaveLength(2);
    expect(
      profiles.filter((profile) => profile instanceof Person),
    ).toHaveLength(1);
  });

  it('requires verified reuse of a legacy base Profile classified with the selected type', async () => {
    const legacy = await withTenant({ tenantId }, async () => {
      const types = await ProfileTypeCollection.create({ db });
      const type = await types.create({
        slug: 'organization',
        name: 'Organization',
      });
      return (await ProfileCollection.create({ db })).create({
        typeId: type.id ?? undefined,
        name: input.name,
      });
    });
    const surface = await create();
    await expect(
      surface.invoke('addVendor', context, input),
    ).rejects.toMatchObject({
      code: 'conflict',
    });
    await surface.invoke('addVendor', context, {
      ...input,
      existingProfile: 'reuse',
    });
    expect((await rows()).profiles).toHaveLength(1);
    expect((await rows()).vendors).toMatchObject([{ profileId: legacy.id }]);
  });
});
