import {
  RunOnceClaimError,
  resolveDatabase,
  runOnce,
} from '@happyvertical/smrt-core';
import {
  createOperationSurface,
  type HostOperationDefinition,
  OperationError,
  type RecipeSurfaceDefinition,
  type RecipeSurfaceFactoryHost,
} from '@happyvertical/smrt-core/operation-surface';
import {
  ProfileCollection,
  ProfileTypeCollection,
} from '@happyvertical/smrt-profiles';
import {
  getCurrentTenant,
  isSystemContext,
  withTenant,
  withTenantGlobalRead,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { isTransactionHandle } from '@happyvertical/sql/query';
import { currencyMinorUnitExponent, deterministicId } from './billing/units.js';
import { VendorCollection } from './collections/VendorCollection.js';
import { commerceVendorSetupOperation } from './recipes.js';
import { commerceVendorSetupForms } from './vendor-setup-forms.js';

const { recipeId, operation: name } = commerceVendorSetupOperation;
const permission = 'commerce.vendors.add';
const operations: readonly HostOperationDefinition[] = [
  {
    name,
    tool: 'commerce_add_vendor',
    description: 'Add a vendor by name, party type and currency.',
    permission,
    effect: 'write',
    idempotent: true,
    openWorld: false,
    http: { method: 'POST', path: '/commerce-vendors/add-vendor' },
    cli: { command: ['commerce-vendors', 'add-vendor'] },
    inputSchema: {
      type: 'object',
      properties: {
        operationId: { type: 'string', minLength: 1, maxLength: 256 },
        name: { type: 'string', minLength: 1, maxLength: 100 },
        currency: { type: 'string', minLength: 3, maxLength: 3 },
        partyType: { type: 'string', enum: ['person', 'organization'] },
        existingProfile: { type: 'string', enum: ['reuse'] },
      },
      required: ['operationId', 'name', 'currency', 'partyType'],
      additionalProperties: false,
    },
  },
];

interface VendorSelection {
  name: string;
  currency: string;
  partyType: 'person' | 'organization';
  reuse: boolean;
}

function verifyInput(input: Record<string, unknown>): {
  operationId: string;
  selection: VendorSelection;
} {
  const { operationId, name, currency, partyType, existingProfile } = input;
  if (
    typeof operationId !== 'string' ||
    operationId.trim() !== operationId ||
    typeof name !== 'string' ||
    name.trim() !== name ||
    /\p{Cc}/u.test(name) ||
    typeof currency !== 'string' ||
    !/^[A-Z]{3}$/u.test(currency) ||
    (partyType !== 'person' && partyType !== 'organization') ||
    (existingProfile !== undefined && existingProfile !== 'reuse')
  )
    throw new OperationError(
      'invalid',
      'Enter a vendor name, a party type and a three-letter currency code.',
    );
  try {
    currencyMinorUnitExponent(currency);
  } catch {
    throw new OperationError('invalid', 'Choose a supported currency.');
  }
  return {
    operationId,
    selection: {
      name,
      currency,
      partyType,
      reuse: existingProfile === 'reuse',
    },
  };
}

const profileMetaTypes = {
  person: '@happyvertical/smrt-profiles:Person',
  organization: '@happyvertical/smrt-profiles:Organization',
};

async function createVendor(
  db: DatabaseInterface,
  tenantId: string,
  selection: VendorSelection,
) {
  if (!isTransactionHandle(db))
    throw new OperationError(
      'unavailable',
      'Vendor setup needs a transaction.',
    );

  const { name, currency, partyType, reuse } = selection;
  const metaType = profileMetaTypes[partyType];
  const profiles = await ProfileCollection.create({ db });
  const types = await ProfileTypeCollection.create({ db });
  const available = await withTenantGlobalRead(tenantId, () =>
    types.list({ where: { slug: partyType, context: '' }, limit: 3 }),
  );
  const local = available.filter((type) => type.tenantId === tenantId);
  const shared = available.filter((type) => type.tenantId == null);
  if (
    available.length !== local.length + shared.length ||
    local.length > 1 ||
    shared.length > 1
  )
    throw new OperationError('conflict', 'The profile type is ambiguous.');
  const typeIds = [...local, ...shared].flatMap(({ id }) => (id ? [id] : []));

  const where: Record<string, unknown>[][] = [
    [{ tenantId, name, _meta_type: metaType }],
  ];
  // Older callers may create the base Profile and classify it with typeId.
  if (typeIds.length)
    where.push([
      {
        tenantId,
        name,
        _meta_type: '@happyvertical/smrt-profiles:Profile',
        'typeId in': typeIds,
      },
    ]);
  const matches = await profiles.list({ where, limit: 2 });
  const [existing] = matches;
  if (
    matches.length > 1 ||
    (existing && (existing.tenantId !== tenantId || existing.name !== name))
  )
    throw new OperationError('conflict', 'The vendor name is ambiguous.');
  if (existing && !reuse)
    throw new OperationError(
      'conflict',
      'A profile has this name and party type. Confirm that you want to use it.',
    );
  if (!existing && reuse)
    throw new OperationError('not_found', 'No matching profile is available.');

  let profileId: string;
  if (existing) {
    if (!existing.id || !existing.typeId || !typeIds.includes(existing.typeId))
      throw new OperationError(
        'conflict',
        'The matching profile cannot be used for this party type.',
      );
    profileId = existing.id;
  } else {
    const type =
      local[0] ??
      shared[0] ??
      (await types.create({
        slug: partyType,
        name: partyType === 'person' ? 'Person' : 'Organization',
        tenantId,
        _insertOnly: true,
      }));
    if (!type.id)
      throw new OperationError(
        'unavailable',
        'The profile type is unavailable.',
      );

    const id = await deterministicId([
      permission,
      'profile',
      tenantId,
      partyType,
      name,
    ]);
    await profiles.create({
      id,
      slug: id,
      tenantId,
      typeId: type.id,
      name,
      isPublic: false,
      _meta_type: metaType,
      _insertOnly: true,
    });
    profileId = id;
  }

  const vendors = await VendorCollection.create({ db });
  const linked = await vendors.list({
    where: { tenantId, profileId },
    limit: 2,
  });
  const [vendor] = linked;
  if (
    linked.length > 1 ||
    (vendor &&
      (vendor.tenantId !== tenantId ||
        vendor.profileId !== profileId ||
        vendor.currency !== currency ||
        !vendor.isActive() ||
        !vendor.id))
  )
    throw new OperationError(
      'conflict',
      'This profile already has a vendor record that is unavailable or has different details.',
    );
  const id =
    vendor?.id ??
    (await deterministicId([permission, 'vendor', tenantId, profileId]));
  if (!vendor)
    await vendors.create({
      id,
      slug: id,
      tenantId,
      profileId,
      currency,
      _insertOnly: true,
    });
  return { id, name, currency, partyType };
}

/**
 * A human vendor setup operation. The host verifies and confirms the grant.
 * `VendorsRecipe` names this export in `static operationSurface`.
 */
export function commerceVendorRecipeSurface(
  _host?: RecipeSurfaceFactoryHost,
): RecipeSurfaceDefinition {
  return {
    recipeId,
    operations,
    forms: commerceVendorSetupForms,
    permissions: [
      {
        slug: permission,
        name: 'Add vendor',
        description: 'Create a vendor using a private, tenant-owned profile.',
        category: 'commerce',
      },
    ],
    async create(host, hooks) {
      return createOperationSurface({
        ...hooks,
        operations,
        async run(_operation, { tenantId, actor }, input) {
          const active = getCurrentTenant();
          if (
            actor.type !== 'user' ||
            isSystemContext() ||
            (active && active.tenantId !== tenantId) ||
            (active?.userId && active.userId !== actor.id)
          )
            throw new OperationError(
              'forbidden',
              'Vendor setup requires a permitted person in the current tenant.',
            );

          const { operationId, selection } = verifyInput(input);
          const db = await resolveDatabase(
            (await host.database()) as Parameters<typeof resolveDatabase>[0],
          );
          if (!db.transaction)
            throw new OperationError(
              'unavailable',
              'Vendor setup needs a transaction.',
            );

          return withTenant(
            { ...active, tenantId, userId: actor.id },
            async () => {
              let retained: {
                selection: VendorSelection;
                result: Awaited<ReturnType<typeof createVendor>>;
              };
              try {
                retained = await runOnce(
                  {
                    db,
                    tenantId,
                    actor: actor.id,
                    token: `${permission}:${operationId}`,
                    // Bind one claim to the submission ID, even if its input changes.
                    content: { version: 1 },
                  },
                  async (tx) => ({
                    selection,
                    result: await createVendor(tx, tenantId, selection),
                  }),
                );
              } catch (error) {
                if (error instanceof RunOnceClaimError)
                  throw new OperationError(
                    'unavailable',
                    'Retry this vendor submission.',
                  );
                throw error;
              }
              if (
                retained.selection.name !== selection.name ||
                retained.selection.currency !== selection.currency ||
                retained.selection.partyType !== selection.partyType ||
                retained.selection.reuse !== selection.reuse
              )
                throw new OperationError(
                  'conflict',
                  'This operation ID was already used with different vendor details.',
                );
              return retained.result;
            },
          );
        },
      });
    },
  };
}
