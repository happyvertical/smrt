import type { RecipeSurfaceProvider } from '@happyvertical/smrt-app-runtime/sveltekit';
import type { DatabaseConfig } from '@happyvertical/smrt-core';
import type { InstalledRecipeRelationships, RecipeRelationshipSelection } from '@happyvertical/smrt-core/cookbook/engine';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { type OperationContext, OperationError, type RecipeSurfaceDefinition } from '@happyvertical/smrt-core/operation-surface';
import type { NativeCookbookRecipeOptions } from '@happyvertical/smrt-template-sveltekit/host/server';
import { UserCollection } from '@happyvertical/smrt-users';
import { nativeStockProfile } from 'virtual:smrt-cookbook-native-profile';
import { declaredSurfaceOffer, exactlyOne, recipeIn } from '../native-operations/contracts.js';
import type { NativeOperationForm } from '../native-operations/forms.js';
import { scopeModels } from '../native-operations/profile-models.js';

const stockConsumers = ['commerce.market-stock', 'commerce.purchase-stock'] as const;
type StockConsumer = (typeof stockConsumers)[number];
type StockBinding = { id: string; locationId: string; skuUnits: Readonly<Record<string, string>> };
type SetupOperation = { recipeId: string; operation: string };
type LocationValidator = (input: {
  database: DatabaseInterface;
  tenantId: string;
  locationId: string;
}) => Promise<boolean>;

interface CompiledProfile {
  installed: Record<'commerce' | 'inventory' | 'reports' | 'products', InstalledRecipeRelationships>;
  inventory: {
    inventoryStockForms: readonly NativeOperationForm[];
    inventoryStockSetupOperation: SetupOperation;
    inventoryStockActivationModelIds: readonly string[];
    inventoryStockProtectedModelIds: readonly string[];
    isActiveInventoryStockLocation: LocationValidator;
    inventoryStockRecipeSurface(options: {
      resolveActorProfileId: (context: OperationContext, db: DatabaseConfig) => Promise<string | null>;
    }): RecipeSurfaceDefinition;
  };
  commerce: {
    commerceStockForms: readonly NativeOperationForm[];
    commerceStockProtectedModelIds: readonly string[];
    commerceStockRelationshipRegistrations: Pick<InstalledRecipeRelationships, 'events' | 'triggers'>;
    normalizeCommerceStockBindingSettings(value: unknown): StockBinding | null;
    validateCommerceStockBindingSettings(input: {
      database: DatabaseInterface;
      tenantId: string;
      settings: unknown;
      validateLocation: LocationValidator;
    }): Promise<boolean>;
    commerceStockRecipeSurface(
      recipe: StockConsumer,
      loadBinding: (context: OperationContext, tx: DatabaseInterface) => Promise<StockBinding>,
      validateLocation: LocationValidator,
    ): RecipeSurfaceDefinition;
  };
  reports: { runtimeReportsRecipeSurface(): RecipeSurfaceDefinition };
}

const profile = nativeStockProfile as CompiledProfile | null;
export const nativeOperationForms = profile ? [...profile.inventory.inventoryStockForms, ...profile.commerce.commerceStockForms] : [];
export const nativeSetupOperation = profile?.inventory.inventoryStockSetupOperation;
export const nativeStorageModels = profile?.inventory.inventoryStockActivationModelIds ?? [];
const reports = profile?.reports.runtimeReportsRecipeSurface();
const reportOffer = profile && reports ? declaredSurfaceOffer(profile.installed.reports, reports) : undefined;
const reportRun = reports?.operations.find(({ name, effect }) => name === reportOffer?.operations.run && effect === 'read');
export const nativeReportRun = reports && reportRun ? { recipeId: reports.recipeId, operation: reportRun } : undefined;

/** The curated review selects the actual Inventory offer compatible with each installed Commerce slot. */
export function nativeStockSelections(): readonly (RecipeRelationshipSelection & { recipeId: StockConsumer })[] {
  if (!profile || !nativeSetupOperation) return [];
  const { inventory, commerce } = profile.installed;
  const { recipeId, operation } = nativeSetupOperation;
  const candidates = recipeIn(inventory, recipeId).relationships?.offers ?? [];
  const offer = exactlyOne(candidates.filter(({ operations }) =>
    Object.values(operations).includes(operation),
  ), 'stock offer with the setup operation');
  return stockConsumers.map((consumer) => {
    const bindings = recipeIn(commerce, consumer).relationships?.bindings ?? [];
    const binding = exactlyOne(bindings.filter((candidate) =>
      candidate.interface === offer.interface && candidate.versions.includes(offer.version),
    ), `stock binding on ${consumer}`);
    return {
      recipeId: consumer,
      bindingId: binding.id,
      provider: {
        packageName: inventory.packageName,
        recipeId,
        offerId: offer.id,
        interface: offer.interface,
        version: offer.version,
      },
    };
  });
}

