import type { DatabaseConfig } from '@happyvertical/smrt-core';
import type { InstalledRecipeRelationships } from '@happyvertical/smrt-core/cookbook/engine';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { type OperationContext, OperationError, type RecipeSurfaceDefinition } from '@happyvertical/smrt-core/operation-surface';
import type { RecipeSurfaceProvider } from '@happyvertical/smrt-app-runtime/sveltekit';
import type { NativeCookbookRecipeOptions } from '@happyvertical/smrt-template-sveltekit/host/server';
import { UserCollection } from '@happyvertical/smrt-users';
import { nativeStockProfile } from 'virtual:smrt-cookbook-native-profile';
import type { NativeOperationForm } from '../native-operations/forms.js';
import { scopeModels } from '../native-operations/profile-models.js';

type CommerceRecipe = 'commerce.market-stock' | 'commerce.purchase-stock';
type Offer = { recipeId: string; offerId: string; interface: string; version: number; operations: Record<string, string> };
type StockBinding = { id: string; locationId: string; skuUnits: Record<string, string> };

interface StockIdentityCollection {
  create(options: { db: DatabaseConfig }): Promise<{
    list(options: { where: { id: string | string[]; tenantId: string } }): Promise<readonly { id: string | null; tenantId?: string | null }[]>;
  }>;
}

interface CompiledProfile {
  SkuCollection: StockIdentityCollection;
  installed: Record<'commerce' | 'inventory' | 'reports' | 'products', InstalledRecipeRelationships>;
  inventory: {
    InventoryLocationCollection: StockIdentityCollection;
    StockRecipe: { id: string; relationships: { offers: readonly { id: string; interface: string; version: number; operations: Record<string, string> }[] } };
    inventoryStockForms: readonly NativeOperationForm[];
    inventoryStockRecipeSurface(options: { resolveActorProfileId: (context: OperationContext, db: DatabaseConfig) => Promise<string | null> }): RecipeSurfaceDefinition;
  };
  commerce: {
    commerceStockForms: readonly NativeOperationForm[];
    commerceStockRelationshipRegistrations: {
      offers: readonly Offer[];
      events: InstalledRecipeRelationships['events'];
      triggers: InstalledRecipeRelationships['triggers'];
    };
    commerceStockRecipeSurface(recipe: CommerceRecipe, loadBinding: (context: OperationContext, tx: DatabaseInterface) => Promise<StockBinding>): RecipeSurfaceDefinition;
  };
  reports: { runtimeReportsRecipeSurface(): RecipeSurfaceDefinition };
}

const profile = nativeStockProfile as CompiledProfile | null;
export const nativeOperationForms = profile ? [...profile.inventory.inventoryStockForms, ...profile.commerce.commerceStockForms] : [];


const commerceRecipe = (value: string): value is CommerceRecipe => value === 'commerce.market-stock' || value === 'commerce.purchase-stock';

function stockBinding(value: unknown): StockBinding | null {
  if (!value || typeof value !== 'object' || !('locationId' in value) || typeof value.locationId !== 'string' || !value.locationId.trim() || !('skuUnits' in value) || !value.skuUnits || typeof value.skuUnits !== 'object' || Array.isArray(value.skuUnits)) return null;
  const entries = Object.entries(value.skuUnits);
  if (!entries.length || entries.some(([sku, unit]) => !sku.trim() || typeof unit !== 'string' || !unit.trim())) return null;
  // This id identifies the approved policy; Commerce fingerprints location and units separately.
  return { id: 'stock-market-v1', locationId: value.locationId, skuUnits: Object.fromEntries(entries) };
}