export async function createNativeRecipes(
  readBinding: (tenantId: string, recipeId: string, bindingId: string, tx: DatabaseInterface) => Promise<unknown>,
): Promise<NativeCookbookRecipeOptions | undefined> {
  if (!profile || !reports) return undefined;
  const { installed, inventory, commerce } = profile;
  const inventoryDefinition = inventory.inventoryStockRecipeSurface({
    async resolveActorProfileId(context, db) {
      if (context.actor.type === 'system') return null;
      const user = await (await UserCollection.create({ db })).get(context.actor.id);
      return user?.profileId || null;
    },
  });
  const providers: RecipeSurfaceProvider[] = [];
  const mounted: InstalledRecipeRelationships[] = [{ ...installed.products }];

  async function register(manifest: InstalledRecipeRelationships, definitions: readonly RecipeSurfaceDefinition[]) {
    const offers: NonNullable<InstalledRecipeRelationships['offers']>[number][] = [];
    for (const surface of definitions) {
      const offer = declaredSurfaceOffer(manifest, surface);
      const registration = await surface.create({
        database: async () => { throw new Error('Recipe registration cannot access tenant data'); },
        secretMasterKey: async () => null,
      }, { permit: () => false });
      offers.push({ recipeId: surface.recipeId, offerId: offer.id, interface: offer.interface, version: offer.version, surface: registration });
      providers.push({
        packageName: manifest.packageName,
        packageVersion: manifest.packageVersion,
        offerId: offer.id,
        contractId: offer.interface,
        contractVersion: offer.version,
        operations: Object.values(offer.operations),
        surface,
        registration,
      });
    }
    mounted.push({ ...manifest, offers });
  }

  await register(installed.inventory, [inventoryDefinition]);
  await register({ ...installed.commerce, ...commerce.commerceStockRelationshipRegistrations },
    nativeStockSelections().map(({ recipeId, bindingId }) =>
      commerce.commerceStockRecipeSurface(recipeId, async ({ tenantId }, tx) => {
        const settings = commerce.normalizeCommerceStockBindingSettings(await readBinding(tenantId, recipeId, bindingId, tx));
        if (!settings) throw new OperationError('unavailable', 'Approve a stock location and product units before posting.');
        return settings;
      }, inventory.isActiveInventoryStockLocation),
    ),
  );
  await register(installed.reports, [reports]);

  return {
    installed: mounted,
    providers,
    setupOperations: [inventory.inventoryStockSetupOperation],
    authorizeBinding: (_candidate, settings) => commerce.normalizeCommerceStockBindingSettings(settings) !== null,
    validateBindingSettings: ({ tenantId, database, settings }) => commerce.validateCommerceStockBindingSettings({
      tenantId,
      database,
      settings,
      validateLocation: inventory.isActiveInventoryStockLocation,
    }),
    references: {
      [scopeModels.product]: { labelField: 'name', permission: 'skus.read' },
      [scopeModels.location]: { labelField: 'name', permission: 'inventory_locations.read' },
      [scopeModels.order]: { labelField: 'reference', permission: 'contracts.read', readFields: ['reference', 'status', 'currency', 'totalAmount', 'customerId'] },
      [scopeModels.purchaseOrder]: { labelField: 'reference', permission: 'contracts.read', readFields: ['reference', 'status', 'currency', 'totalAmount', 'vendorId'] },
      [scopeModels.line]: { labelField: 'description', permission: 'contract_line_items.read', readFields: ['description', 'quantity', 'unit', 'contractId'] },
      [scopeModels.profile]: { labelField: 'name', permission: 'profiles.read' },
      [scopeModels.customer]: { labelField: 'profileId', permission: 'customers.read' },
      [scopeModels.vendor]: { labelField: 'profileId', permission: 'vendors.read' },
      [scopeModels.level]: { labelField: 'skuId', permission: 'stock_levels.read', readFields: ['skuId', 'locationId', 'state', 'qty'] },
      [scopeModels.movement]: { labelField: 'skuId', permission: 'stock_movements.read', readFields: ['skuId', 'locationId', 'qty', 'reasonCode', 'fromState', 'toState', 'occurredAt', 'note'] },
    },
    readOnlyModels: [...commerce.commerceStockProtectedModelIds, ...inventory.inventoryStockProtectedModelIds],
  };
}