export async function createNativeRecipes(
  readBinding: (tenantId: string, recipeId: string, bindingId: string, tx: DatabaseInterface) => Promise<unknown>,
): Promise<NativeCookbookRecipeOptions | undefined> {
  if (!profile) return undefined;
  const { installed, inventory, commerce, reports, SkuCollection } = profile;
  const inventoryDefinition = inventory.inventoryStockRecipeSurface({
    async resolveActorProfileId(context, db) {
      if (context.actor.type === 'system') return null;
      const user = await (await UserCollection.create({ db })).get(context.actor.id);
      return user?.profileId || null;
    },
  });
  const commerceRegistrations = commerce.commerceStockRelationshipRegistrations;
  const stockOffers = inventory.StockRecipe.relationships.offers.map(({ id, ...offer }) => ({ recipeId: inventory.StockRecipe.id, offerId: id, ...offer }));
  const providers: RecipeSurfaceProvider[] = [];
  const mounted: InstalledRecipeRelationships[] = [{ ...installed.products }];

  async function register(
    manifest: InstalledRecipeRelationships,
    definitions: readonly { offer: Offer; surface: RecipeSurfaceDefinition }[],
  ) {
    const offers: NonNullable<InstalledRecipeRelationships['offers']>[number][] = [];
    for (const { offer, surface } of definitions) {
      const registration = await surface.create({ database: async () => { throw new Error('Recipe registration cannot access tenant data'); }, secretMasterKey: async () => null }, { permit: () => false });
      offers.push({ recipeId: offer.recipeId, offerId: offer.offerId, interface: offer.interface, version: offer.version, surface: registration });
      providers.push({ packageName: manifest.packageName, packageVersion: manifest.packageVersion, offerId: offer.offerId, contractId: offer.interface, contractVersion: offer.version, operations: Object.values(offer.operations), surface, registration });
    }
    mounted.push({ ...manifest, offers });
  }

  await register(installed.inventory, stockOffers.map((offer) => ({ offer, surface: inventoryDefinition })));
  await register({ ...installed.commerce, events: commerceRegistrations.events, triggers: commerceRegistrations.triggers }, commerceRegistrations.offers.flatMap((offer) => {
    if (!commerceRecipe(offer.recipeId)) return [];
    const recipeId = offer.recipeId;
    return [{ offer, surface: commerce.commerceStockRecipeSurface(recipeId, async ({ tenantId }, tx) => {
      const settings = stockBinding(await readBinding(tenantId, recipeId, 'stock', tx));
      if (!settings) throw new OperationError('unavailable', 'Approve a stock location and product units before posting.');
      return settings;
    }) }];
  }));
  await register(installed.reports, [{ offer: { recipeId: 'reports.runtime', offerId: 'runtime', interface: '@happyvertical/smrt-reports:runtime', version: 1, operations: { run: 'run' } }, surface: reports.runtimeReportsRecipeSurface() }]);

  return {
    installed: mounted,
    providers,
    setupOperations: [{ recipeId: 'inventory.stock', operation: 'setupLocation' }],
    authorizeBinding: (_candidate, settings) => stockBinding(settings) !== null,
    async validateBindingSettings({ tenantId, database, settings }) {
      const binding = stockBinding(settings);
      if (!binding) return false;
      const locations = await inventory.InventoryLocationCollection.create({ db: database });
      const [location] = await locations.list({ where: { id: binding.locationId, tenantId } });
      if (location?.tenantId !== tenantId) return false;
      const skus = await SkuCollection.create({ db: database });
      const ids = Object.keys(binding.skuUnits);
      const matches = await skus.list({ where: { id: ids, tenantId } });
      return matches.length === ids.length && matches.every((sku) => sku.tenantId === tenantId);
    },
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
    readOnlyModels: [
      scopeModels.order, scopeModels.purchaseOrder, scopeModels.line,
      ...['Contract', 'SalesContract', 'PurchaseContract', 'Fulfillment', 'FulfillmentLineItem', 'CommerceOrderAction'].map((model) => `@happyvertical/smrt-commerce:${model}`),
      ...['StockLevel', 'StockMovement', 'StockOperationReceipt'].map((model) => `@happyvertical/smrt-inventory:${model}`),
    ],
  };
}
